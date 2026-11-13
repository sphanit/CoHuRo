#!/usr/bin/env node
// Sensor benchmark with ROS 2: starts the real bridge, a node that subscribes to the sensor topics (as RViz would)
// and the page in headless Chrome on a real GPU, runs a scenario, and reports whether the computer keeps up: the
// real-time factor, the view's frame rate, the rate each topic arrives at, the sensor frames the link left out and
// how busy the GPU was. With PROFILE=1 also where the page's main thread spent its time.
//
//   node tools/bench_sensors.mjs                          # INRIA (Shelfy: 2 lidars 2D, a Mid-360, RGB-D), lidars only
//   IMAGES=raw node tools/bench_sensors.mjs               # with raw colour and depth images subscribed (or jpeg, all)
//   RATE=60 node tools/bench_sensors.mjs                  # every sensor at 60 Hz (overload)
//   GPU=nvidia SECS=30 node tools/bench_sensors.mjs ros_nav2
//   WEB=/path/to/another/web node tools/bench_sensors.mjs # another copy of the page (an earlier commit, to compare)
//   GPU_RAYS=0 node tools/bench_sensors.mjs               # lidar rays resolved on the page instead of the GPU
//   LAZY_BONES=0 node tools/bench_sensors.mjs             # people's bone matrices recomputed at every question
//   BEST_EFFORT=1 IMAGES=raw node tools/bench_sensors.mjs # subscribe best effort, as ros2 topic hz does: megabyte
//                                                         # images are then lost on the way (reliable is the default)
//   THROTTLE=3 node tools/bench_sensors.mjs               # the page's CPU slowed 3 times (Chrome's CPU throttling): a
//                                                         # rough stand-in for a slower computer
//   PROFILE=1 node tools/bench_sensors.mjs
//
// Needs Node 22+, Google Chrome or Chromium, and the workspace built and ROS 2 sourced (ros2 run cohuro_bridge bridge).
// Uses ROS_DOMAIN_ID 77 on this computer only unless ROS_DOMAIN_ID is set, so it does not disturb a running system.
import { mkdtemp, rm } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { spawn, execFileSync } from 'node:child_process';
import { join, dirname, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { createServer } from 'node:net';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const WEB = resolve(process.env.WEB || join(HERE, '..', 'ros2_ws', 'src', 'cohuro_bridge', 'web'));
const W = +(process.env.W || 1600), H = +(process.env.H || 900), SECS = +(process.env.SECS || 15), QUALITY = process.env.QUALITY || 'medium';
const GPU = process.env.GPU || 'default', IMAGES = process.env.IMAGES || 'none', RATE = +(process.env.RATE || 0);
const key = process.argv[2] || 'inria_c104';
const sleep = ms => new Promise(r => setTimeout(r, ms));
const freePort = () => new Promise(r => { const s = createServer(); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => r(p)); }); });

const rosEnv = { ...process.env, ROS_DOMAIN_ID: process.env.ROS_DOMAIN_ID || '77', ROS_LOCALHOST_ONLY: process.env.ROS_LOCALHOST_ONLY || '1' };
const httpPort = await freePort(), wsPort = await freePort();
const kids = [];
const start = (cmd, args, opt = {}) => { const p = spawn(cmd, args, { detached: true, ...opt }); kids.push(p); return p; };
const stopAll = () => { for (const p of kids) try { process.kill(-p.pid, 'SIGINT'); } catch {} };
process.on('SIGINT', () => { stopAll(); process.exit(1); });

// ---- the bridge (serves the page too) and the subscriber
const bridge = start('ros2', ['run', 'cohuro_bridge', 'bridge', '--ros-args', '-p', `web_root:=${WEB}`, '-p', `http_port:=${httpPort}`, '-p', `ws_port:=${wsPort}`],
  { env: rosEnv, stdio: ['ignore', 'ignore', 'pipe'] });
let bridgeLog = ''; bridge.stderr.on('data', d => { bridgeLog += d; });
const counter = start('python3', [join(HERE, 'ros', 'count_topics.py'), '--images', IMAGES, ...(process.env.BEST_EFFORT ? [] : ['--reliable'])], { env: rosEnv, stdio: ['ignore', 'pipe', 'inherit'] });
let counts = {}, cbuf = '';
counter.stdout.on('data', d => { cbuf += d; const lines = cbuf.split('\n'); cbuf = lines.pop(); for (const l of lines) try { counts = JSON.parse(l); } catch {} });
const url = `http://127.0.0.1:${httpPort}/#${key}`;
for (let i = 0; ; i++) {
  if (await fetch(`http://127.0.0.1:${httpPort}/ros.json`).then(r => r.ok, () => false)) break;
  if (i > 60 || bridge.exitCode != null) { console.log('ERROR the bridge did not start (is the workspace built and sourced?)\n' + bridgeLog.slice(-600)); stopAll(); process.exit(1); }
  await sleep(250);
}

// ---- headless Chrome on the chosen GPU (same as tools/bench_render.mjs)
const chrome = process.env.CHROME || ['google-chrome', 'chromium', 'chromium-browser', '/usr/bin/google-chrome'].find(c => c.startsWith('/') ? existsSync(c) : true);
const prof = await mkdtemp(join(tmpdir(), 'cohuro-sensors-'));
const env = { ...process.env };
if (GPU === 'nvidia') Object.assign(env, { __NV_PRIME_RENDER_OFFLOAD: '1', __GLX_VENDOR_LIBRARY_NAME: 'nvidia', __VK_LAYER_NV_optimus: 'NVIDIA_only' });
const gpuFlags = GPU === 'swiftshader' ? ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] : ['--use-angle=gl', '--ignore-gpu-blocklist', '--enable-gpu'];
const proc = start(chrome, ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${prof}`, ...gpuFlags,
  '--no-first-run', '--hide-scrollbars', `--window-size=${W},${H}`, 'about:blank'], { stdio: ['ignore', 'ignore', 'pipe'], env });
const wsUrl = await new Promise((ok, bad) => {
  let buf = ''; const t = setTimeout(() => bad(new Error('Chrome did not start')), 20000);
  proc.stderr.on('data', d => { buf += d; const m = buf.match(/DevTools listening on (ws:\S+)/); if (m) { clearTimeout(t); ok(m[1]); } });
  proc.on('error', bad);
});
const page = (await (await fetch(`http://127.0.0.1:${new URL(wsUrl).port}/json/list`)).json()).find(t => t.type === 'page');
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
const gpuBusy = () => { try { return +execFileSync('nvidia-smi', ['--query-gpu=utilization.gpu', '--format=csv,noheader,nounits'], { encoding: 'utf8' }).trim().split('\n')[0]; } catch { return null; } };

let failed = 0;
try {
  await cmd('Runtime.enable');
  await cmd('Page.navigate', { url });
  for (let i = 0; i < 240; i++) { if (await js(`!!window.__cohuro && !document.getElementById('loading')`).catch(() => false)) break; await sleep(500); }
  if (!(await js(`!!window.__cohuro`))) throw new Error('page did not finish loading');
  for (let i = 0; i < 40 && !(await js(`window.__cohuro.ros.connected`)); i++) await sleep(250);
  if (!(await js(`window.__cohuro.ros.connected`))) throw new Error('the page did not connect to the bridge');
  const gpu = await js(`(() => { const gl = window.__cohuro.R.renderer.getContext(), d = gl.getExtension('WEBGL_debug_renderer_info'); return d ? gl.getParameter(d.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER); })()`);
  await js(`window.__cohuro.R.setQuality(${JSON.stringify(QUALITY)}); true`);
  if (+process.env.THROTTLE > 1) await cmd('Emulation.setCPUThrottlingRate', { rate: +process.env.THROTTLE });
  if (process.env.GPU_RAYS === '0') await js(`window.__cohuro.R.gpuRays = false; true`);
  if (process.env.LAZY_BONES === '0') await js(`window.__cohuro.R.lazyBones = false; true`);
  if (RATE) await js(`(() => { for (const r of window.__cohuro.sim.robots) for (const s of r.sensors || []) s.rate = ${RATE}; })()`);
  const sensors = await js(`window.__cohuro.sim.robots.map(r => r.id + ': ' + ((r.sensors || []).filter(s => s.enabled).map(s => s.type + ' ' + s.rate + ' Hz').join(', ') || 'no sensors')).join('; ')`);
  console.log(`GPU: ${gpu}\nPage: ${WEB}\nScenario ${key}, viewport ${W} x ${H}, quality ${QUALITY}, images subscribed: ${IMAGES}, ${SECS} s${+process.env.THROTTLE > 1 ? ', CPU slowed ' + process.env.THROTTLE + ' times' : ''}\nSensors: ${sensors}\n`);
  // camera images the page hands to the link (a Python subscriber takes fewer large images than are published)
  await js(`(() => { const ros = window.__cohuro.ros, send = ros.sendImage.bind(ros); window.__images = 0; ros.sendImage = (...a) => { window.__images++; return send(...a); }; })()`);
  await js(`(() => { window.__frames = 0; const f = () => { window.__frames++; requestAnimationFrame(f); }; requestAnimationFrame(f);
    if (document.querySelector('#status').textContent !== 'Running') document.querySelector('#playBtn').click(); })()`);
  await sleep(6000);   // shaders compiled, subscriptions found, the bridge told which images are wanted
  const snap = () => js(`({ t: window.__cohuro.sim.t, w: performance.now() / 1000, f: window.__frames, d: window.__cohuro.ros.dropped || 0, i: window.__images })`);
  if (process.env.PROFILE) { await cmd('Profiler.enable'); await cmd('Profiler.setSamplingInterval', { interval: 250 }); await cmd('Profiler.start'); }
  const a = await snap(), c0 = { ...counts }, busy = [];
  for (let i = 0; i < SECS; i++) { await sleep(1000); const b = gpuBusy(); if (b != null) busy.push(b); }
  const b = await snap(), c1 = { ...counts };
  const profile = process.env.PROFILE ? (await cmd('Profiler.stop')).result.profile : null;
  const wall = b.w - a.w, rtf = (b.t - a.t) / wall;
  console.log(`real-time factor  ${rtf.toFixed(2)}`);
  console.log(`view              ${((b.f - a.f) / wall).toFixed(1)} fps`);
  console.log(`frames left out   ${b.d - a.d} (point clouds and images the link could not carry)`);
  if (IMAGES !== 'none') console.log(`images sent       ${((b.i - a.i) / (b.t - a.t)).toFixed(1)} per second of simulation time, by the page (colour and depth of an RGB-D camera count as one)`);
  if (busy.length) console.log(`GPU busy          ${Math.min(...busy)}-${Math.max(...busy)} % (median ${busy.sort((x, y) => x - y)[busy.length >> 1]} %, whole GPU, every program)`);
  console.log('\ntopic                                          Hz (wall)  Hz (sim time)');
  for (const k of Object.keys(c1).sort()) { const n = c1[k] - (c0[k] || 0); console.log(`${k.padEnd(46)} ${(n / wall).toFixed(1).padStart(9)}  ${(n / (b.t - a.t)).toFixed(1).padStart(13)}`); }
  if (profile) {
    // self time per function, in ms per second of wall time
    const self = new Map(), byId = new Map(profile.nodes.map(n => [n.id, n]));
    profile.samples.forEach((id, i) => { const n = byId.get(id), f = n.callFrame, k = `${f.functionName || '(anonymous)'}  ${f.url.split('/').pop()}${f.lineNumber >= 0 ? ':' + (f.lineNumber + 1) : ''}`; self.set(k, (self.get(k) || 0) + (profile.timeDeltas[i] || 0)); });
    const total = (profile.endTime - profile.startTime) / 1e6;
    if (process.env.PROFILE_OUT) (await import('node:fs')).writeFileSync(process.env.PROFILE_OUT, JSON.stringify(profile));
    console.log('\nmain thread, self time (ms per second)');
    for (const [k, us] of [...self].sort((x, y) => y[1] - x[1]).slice(0, 28)) console.log(`${(us / 1000 / total).toFixed(1).padStart(7)}  ${k}`);
  }
} catch (e) { failed++; console.log('ERROR ' + e.message); }
finally { ws.close(); stopAll(); await sleep(500); await rm(prof, { recursive: true, force: true }).catch(() => {}); }
process.exit(failed ? 1 : 0);
