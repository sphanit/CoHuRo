#!/usr/bin/env node
// Animation check: loads every built-in scenario in headless Chrome, runs it, pauses it, and checks each person's
// head and neck. Catches the "head keeps spinning while paused / after the trial ends" class of bugs, heads
// turned implausibly far from the body, and broken (NaN) bone rotations. Then restarts it while paused (as the play
// button does after a trial ended) and checks that every clip's time is a number: one that is not freezes the
// person's walk for the rest of the run, while they keep sliding along.
//
//   node tools/check_animation.mjs                 # all scenarios
//   node tools/check_animation.mjs plaza frontal   # only these
//   GPU=default node tools/check_animation.mjs     # on the GPU instead of software WebGL (GPU=nvidia: the NVIDIA GPU
//                                                  # of a laptop with two), several times faster
//   CHROME=/path/to/chrome node tools/check_animation.mjs
//
// Needs Node 22+ and Google Chrome or Chromium. Exits with status 1 if any check fails.
import { createServer } from 'node:http';
import { readFile, mkdtemp, rm } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { join, extname, normalize, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';

const WEB = join(dirname(fileURLToPath(import.meta.url)), '..', 'ros2_ws', 'src', 'cohuro_bridge', 'web');
const RUN_S = 6, PAUSE_FRAMES = 20, MAX_HEAD_YAW = 80 * Math.PI / 180;
const only = process.argv.slice(2);

// ---- static server for the page
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.json': 'application/json', '.glb': 'model/gltf-binary', '.css': 'text/css', '.png': 'image/png', '.jpg': 'image/jpeg' };
const server = createServer(async (req, res) => {
  const p = normalize(decodeURIComponent(req.url.split('?')[0])).replace(/^(\.\.[/\\])+/, '');
  const f = join(WEB, p.endsWith('/') ? p + 'index.html' : p);
  try { const b = await readFile(f); res.writeHead(200, { 'Content-Type': TYPES[extname(f)] || 'application/octet-stream' }); res.end(b); }
  catch { res.writeHead(404); res.end(); }
});
await new Promise(r => server.listen(0, '127.0.0.1', r));
const url = `http://127.0.0.1:${server.address().port}/`;

// ---- headless Chrome with the DevTools protocol
const chrome = process.env.CHROME || ['google-chrome', 'chromium', 'chromium-browser', '/usr/bin/google-chrome'].find(c => c.startsWith('/') ? existsSync(c) : true);
const prof = await mkdtemp(join(tmpdir(), 'cohuro-anim-'));
// Software WebGL unless GPU is set: it needs no GPU, so it runs anywhere (the same choices as tools/bench_render.mjs).
const GPU = process.env.GPU || 'swiftshader', env = { ...process.env };
if (GPU === 'nvidia') Object.assign(env, { __NV_PRIME_RENDER_OFFLOAD: '1', __GLX_VENDOR_LIBRARY_NAME: 'nvidia', __VK_LAYER_NV_optimus: 'NVIDIA_only' });
const gpuFlags = GPU === 'swiftshader' ? ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] : ['--use-angle=gl', '--ignore-gpu-blocklist', '--enable-gpu'];
const proc = spawn(chrome, ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${prof}`, ...gpuFlags,
  '--no-first-run', '--window-size=640,400', 'about:blank'], { stdio: ['ignore', 'ignore', 'pipe'], env });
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
  if (GPU === 'swiftshader') await js(`window.__cohuro.R.setQuality('low'); true`);  // software WebGL in headless Chrome is slow

  // In-page probe: per active person, head yaw relative to the body, and the head/neck local rotations.
  await js(`window.__animProbe = () => {
    const { R } = window.__cohuro, out = [];
    const q = new R.camera.quaternion.constructor(), e = new R.camera.rotation.constructor();
    for (const [h, av] of R.avatars) {
      if (!h.active || !av.head) continue;
      av.holder.updateMatrixWorld(true);
      const body = av.holder.getWorldQuaternion(q.clone()), head = av.head.getWorldQuaternion(q.clone());
      const rel = body.invert().multiply(head);
      if (av.headRest) rel.multiply(av.headRest.clone().invert());  // turn away from the rest pose, whatever the rig's bone axes
      e.setFromQuaternion(rel, 'YXZ');
      const loc = [...av.head.quaternion.toArray(), ...(av.neck ? av.neck.quaternion.toArray() : [])];
      out.push({ id: h.id + ' (' + h.model + ')', yaw: e.y, loc, nan: loc.some(v => !Number.isFinite(v)) });
    }
    return out;
  }; true`);
  const nextFrame = () => js(`new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))`);
  const keys = (await js(`(${'() => { const s = document.querySelector("#scenarioSel"); return [...s.options].map(o => o.value).filter(v => v && v !== "__custom"); }'})()`))
    .filter(k => !only.length || only.includes(k));

  for (const key of keys) {
    const problems = [];
    await js(`window.__cohuro.loadPreset(${JSON.stringify(key)})`);
    await sleep(1500);
    await js(`(() => { const b = document.querySelector('#status'); if (b.textContent !== 'Running') document.querySelector('#playBtn').click(); })()`);
    // running: heads stay within a plausible turn of the body
    let maxYaw = 0, worst = '';
    for (let t = 0; t < RUN_S * 10; t++) {
      for (const p of await js('window.__animProbe()')) {
        if (p.nan) problems.push(`${p.id}: NaN bone rotation while running`);
        if (Math.abs(p.yaw) > maxYaw) { maxYaw = Math.abs(p.yaw); worst = p.id; }
      }
      await sleep(100);
    }
    if (maxYaw > MAX_HEAD_YAW) problems.push(`${worst}: head turned ${(maxYaw * 180 / Math.PI).toFixed(0)}° from the body while running (limit ${(MAX_HEAD_YAW * 180 / Math.PI).toFixed(0)}°)`);
    // paused (also what an ended trial looks like): nothing may keep moving
    await js(`(() => { if (document.querySelector('#status').textContent === 'Running') document.querySelector('#playBtn').click(); })()`);
    await nextFrame();
    const first = new Map((await js('window.__animProbe()')).map(p => [p.id, p]));
    for (let f = 0; f < PAUSE_FRAMES; f++) await nextFrame();
    for (const p of await js('window.__animProbe()')) {
      const a = first.get(p.id); if (!a) continue;
      const drift = Math.max(...p.loc.map((v, i) => Math.abs(v - a.loc[i])));
      if (drift > 1e-4) problems.push(`${p.id}: head/neck keeps moving while paused (changed by ${drift.toFixed(3)} over ${PAUSE_FRAMES} frames)`);
    }
    // restarted while paused: frames are drawn before the new sim's first step
    await js(`window.__cohuro.rebuild(false)`);
    for (let f = 0; f < 3; f++) await nextFrame();
    for (const id of await js(`[...window.__cohuro.R.avatars].filter(([, av]) => Object.values(av.A).some(a => a && !Number.isFinite(a.time))).map(([h]) => h.id + ' (' + h.model + ')')`))
      problems.push(`${id}: animation time is not a number after a restart while paused`);
    const n = first.size;
    if (problems.length) { failed++; console.log(`FAIL  ${key} (${n} people)`); for (const m of [...new Set(problems)].slice(0, 8)) console.log('        ' + m); }
    else console.log(`ok    ${key} (${n} people, max head turn ${(maxYaw * 180 / Math.PI).toFixed(0)}°)`);
  }
} catch (e) { failed++; console.log('ERROR ' + e.message); }
finally { ws.close(); proc.kill(); server.close(); await rm(prof, { recursive: true, force: true }).catch(() => {}); }
console.log(failed ? `\n${failed} scenario(s) failed` : '\nAll animation checks passed');
process.exit(failed ? 1 : 0);
