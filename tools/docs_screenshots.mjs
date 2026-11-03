#!/usr/bin/env node
// Documentation screenshots: loads the simulator in headless Chrome, stages a few scenes (scenario, simulated time,
// camera, open windows) and saves them as JPEGs in web/docs/img/, where the documentation (docs/) and the README use them.
//
//   node tools/docs_screenshots.mjs                 # every shot
//   node tools/docs_screenshots.mjs hero talk       # only these
//   CHROME=/path/to/chrome node tools/docs_screenshots.mjs
//
// Needs Node 22+ and Google Chrome or Chromium. Rendering is software WebGL (SwiftShader), so expect a minute or two
// per shot. Re-run it after visible changes to the page, then python3 tools/build_docs.py.
import { createServer } from 'node:http';
import { readFile, writeFile, mkdir, mkdtemp, rm } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { join, extname, normalize, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';

const WEB = join(dirname(fileURLToPath(import.meta.url)), '..', 'ros2_ws', 'src', 'cohuro_bridge', 'web');
const OUT = join(WEB, 'docs', 'img');
const W = 1600, H = 900;
const only = process.argv.slice(2);

// Each shot: scenario key, seconds of simulated time to run first (or a JS condition to run until), what to show,
// and where the camera goes. `cam` is [x, y, z] looking at `at` [x, y, z] in the orbit camera; `ui` keeps the menu bar,
// windows and inspector visible; `win` opens an editor window; `labels` keeps name labels and speech bubbles; `rays`
// switches on View -> Sensor rays; `camera` saves what the first robot's RGB-D camera sees (colour | depth) instead.
const SHOTS = {
  hero: { scenario: 'plaza', t: 14, cam: [2.5, 3.3, 11.5], at: [-0.5, 0.9, 0] },
  office: { scenario: 'office', t: 12, cam: [-12.5, 4.2, 6.5], at: [-3.5, 0.6, -1] },
  station: { scenario: 'station', t: 16, cam: [-22, 11, 16], at: [0, 0, 1] },
  warehouse: { scenario: 'warehouse', t: 10, cam: [-17, 12, 14], at: [0, 0, 0] },
  overlays: { scenario: 'groups', t: 7, top: true },
  talk: { scenario: 'talk_plaza', until: 'talking', labels: true },
  pov: { scenario: 'frontal', t: 7, pov: true },
  ui: { scenario: 'office', t: 8, ui: true, win: 'people', inspect: true, cam: [-13, 9, 12], at: [0, 0, 0] },
  sensors: { scenario: 'sensors', t: 7, rays: true, cam: [-3.2, 4.2, -3.4], at: [-9.5, 0.5, 0.6] },
  sensors_pov: { scenario: 'sensors', t: 7, rays: true, pov: true },
  sensors_camera: { scenario: 'sensors', t: 7, camera: true },
};

// ---- static server for the page (same as tools/check_animation.mjs)
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.json': 'application/json', '.glb': 'model/gltf-binary', '.css': 'text/css', '.png': 'image/png', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml' };
const server = createServer(async (req, res) => {
  const p = normalize(decodeURIComponent(req.url.split('?')[0])).replace(/^(\.\.[/\\])+/, '');
  const f = join(WEB, p.endsWith('/') ? p + 'index.html' : p);
  try { const b = await readFile(f); res.writeHead(200, { 'Content-Type': TYPES[extname(f)] || 'application/octet-stream' }); res.end(b); }
  catch { res.writeHead(404); res.end(); }
});
await new Promise(r => server.listen(0, '127.0.0.1', r));
const url = `http://127.0.0.1:${server.address().port}/`;

// ---- headless Chrome, driven over the DevTools protocol
const chrome = process.env.CHROME || ['google-chrome', 'chromium', 'chromium-browser', '/usr/bin/google-chrome'].find(c => c.startsWith('/') ? existsSync(c) : true);
const prof = await mkdtemp(join(tmpdir(), 'cohuro-shots-'));
const proc = spawn(chrome, ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${prof}`, '--use-angle=swiftshader', '--enable-unsafe-swiftshader',
  '--no-first-run', '--hide-scrollbars', `--window-size=${W},${H}`, 'about:blank'], { stdio: ['ignore', 'ignore', 'pipe'] });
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
const frames = n => js(`new Promise(r => { let k = ${n}; const f = () => --k <= 0 ? r(true) : requestAnimationFrame(f); requestAnimationFrame(f); })`);

let failed = 0;
try {
  await mkdir(OUT, { recursive: true });
  await cmd('Runtime.enable');
  await cmd('Emulation.setDeviceMetricsOverride', { width: W, height: H, deviceScaleFactor: 1, mobile: false });
  await cmd('Page.navigate', { url });
  for (let i = 0; i < 240; i++) { if (await js(`!!window.__cohuro && !document.getElementById('loading')`).catch(() => false)) break; await sleep(500); }
  if (!(await js(`!!window.__cohuro`))) throw new Error('page did not finish loading');
  await js(`window.__cohuro.R.setQuality('medium'); true`);
  // A style sheet that hides the page's controls for the clean shots.
  await js(`(() => { const s = document.createElement('style'); s.id = 'shotcss';
    s.textContent = 'body.clean #menubar, body.clean #transport, body.clean #tools, body.clean #readout, body.clean #toasts, body.clean #hint, body.clean #windows { display: none !important; } body.nolabels .label, body.nolabels .bubble { display: none !important; }';
    document.head.append(s); return true; })()`);

  for (const [name, S] of Object.entries(SHOTS)) {
    if (only.length && !only.includes(name)) continue;
    process.stdout.write(`${name.padEnd(10)} `);
    try {
      await js(`(async () => { const A = window.__cohuro; await A.loadPreset(${JSON.stringify(S.scenario)});
        document.querySelector('#playBtn').innerHTML.includes('rect') && document.querySelector('#playBtn').click();  // pause
        document.body.classList.toggle('clean', ${!S.ui}); document.body.classList.toggle('nolabels', ${!S.labels});
        A.R.show.sensors = ${!!S.rays};
        document.querySelectorAll('.toast').forEach(t => t.remove()); return true; })()`);
      // Run the simulation forward without drawing (fast), to the time or event the shot wants.
      if (S.until === 'talking') {
        await js(`(() => { const s = window.__cohuro.sim; for (let i = 0; i < 30 * 240; i++) { s.step(1 / 30);
          const I = s.talk.list.find(I => I.phase === 'talking'); if (I && (s.speaking(I.robot) || s.speaking(I.human)) && s.t - I.tp > 2) return s.t; } return -1; })()`);
      } else await js(`(() => { const s = window.__cohuro.sim; while (s.t < ${S.t}) s.step(1 / 30); return s.t; })()`);
      // Camera.
      if (S.top) await js(`window.__cohuro.setCam('top'); true`);
      else if (S.pov) await js(`(() => { const A = window.__cohuro; A.R.selected = A.sim.robots[0]; A.setCam('pov'); return true; })()`);
      else if (S.until === 'talking') {
        await js(`(() => { const A = window.__cohuro, I = A.sim.talk.list.find(I => I.phase === 'talking'), r = I.robot, h = I.human;
          const mx = (r.x + h.x) / 2, mz = (r.z + h.z) / 2, dx = h.x - r.x, dz = h.z - r.z, d = Math.hypot(dx, dz) || 1;
          A.R.selected = null; A.setCam('orbit');
          A.R.camera.position.set(mx - dz / d * 4.2, 2.3, mz + dx / d * 4.2); A.R.controls.target.set(mx, 0.95, mz); A.R.controls.update(); return true; })()`);
      } else {
        await js(`(() => { const A = window.__cohuro; A.setCam('orbit'); A.R.selected = ${S.inspect ? 'A.sim.robots[0]' : 'null'};
          A.R.camera.position.set(${S.cam}); A.R.controls.target.set(${S.at}); A.R.controls.update(); return true; })()`);
      }
      if (S.win) {
        await js(`(() => { document.querySelector('.menu[data-menu="${S.win}"]').click(); document.querySelector('.dropdown button').click(); return true; })()`);
      }
      if (S.inspect) await js(`(() => { const r = document.querySelector('#readout'); if (r.classList.contains('collapsed')) r.querySelector('.hd')?.click(); return true; })()`);
      // Play a few real frames so the animation mixers, interpolation and screen-space overlays catch up.
      await js(`(() => { const b = document.querySelector('#playBtn'); if (!b.innerHTML.includes('rect')) b.click(); return true; })()`);
      await frames(14);
      await js(`(() => { const b = document.querySelector('#playBtn'); if (b.innerHTML.includes('rect')) b.click(); return true; })()`);
      await frames(4); await sleep(400);
      if (S.camera) {
        // The robot's RGB-D camera, as published on ROS: colour on the left, depth on the right (near = warm, far = cool,
        // no reading = black), drawn into a canvas in the page.
        const url = await js(`(() => { const A = window.__cohuro, r = A.sim.robots[0], s = r.sensors.find(s => s.type === 'rgbd' || s.type === 'camera');
          const img = A.R.captureCamera(A.sim, r, s), w = img.w, h = img.h, gap = 12;
          const cv = document.createElement('canvas'); cv.width = w * 2 + gap; cv.height = h; const g = cv.getContext('2d');
          g.fillStyle = '#0d1013'; g.fillRect(0, 0, cv.width, h);
          const a = g.createImageData(w, h), b = g.createImageData(w, h);
          for (let i = 0; i < w * h; i++) {
            a.data[i * 4] = img.rgb[i * 3]; a.data[i * 4 + 1] = img.rgb[i * 3 + 1]; a.data[i * 4 + 2] = img.rgb[i * 3 + 2]; a.data[i * 4 + 3] = 255;
            const d = img.depth ? img.depth[i] : NaN, u = Number.isFinite(d) ? Math.min(1, (d - s.depthMin) / (s.depthMax - s.depthMin)) : -1;
            // Turbo colour map (polynomial fit), near = red, far = blue.
            const q = 1 - u, cl = v => Math.max(0, Math.min(255, v));
            const c = u < 0 ? [0, 0, 0] : [
              cl(34.61 + q * (1172.33 - q * (10793.56 - q * (33300.12 - q * (38394.49 - q * 14825.05))))),
              cl(23.31 + q * (557.33 + q * (1225.33 - q * (3574.96 - q * (1073.77 + q * 707.56))))),
              cl(27.2 + q * (3211.1 - q * (15327.97 - q * (27814 - q * (22569.18 - q * 6838.66)))))];
            b.data[i * 4] = c[0]; b.data[i * 4 + 1] = c[1]; b.data[i * 4 + 2] = c[2]; b.data[i * 4 + 3] = 255;
          }
          g.putImageData(a, 0, 0); g.putImageData(b, w + gap, 0);
          return cv.toDataURL('image/jpeg', 0.88); })()`);
        const file = join(OUT, name + '.jpg');
        await writeFile(file, Buffer.from(url.split(',')[1], 'base64'));
        console.log(`ok  ${file.replace(WEB + '/', 'web/')}`);
        continue;
      }
      const shot = await cmd('Page.captureScreenshot', { format: 'jpeg', quality: 84 });
      const file = join(OUT, name + '.jpg');
      await writeFile(file, Buffer.from(shot.result.data, 'base64'));
      console.log(`ok  ${file.replace(WEB + '/', 'web/')}`);
    } catch (e) { failed++; console.log('FAILED ' + e.message); }
  }
} catch (e) { failed++; console.log('ERROR ' + e.message); }
finally { ws.close(); proc.kill(); server.close(); await rm(prof, { recursive: true, force: true }).catch(() => {}); }
process.exit(failed ? 1 : 0);
