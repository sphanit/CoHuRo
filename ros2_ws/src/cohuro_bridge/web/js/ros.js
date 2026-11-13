// Browser side of the ROS 2 bridge. Talks JSON over a WebSocket to the cohuro_bridge ROS 2 node, which turns
// it into real ROS topics (/clock, /tf, /odom, /scan, /map, people markers) and forwards /cmd_vel, goals and plans back.
//
// Frames: the simulator uses (x, z) on the ground with yaw 0 facing +z. ROS uses REP-103: X forward, Y left, Z up.
// Mapping: ROS X = sim x, ROS Y = -sim z, ROS yaw = sim yaw - pi/2.
//
// Messages are JSON objects with an `op` field.
//   page -> bridge: hello (scenario and robots), map, state (every simulation step, 30 Hz of sim time: robot poses,
//                   velocities, joints; people; the lidar scans of that step), humans (ids, for per-person speech topics), goals, metrics (1 Hz),
//                   image and points (binary, see sendBinary), pose_robot (which robot goes on /robot_pose), said (a line someone said), tts (synthesize a scripted line), interaction_state, doors (every
//                   door's state, on every change)
//   bridge -> page: hello_ack (bridge info, e.g. its TTS engine), pose_robot (the robot on /robot_pose), demand (the
//                   camera streams that have subscribers), cmd_vel, goal, plan, control (play / pause /
//                   restart / speed ...), urdf, scenario, speech, speech_audio, interaction, door_hold, human_task, tts_audio / tts_error
//
// The socket lives in a worker (SOCKET_WORKER). A page's WebSocket sends from its main thread, so with a heavy frame
// loop it gets only a little out per frame: a robot with cameras then queued hundreds of MB in the browser, with the
// state messages (/clock, /tf) waiting behind the images, and ROS fell further behind the page for as long as it ran.

import { mergedSpec } from './sensors.js';

const wrap = a => ((a + Math.PI) % (2 * Math.PI) + 2 * Math.PI) % (2 * Math.PI) - Math.PI;
// Round to millimetres / milliradians to keep messages small.
const r3 = v => Math.round(v * 1000) / 1000;
// Position conversion between simulator (x, z) and ROS (X, Y).
export const toRos = (x, z) => [x, -z];
export const fromRos = (X, Y) => [X, -Y];

// Above this many bytes waiting to go out, sensor data is held back, and cameras are not captured at all.
const BULK_LIMIT = 4 << 20;

// The worker that owns the WebSocket. Text messages (state, hello, goals...) go out at once. Binary ones (point clouds,
// images) go out at once unless the socket is backed up (more than BULK_LIMIT waiting in it); then they wait in
// `bulk`, one per sensor stream, and a newer frame replaces the waiting one, so ROS gets fewer frames rather than
// older and older ones, and text never waits behind more than BULK_LIMIT.
//   from the page:   open (url), close, send (text), bulk (key, data), flush (forget waiting frames: a new trial)
//   to the page:     open, error, close, fail (message), msg (data), load (bytes waiting, frames dropped)
const SOCKET_WORKER = `
const LIMIT = ${BULK_LIMIT};
let ws = null, timer = 0, reported = 0, dropped = 0;
const bulk = new Map();
const waiting = () => { let n = ws ? ws.bufferedAmount : 0; for (const b of bulk.values()) n += b.byteLength; return n; };
function pump() {
  if (timer) { clearTimeout(timer); timer = 0; }
  if (!ws || ws.readyState !== 1) return;
  for (const [key, data] of bulk) {
    if (ws.bufferedAmount > LIMIT) break;
    bulk.delete(key); ws.send(data);
  }
  const bytes = waiting(), now = performance.now();
  if (!bytes || now - reported > 100) { reported = now; postMessage({ e: 'load', bytes, dropped }); }
  if (bytes) timer = setTimeout(pump, 4);
}
onmessage = ({ data: m }) => {
  if (m.c === 'open') {
    try { ws = new WebSocket(m.url); } catch (e) { postMessage({ e: 'fail', message: e.message }); return; }
    ws.onopen = () => postMessage({ e: 'open' });
    ws.onerror = () => postMessage({ e: 'error' });
    ws.onclose = () => postMessage({ e: 'close' });
    ws.onmessage = e => postMessage({ e: 'msg', data: e.data });
  } else if (m.c === 'close') { if (ws) ws.close(); }
  else if (m.c === 'flush') bulk.clear();
  else if (ws && ws.readyState === 1) {
    if (m.c === 'send') ws.send(m.data);
    else if (m.c === 'bulk') {
      // Two frames of a stream can arrive together (the page hands over a frame's sensor results at once): the one
      // waiting goes out first, and is only replaced if the socket would not take it.
      if (bulk.has(m.key)) { pump(); if (bulk.has(m.key)) dropped++; }
      bulk.set(m.key, m.data); pump();
    }
  }
};`;

// A sensor as the bridge needs it (sensors.js spec, angles in radians): its frames, topic and parameters, and for
// cameras the pinhole intrinsics of camera_info.
function rosSensor(s) {
  const out = { id: s.id, type: s.type, frame: s.frame, topic: s.topic, xyz: s.xyz, rpy: s.rpy.map(a => a * Math.PI / 180), rate: s.rate };
  if (s.type === 'lidar2d' || s.type === 'lidar3d') Object.assign(out, { range_min: s.rangeMin, range_max: s.rangeMax, samples: s.samples });
  if (s.merged) out.merged = true;
  if (s.type === 'camera' || s.type === 'rgbd') {
    const f = s.width / 2 / Math.tan(s.hfov * Math.PI / 360);
    Object.assign(out, { optical: s.optical, width: s.width, height: s.height, fx: f, fy: f, cx: s.width / 2, cy: s.height / 2 });
  }
  return out;
}

// One WebSocket connection to the bridge, through SOCKET_WORKER. state: 'off' | 'connecting' | 'connected' | 'closed' |
// 'error'. rx / tx count messages and dropped the sensor frames left out, for the ROS 2 window; backlog is the bytes
// waiting to go out; listeners are told about every state change.
export class RosLink {
  constructor(app) {
    this.app = app;               // { setGoal(id, x, z, yaw), control(cmd, value), loadJSON(obj), speech(m), speechAudio(m), interaction(m), doorHold(data), humanTask(data) }
    this.worker = null; this.state = 'off'; this.error = ''; this.url = ''; this.backlog = 0; this.dropped = 0;
    this.sim = null; this.goalKey = ''; this.tState = -1; this.tScan = -1; this.wMetrics = 0;
    this.info = null; this.rx = 0; this.tx = 0; this.listeners = new Set();
    this.humansKey = ''; this.wHumans = 0; this.ttsN = 0; this.ttsWait = new Map();
    this.scans2d = []; this.clouds = [];   // lidar results waiting for the next state message
  }
  // the bridge can synthesize speech (and then publishes it on the speaker's audio topic)
  get tts() { return this.connected && this.info?.tts || null; }
  get connected() { return !!this.worker && this.state === 'connected'; }
  // The socket is backed up: don't spend time capturing camera images that could not be sent.
  get congested() { return this.backlog > BULK_LIMIT; }
  onChange(fn) { this.listeners.add(fn); }
  emit() { for (const f of this.listeners) try { f(this); } catch (e) { console.error(e); } }

  // Open the connection (closing any previous one). Messages from a worker that has since been replaced are ignored.
  connect(url) {
    this.disconnect(true);
    this.url = url; this.state = 'connecting'; this.error = ''; this.backlog = 0; this.dropped = 0; this.emit();
    let w;
    try { w = new Worker(URL.createObjectURL(new Blob([SOCKET_WORKER], { type: 'text/javascript' }))); }
    catch (e) { this.state = 'error'; this.error = e.message; this.emit(); return; }
    this.worker = w;
    w.onmessage = ({ data: m }) => {
      if (this.worker !== w) return;
      if (m.e === 'msg') { this.rx++; try { this.handle(JSON.parse(m.data)); } catch (err) { console.warn('ROS bridge message ignored:', err); } }
      else if (m.e === 'load') { this.backlog = m.bytes; this.dropped = m.dropped; }
      else if (m.e === 'open') { this.state = 'connected'; this.sim = null; this.emit(); }
      else if (m.e === 'error') this.error = `Could not reach ${url}. Is the cohuro_bridge node running?`;
      else if (m.e === 'fail') { this.closed(w); this.state = 'error'; this.error = m.message; this.emit(); }
      else if (m.e === 'close') {
        const was = this.state; this.closed(w);
        this.state = was === 'connected' ? 'closed' : 'error';
        if (this.state === 'closed') this.error = 'The bridge closed the connection.';
        this.emit();
      }
    };
    w.postMessage({ c: 'open', url });
  }
  // The connection is gone: stop its worker and fail whatever was waiting for an answer from the bridge.
  closed(w) {
    w.terminate(); this.worker = null; this.info = null; this.backlog = 0;
    for (const [, t] of this.ttsWait) { clearTimeout(t.timer); t.reject(new Error('disconnected')); }
    this.ttsWait.clear();
  }
  disconnect(silent) {
    if (this.worker) { const w = this.worker; this.worker = null; w.postMessage({ c: 'close' }); setTimeout(() => w.terminate(), 1000); }
    if (!silent) { this.state = 'off'; this.info = null; this.error = ''; this.emit(); }
  }
  send(o) { if (this.connected) { this.worker.postMessage({ c: 'send', data: JSON.stringify(o) }); this.tx++; } }
  // A binary message: [uint32 little-endian length of the JSON header][header][zero padding to 4 bytes][payload].
  // Used for point clouds and images, which would triple in size as JSON. key: its sensor stream, see SOCKET_WORKER.
  sendBinary(header, payload, key) {
    if (!this.connected) return;
    const h = new TextEncoder().encode(JSON.stringify(header)), off = (4 + h.length + 3) & ~3;
    const p = payload instanceof Uint8Array ? payload : new Uint8Array(payload.buffer, payload.byteOffset, payload.byteLength);
    const buf = new Uint8Array(off + p.length);
    new DataView(buf.buffer).setUint32(0, h.length, true);
    buf.set(h, 4); buf.set(p, off);
    this.worker.postMessage({ c: 'bulk', key, data: buf.buffer }, [buf.buffer]); this.tx++;
  }
  // The forms of camera s's image that ROS has subscribers for: { raw, jpeg, depth }, for captureCamera. The bridge
  // says which (hello_ack and demand); one that does not gets the raw images, as before.
  wants(r, s) {
    const rgbd = s.type === 'rgbd', d = this.info?.demand;
    if (!d) return { raw: true, jpeg: false, depth: rgbd };
    const c = d[`${r.id}/${s.id}/${rgbd ? 'color' : 'image'}`] || [];
    return { raw: !!c[0], jpeg: !!c[1], depth: rgbd && !!d[`${r.id}/${s.id}/depth`]?.[0] };
  }
  // A camera image from render.js (captureCamera): colour as rgb8 and / or JPEG, and for RGB-D also depth as 32FC1
  // (metres). The camera info goes with the raw colour image, or with the JPEG when that is all there is.
  sendImage(r, s, img, t) {
    const base = { op: 'image', robot: r.id, sensor: s.id, t: r3(t), width: img.w, height: img.h };
    const stream = s.type === 'rgbd' ? 'color' : 'image', key = `${r.id}/${s.id}/`;
    if (img.rgb) this.sendBinary({ ...base, stream, encoding: 'rgb8' }, img.rgb, key + stream);
    if (img.depth) this.sendBinary({ ...base, stream: 'depth', encoding: '32FC1' }, img.depth, key + 'depth');
    if (img.rgba) this.sendJpeg({ ...base, stream, encoding: 'jpeg', info: !img.rgb }, img, key + stream + '/jpeg', s.jpegQuality);
  }
  // Encode an image as JPEG and send it. Synchronous (canvas toDataURL, about 4 ms for 640 x 400): the asynchronous
  // encoders took 20 ms a round trip, finished out of order, and fell behind in a hidden page. One canvas, resized as needed.
  sendJpeg(header, img, key, quality) {
    if (typeof document === 'undefined') return;
    const c = this.jpegCanvas ??= document.createElement('canvas');
    if (c.width !== img.w || c.height !== img.h) { c.width = img.w; c.height = img.h; }
    c.getContext('2d').putImageData(new ImageData(img.rgba, img.w, img.h), 0, 0);
    const url = c.toDataURL('image/jpeg', Math.min(100, Math.max(1, +quality || 80)) / 100);
    if (!url.startsWith('data:image/jpeg')) return;   // no JPEG encoder
    const b = atob(url.slice(url.indexOf(',') + 1)), jpg = new Uint8Array(b.length);
    for (let k = 0; k < b.length; k++) jpg[k] = b.charCodeAt(k);
    this.sendBinary(header, jpg, key);
  }

  // ---- outgoing ----
  // Sent once per Sim (scenario start or restart) and on every new connection: the robots, so the bridge can create
  // their topics, and the map. t: on a new connection the trial is already under way. Sensor frames still waiting
  // belong to the previous trial, and their stamps would mean something else after this.
  sendWorld(sim) {
    if (this.connected) this.worker.postMessage({ c: 'flush' });
    this.send({ op: 'hello', scenario: sim.sc.name, seed: sim.seed, t: r3(sim.t),
      robots: sim.robots.map(r => ({ id: r.id, type: r.type, radius: r.r, planner: r.planner, max_speed: r.vmax, base_frame: this.app.baseFrame?.(r) || 'base_link',
        sensors: [...(r.sensors || []).filter(s => s.enabled), mergedSpec(r)].filter(Boolean).map(rosSensor), tf: this.app.robotTf?.(r) || [] })) });
    this.scans2d = []; this.clouds = [];
    this.send(this.mapMsg(sim));
  }
  // The static occupancy grid as a nav_msgs/OccupancyGrid payload (100 = occupied, 0 = free). Rows are flipped,
  // since ROS Y = -sim z, and the origin is the grid's lower-left corner in ROS coordinates. The bytes are sent
  // base64-encoded; String.fromCharCode is applied in 32 KB chunks to stay under the argument limit.
  mapMsg(sim) {
    const g = sim.grid, W = g.nx, H = g.nz, res = g.res, bytes = new Uint8Array(W * H);
    for (let j = 0; j < H; j++) { const jz = H - 1 - j; for (let i = 0; i < W; i++) bytes[j * W + i] = g.mask[jz * W + i] ? 100 : 0; }
    let bin = ''; for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
    return { op: 'map', resolution: res, width: W, height: H, origin: [g.ox - res / 2, -g.oz - (H - 1) * res - res / 2], data: btoa(bin) };
  }
  // A robot's pose and velocity in ROS coordinates, plus its joint positions when it is a URDF robot.
  robotState(r) {
    const [x, y] = toRos(r.x, r.z);
    const out = { id: r.id, x: r3(x), y: r3(y), th: r3(wrap(r.yaw - Math.PI / 2)), v: r3(r.v), w: r3(r.w), done: !!r.done };
    const j = this.app.joints?.(r); if (j && j.names.length) out.joints = j;
    return out;
  }

  // ---- speech and conversations ----
  // A line someone said (the bridge logs it on /sim/speech; typed and scripted lines also go out on audio_text).
  said(u, update = false) {
    this.send({ op: 'said', id: u.id, t: r3(u.t), agent: u.sid, kind: u.kind, text: u.text, source: u.source, interaction: u.iid, tts: u.tts, update });
  }
  // Speech for a scripted line from the bridge's text-to-speech engine, which also publishes it on the speaker's
  // audio topic. Resolves to { bytes: Uint8Array, dur } or rejects.
  speak(u, voice) {
    return new Promise((resolve, reject) => {
      if (!this.tts) { reject(new Error('no bridge TTS')); return; }
      const id = ++this.ttsN, timer = setTimeout(() => { this.ttsWait.delete(id); reject(new Error('timeout')); }, 10000);
      this.ttsWait.set(id, { resolve, reject, timer });
      this.send({ op: 'tts', id, agent: u.sid, kind: u.kind, text: u.text, voice });
    });
  }
  talkEvent(ev) { this.send({ op: 'interaction_state', ...ev }); }

  // Call once per animation frame after stepping the simulation.
  // Rates are in simulation time, so a sped-up simulation publishes more often in wall time, like a real clock would.
  // A new Sim (restart, other scenario) re-sends the world.
  // Lidar results from the SensorHub (sensors.js), queued until the next state message.
  queueLidars(lidars) {
    if (!this.connected || this.sim == null) return;
    for (const res of lidars) (res.kind === 'scan' ? this.scans2d : this.clouds).push(res);
    if (this.scans2d.length > 200) this.scans2d.splice(0, this.scans2d.length - 200);
    if (this.clouds.length > 20) this.clouds.splice(0, this.clouds.length - 20);
  }
  // lidars: results computed in this step (hidden tab, CPU), see queueLidars.
  tick(sim, lidars = []) {
    if (!this.connected) return;
    if (sim !== this.sim) { this.sim = sim; this.goalKey = ''; this.tState = -1; this.tScan = -1; this.humansKey = ''; this.doorsKey = ''; this.sendWorld(sim); }
    // doors: their state (closed / partial / open, how far, who holds it for which robot) whenever it changes
    if (sim.doors.length) {
      // (position in ROS coordinates: x, y of the doorway's centre)
      const doors = sim.doorStates().map(({ x, z, ...d }) => { const [X, Y] = toRos(x, z); return { ...d, x: r3(X), y: r3(Y), open: r3(d.open) }; });
      const key = JSON.stringify(doors);
      if (key !== this.doorsKey) { this.doorsKey = key; this.send({ op: 'doors', t: r3(sim.t), doors }); }
    }
    this.queueLidars(lidars);
    // the people in the scene, so the bridge has speech topics for each (/humans/<id>/audio, audio_text)
    const now0 = performance.now();
    if (!this.humansKey || now0 - this.wHumans > 500) {
      this.wHumans = now0;
      const ids = sim.humans.map(h => h.id), key = ids.join(',') || '-';
      if (key !== this.humansKey) { this.humansKey = key; this.send({ op: 'humans', ids }); }
    }
    if (this.tState < 0 || sim.t > this.tState + 1e-9) {   // every simulation step (30 Hz of sim time)
      this.tState = sim.t;
      const msg = { op: 'state', t: r3(sim.t), robots: sim.robots.map(r => this.robotState(r)),
        humans: sim.humans.filter(h => h.active).map(h => { const [x, y] = toRos(h.x, h.z); return [h.id, r3(x), r3(y), r3(wrap(h.yaw - Math.PI / 2)), r3(h.vx), r3(-h.vz), h.gid]; }) };
      // 2D scans measured since the last state message ride along with it (the bridge publishes them right after the
      // TF of the next state, so costmaps can transform them at once). 3D clouds follow as binary messages.
      if (this.scans2d.length) msg.scans = this.scans2d.splice(0).map(res => ({ id: res.robot.id, sensor: res.sensor.id, t: r3(res.t),
        angle_min: res.angleMin, angle_increment: res.angleInc, range_min: res.rangeMin, range_max: res.rangeMax,
        ranges: res.ranges.map(v => Number.isNaN(v) ? -1 : Number.isFinite(v) ? r3(v) : null) }));   // JSON has neither: -1 NaN, null Infinity
      this.send(msg);
      for (const res of this.clouds.splice(0))
        this.sendBinary({ op: 'points', robot: res.robot.id, sensor: res.sensor.id, t: r3(res.t), n: res.points.length / 3 }, res.points, `${res.robot.id}/${res.sensor.id}/points`);
    }
    // goals: send whenever any robot's goal changes. Only robots ROS drives: Nav2 chasing a goal for a robot
    // that ignores its /cmd_vel just fails its progress checks and loops through recoveries.
    // The heading at the goal is the one the goal came with (goal_pose from ROS; `fixed`), and for a goal that is only
    // a point (scenarios, clicks), the direction the robot arrives from: towards the goal from where it is now.
    const goals = sim.robots.filter(r => r.planner === 'external' && r.goal && !r.done).map(r => {
      const [x, y] = toRos(r.goal[0], r.goal[1]), [rx, ry] = toRos(r.x, r.z);
      return r.goalYaw != null ? { id: r.id, x: r3(x), y: r3(y), th: r3(wrap(r.goalYaw - Math.PI / 2)), fixed: true }
        : { id: r.id, x: r3(x), y: r3(y), th: r3(Math.atan2(y - ry, x - rx)) };
    });
    const keyOf = g => `${g.id}:${g.x.toFixed(2)},${g.y.toFixed(2)}` + (g.fixed ? `,${g.th.toFixed(3)}` : '');
    const key = goals.map(keyOf).join('|');
    if (key !== this.goalKey) {
      // keep the heading from when the goal was first sent, so it does not drift as the robot moves
      const prev = Object.fromEntries((this.lastGoals || []).map(g => [keyOf(g), g]));
      const out = goals.map(g => prev[keyOf(g)] || g);
      this.goalKey = key; this.lastGoals = out; this.send({ op: 'goals', goals: out });
    }
    const now = performance.now();
    if (now - this.wMetrics > 1000) { this.wMetrics = now; this.send({ op: 'metrics', t: r3(sim.t), ended: sim.ended, metrics: sim.summary() }); }
  }

  // ---- incoming ----
  // Messages from the bridge. cmd_vel stamps the command with the sim time so Sim._external can stop the robot
  // when commands stop arriving; plan is the path Nav2 computed, shown in the page for external robots.
  handle(m) {
    const sim = this.sim, robot = id => sim && sim.robots.find(r => r.id === id);
    switch (m.op) {
      case 'hello_ack': this.info = m; this.emit(); break;
      case 'demand': if (this.info) this.info.demand = m.streams; break;
      case 'pose_robot': if (this.info) { this.info.pose_robot = m.id; this.info.pose_choice = m.choice; this.emit(); } break;
      case 'cmd_vel': { const r = robot(m.robot); if (r) r.ext = { v: +m.v || 0, w: +m.w || 0, t: sim.t }; break; }
      // (th: the heading asked for at the goal, in ROS's frame; the simulator's yaw is a quarter turn on)
      case 'goal': { const [x, z] = fromRos(m.x, m.y); this.app.setGoal(m.robot, x, z, Number.isFinite(m.th) ? m.th + Math.PI / 2 : null); break; }
      case 'plan': {
        const r = robot(m.robot); if (!r) break;
        r.extPath = (m.pts || []).map(([X, Y]) => fromRos(X, Y));
        if (r.planner === 'external') { r.path = r.extPath.length ? r.extPath : null; r.pi = 0; }
        break;
      }
      case 'control': this.app.control(m.cmd, m.value); break;
      case 'urdf': this.app.urdf?.(m.xml, m.http_port); break;
      case 'scenario': this.app.loadJSON(typeof m.json === 'string' ? JSON.parse(m.json) : m.json); break;
      case 'speech': this.app.speech?.(m); break;             // { kind, agent, text } from an audio_text topic
      case 'speech_audio': this.app.speechAudio?.(m); break;  // { kind, agent, mime, data (base64) } from an audio topic
      case 'interaction': this.app.interaction?.(m); break;   // { cmd: start | response | end, data }
      case 'door_hold': this.app.doorHold?.(m.data); break;   // from /door/hold
      case 'human_task': this.app.humanTask?.(m.data); break; // from /humans/task
      case 'tts_audio': case 'tts_error': {
        const w = this.ttsWait.get(m.id); if (!w) break;
        this.ttsWait.delete(m.id); clearTimeout(w.timer);
        if (m.op === 'tts_error') w.reject(new Error(m.error || 'TTS failed'));
        else w.resolve({ bytes: Uint8Array.from(atob(m.data), c => c.charCodeAt(0)), dur: m.dur });
        break;
      }
    }
  }
}
