#!/usr/bin/env node
// Rendering benchmark: loads scenarios in headless Chrome on a real GPU, lets each run a few seconds, then times
// frames in parts (posing the scene, drawing it with the GPU finished) and counts draw calls and triangles. Also
// reports which GPU the browser rendered on, and the page's own frame rate.
//
//   node tools/bench_render.mjs                          # INRIA, office, station on the default GPU
//   node tools/bench_render.mjs inria_c104 plaza         # only these scenarios
//   GPU=nvidia node tools/bench_render.mjs               # on the NVIDIA GPU of a hybrid (PRIME) laptop
//   GPU=swiftshader node tools/bench_render.mjs          # software WebGL, for comparison
//   QUALITY=high W=1920 H=1080 node tools/bench_render.mjs
//
// Needs Node 22+ and Google Chrome or Chromium.
import { createServer } from 'node:http';
import { readFile, mkdtemp, rm } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { join, extname, normalize, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';

const WEB = join(dirname(fileURLToPath(import.meta.url)), '..', 'ros2_ws', 'src', 'cohuro_bridge', 'web');
const W = +(process.env.W || 1600), H = +(process.env.H || 900), FRAMES = +(process.env.FRAMES || 120), QUALITY = process.env.QUALITY || 'medium';
const GPU = process.env.GPU || 'default';
const keys = process.argv.slice(2).length ? process.argv.slice(2) : ['inria_c104', 'office', 'station'];

// ---- static server for the page (same as tools/check_animation.mjs)
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.json': 'application/json', '.glb': 'model/gltf-binary', '.css': 'text/css', '.png': 'image/png', '.jpg': 'image/jpeg' };
const server = createServer(async (req, res) => {
  const p = normalize(decodeURIComponent(req.url.split('?')[0])).replace(/^(\.\.[/\\])+/, '');
  const f = join(WEB, p.endsWith('/') ? p + 'index.html' : p);
  try { const b = await readFile(f); res.writeHead(200, { 'Content-Type': TYPES[extname(f)] || 'application/octet-stream' }); res.end(b); }
  catch { res.writeHead(404); res.end(); }
});
await new Promise(r => server.listen(0, '127.0.0.1', r));
const url = `http://127.0.0.1:${server.address().port}/`;

// ---- headless Chrome on the chosen GPU
const chrome = process.env.CHROME || ['google-chrome', 'chromium', 'chromium-browser', '/usr/bin/google-chrome'].find(c => c.startsWith('/') ? existsSync(c) : true);
const prof = await mkdtemp(join(tmpdir(), 'cohuro-bench-'));
const env = { ...process.env };
// NVIDIA PRIME render offload: the same variables `prime-run` sets
if (GPU === 'nvidia') Object.assign(env, { __NV_PRIME_RENDER_OFFLOAD: '1', __GLX_VENDOR_LIBRARY_NAME: 'nvidia', __VK_LAYER_NV_optimus: 'NVIDIA_only' });
const gpuFlags = GPU === 'swiftshader' ? ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] : ['--use-angle=gl', '--ignore-gpu-blocklist', '--enable-gpu'];
const proc = spawn(chrome, ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${prof}`, ...gpuFlags,
  '--no-first-run', '--hide-scrollbars', `--window-size=${W},${H}`, 'about:blank'], { stdio: ['ignore', 'ignore', 'pipe'], env });
const wsUrl = await new Promise((ok, bad) => {
  let buf = ''; const t = setTimeout(() => bad(new Error('Chrome did not start')), 20000);
  proc.stderr.on('data', d => { buf += d; const m = buf.match(/DevTools listening on (ws:\S+)/); if (m) { clearTimeout(t); ok(m[1]); } });
  proc.on('error', bad);
});
const port = new URL(wsUrl).port;
const page = (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()).find(t => t.type === 'page');
const ws = new WebSocket(page.webSocketDebuggerUrl);
await new Promise(r => ws.onopen = r);
let seq = 0; const pending = new Map();
ws.onmessage = e => { const m = JSON.parse(e.data); if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); } };
const cmd = (method, params = {}) => new Promise(r => { const id = ++seq; pending.set(id, r); ws.send(JSON.stringify({ id, method, params })); });
const js = async expr => {
  const r = await cmd('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true });
  if (r.result?.exceptionDetails) throw new Error(r.result.exceptionDetails.exception?.description || JSON.stringify(r.result.exceptionDetails));
  return r.result.result.value;
};
const sleep = ms => new Promise(r => setTimeout(r, ms));

let failed = 0;
try {
  await cmd('Runtime.enable');
  await cmd('Page.navigate', { url });
  for (let i = 0; i < 240; i++) { if (await js(`!!window.__cohuro && !document.getElementById('loading')`).catch(() => false)) break; await sleep(500); }
  if (!(await js(`!!window.__cohuro`))) throw new Error('page did not finish loading');
  const gpu = await js(`(() => { const gl = window.__cohuro.R.renderer.getContext(), d = gl.getExtension('WEBGL_debug_renderer_info'); return d ? gl.getParameter(d.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER); })()`);
  console.log(`GPU: ${gpu}\nViewport ${W} x ${H}, quality ${QUALITY}, ${FRAMES} frames per scenario\n`);
  await js(`window.__cohuro.R.setQuality(${JSON.stringify(QUALITY)}); true`);
  // In-page probe: n frames, each posed (people one 60 Hz frame further) and drawn, then a 1-pixel read so the time
  // includes the GPU's work. Returns medians (ms) and the draw calls and triangles of one frame.
  await js(`window.__bench = (n) => {
    const { R, sim } = window.__cohuro, gl = R.renderer.getContext(), px = new Uint8Array(4), info = R.renderer.info;
    const up = [], dr = [], tot = []; let calls = 0, tris = 0;
    info.autoReset = false;
    for (let i = 0; i < n; i++) {
      const t0 = performance.now();
      R.update(sim, 1, 1 / 60);
      const t1 = performance.now();
      info.reset(); R.render(); calls = info.render.calls; tris = info.render.triangles;
      gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
      const t2 = performance.now();
      up.push(t1 - t0); dr.push(t2 - t1); tot.push(t2 - t0);
    }
    info.autoReset = true;
    const med = a => a.sort((x, y) => x - y)[a.length >> 1];
    return { update: med(up), draw: med(dr), total: med(tot), calls, tris, people: sim.humans.filter(h => h.active).length };
  }; true`);
  const fps = () => js(`new Promise(r => { let n = 0; const t0 = performance.now(); const f = () => { n++; if (performance.now() - t0 < 3000) requestAnimationFrame(f); else r(n / ((performance.now() - t0) / 1000)); }; requestAnimationFrame(f); })`);
  console.log('scenario        people  update ms  draw ms  frame ms  max fps  page fps  draw calls  triangles');
  for (const key of keys) {
    await js(`window.__cohuro.loadPreset(${JSON.stringify(key)})`);
    await sleep(1500);
    await js(`(() => { const b = document.querySelector('#status'); if (b.textContent !== 'Running') document.querySelector('#playBtn').click(); })()`);
    await sleep(4000);
    await js('window.__bench(10)');  // warm up (shaders compiled)
    const b = await js(`window.__bench(${FRAMES})`), f = await fps();
    console.log(`${key.padEnd(15)} ${String(b.people).padStart(6)}  ${b.update.toFixed(2).padStart(9)}  ${b.draw.toFixed(2).padStart(7)}  ${b.total.toFixed(2).padStart(8)}  ${(1000 / b.total).toFixed(0).padStart(7)}  ${f.toFixed(0).padStart(8)}  ${String(b.calls).padStart(10)}  ${String(b.tris).padStart(9)}`);
  }
} catch (e) { failed++; console.log('ERROR ' + e.message); }
finally { ws.close(); proc.kill(); server.close(); await rm(prof, { recursive: true, force: true }).catch(() => {}); }
process.exit(failed ? 1 : 0);
