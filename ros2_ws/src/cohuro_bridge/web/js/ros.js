// Browser side of the ROS 2 bridge. Talks JSON over a WebSocket to the cohuro_bridge ROS 2 node, which turns
// it into real ROS topics (/clock, /tf, /odom, /scan, /map, people markers) and forwards /cmd_vel, goals and plans back.
//
// Frames: the simulator uses (x, z) on the ground with yaw 0 facing +z. ROS uses REP-103: X forward, Y left, Z up.
// Mapping: ROS X = sim x, ROS Y = -sim z, ROS yaw = sim yaw - pi/2.
//
// Messages are JSON objects with an `op` field.
//   page -> bridge: hello (scenario and robots), map, state (20 Hz: robot poses, velocities, joints; people;
//                   lidar scans at 10 Hz), humans (ids, for per-person speech topics), goals, metrics (1 Hz),
//                   said (a line someone said), tts (synthesize a scripted line), interaction_state, doors (every
//                   door's state, on every change)
//   bridge -> page: hello_ack (bridge info, e.g. its TTS engine), cmd_vel, goal, plan, control (play / pause /
//                   restart / speed ...), urdf, scenario, speech, speech_audio, interaction, door_hold, tts_audio / tts_error

const wrap = a => ((a + Math.PI) % (2 * Math.PI) + 2 * Math.PI) % (2 * Math.PI) - Math.PI;
// Round to millimetres / milliradians to keep messages small.
const r3 = v => Math.round(v * 1000) / 1000;
// Position conversion between simulator (x, z) and ROS (X, Y).
export const toRos = (x, z) => [x, -z];
export const fromRos = (X, Y) => [X, -Y];

// A sensor as the bridge needs it (sensors.js spec, angles in radians): its frames, topic and parameters, and for
// cameras the pinhole intrinsics of camera_info.
function rosSensor(s) {
  const out = { id: s.id, type: s.type, frame: s.frame, topic: s.topic, xyz: s.xyz, rpy: s.rpy.map(a => a * Math.PI / 180), rate: s.rate };
  if (s.type === 'lidar2d' || s.type === 'lidar3d') Object.assign(out, { range_min: s.rangeMin, range_max: s.rangeMax, samples: s.samples });
  if (s.type === 'camera' || s.type === 'rgbd') {
    const f = s.width / 2 / Math.tan(s.hfov * Math.PI / 360);
    Object.assign(out, { optical: s.optical, width: s.width, height: s.height, fx: f, fy: f, cx: s.width / 2, cy: s.height / 2 });
  }
  return out;
}

// One WebSocket connection to the bridge. state: 'off' | 'connecting' | 'connected' | 'closed' | 'error'.
// rx / tx count messages for the ROS 2 window; listeners are told about every state change.
export class RosLink {
  constructor(app) {
    this.app = app;               // { setGoal(id, x, z), control(cmd, value), loadJSON(obj), speech(m), speechAudio(m), interaction(m), doorHold(data) }
    this.ws = null; this.state = 'off'; this.error = ''; this.url = '';
    this.sim = null; this.goalKey = ''; this.tState = -1; this.tScan = -1; this.wMetrics = 0;
    this.info = null; this.rx = 0; this.tx = 0; this.listeners = new Set();
    this.humansKey = ''; this.wHumans = 0; this.ttsN = 0; this.ttsWait = new Map();
    this.scans2d = []; this.clouds = [];   // lidar results waiting for the next state message
  }
  // the bridge can synthesize speech (and then publishes it on the speaker's audio topic)
  get tts() { return this.connected && this.info?.tts || null; }
  get connected() { return !!this.ws && this.ws.readyState === 1; }
  onChange(fn) { this.listeners.add(fn); }
  emit() { for (const f of this.listeners) try { f(this); } catch (e) { console.error(e); } }

  // Open the connection (closing any previous one). Messages from a socket that has since been replaced are ignored.
  connect(url) {
    this.disconnect(true);
    this.url = url; this.state = 'connecting'; this.error = ''; this.emit();
    let ws;
    try { ws = new WebSocket(url); } catch (e) { this.state = 'error'; this.error = e.message; this.emit(); return; }
    this.ws = ws;
    ws.onopen = () => { if (this.ws !== ws) return; this.state = 'connected'; this.sim = null; this.emit(); };
    ws.onerror = () => { if (this.ws !== ws) return; this.error = `Could not reach ${url}. Is the cohuro_bridge node running?`; };
    ws.onclose = () => {
      if (this.ws !== ws) return;
      this.ws = null; this.info = null;
      for (const [, w] of this.ttsWait) { clearTimeout(w.timer); w.reject(new Error('disconnected')); }
      this.ttsWait.clear();
      this.state = this.state === 'connected' ? 'closed' : 'error';
      if (this.state === 'closed') this.error = 'The bridge closed the connection.';
      this.emit();
    };
    ws.onmessage = e => { this.rx++; try { this.handle(JSON.parse(e.data)); } catch (err) { console.warn('ROS bridge message ignored:', err); } };
  }
  disconnect(silent) {
    if (this.ws) { const w = this.ws; this.ws = null; try { w.close(); } catch {} }
    if (!silent) { this.state = 'off'; this.info = null; this.error = ''; this.emit(); }
  }
  send(o) { if (this.connected) { this.ws.send(JSON.stringify(o)); this.tx++; } }
  // A binary message: [uint32 little-endian length of the JSON header][header][zero padding to 4 bytes][payload].
  // Used for point clouds and images, which would triple in size as JSON.
  sendBinary(header, payload) {
    if (!this.connected) return;
    const h = new TextEncoder().encode(JSON.stringify(header)), off = (4 + h.length + 3) & ~3;
    const p = payload instanceof Uint8Array ? payload : new Uint8Array(payload.buffer, payload.byteOffset, payload.byteLength);
    const buf = new Uint8Array(off + p.length);
    new DataView(buf.buffer).setUint32(0, h.length, true);
    buf.set(h, 4); buf.set(p, off);
    this.ws.send(buf); this.tx++;
  }
  // A camera image from render.js (captureCamera): colour as rgb8, and for RGB-D also depth as 32FC1 (metres).
  sendImage(r, s, img, t) {
    const base = { op: 'image', robot: r.id, sensor: s.id, t: r3(t), width: img.w, height: img.h };
    this.sendBinary({ ...base, stream: s.type === 'rgbd' ? 'color' : 'image', encoding: 'rgb8' }, img.rgb);
    if (img.depth) this.sendBinary({ ...base, stream: 'depth', encoding: '32FC1' }, img.depth);
  }

  // ---- outgoing ----
  // Sent once per Sim (scenario start or restart): the robots, so the bridge can create their topics, and the map.
  sendWorld(sim) {
    this.send({ op: 'hello', scenario: sim.sc.name, seed: sim.seed,
      robots: sim.robots.map(r => ({ id: r.id, type: r.type, radius: r.r, planner: r.planner, max_speed: r.vmax, base_frame: this.app.baseFrame?.(r) || 'base_link',
        sensors: (r.sensors || []).filter(s => s.enabled).map(rosSensor), tf: this.app.robotTf?.(r) || [] })) });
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
      const doors = sim.doorStates().map(d => ({ ...d, open: r3(d.open) })), key = JSON.stringify(doors);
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
    if (this.tState < 0 || sim.t >= this.tState + 0.05 - 1e-9) {
      this.tState = sim.t;
      const msg = { op: 'state', t: r3(sim.t), robots: sim.robots.map(r => this.robotState(r)),
        humans: sim.humans.filter(h => h.active).map(h => { const [x, y] = toRos(h.x, h.z); return [h.id, r3(x), r3(y), r3(wrap(h.yaw - Math.PI / 2)), r3(h.vx), r3(-h.vz), h.gid]; }) };
      // 2D scans measured since the last state message ride along with it (the bridge publishes them right after the
      // TF of the next state, so costmaps can transform them at once). 3D clouds follow as binary messages.
      if (this.scans2d.length) msg.scans = this.scans2d.splice(0).map(res => ({ id: res.robot.id, sensor: res.sensor.id, t: r3(res.t),
        angle_min: res.angleMin, angle_increment: res.angleInc, range_min: res.rangeMin, range_max: res.rangeMax,
        ranges: res.ranges.map(v => Number.isFinite(v) ? r3(v) : null) }));
      this.send(msg);
      for (const res of this.clouds.splice(0))
        this.sendBinary({ op: 'points', robot: res.robot.id, sensor: res.sensor.id, t: r3(res.t), n: res.points.length / 3 }, res.points);
    }
    // goals: send whenever any robot's goal changes. Only robots ROS drives: Nav2 chasing a goal for a robot
    // that ignores its /cmd_vel just fails its progress checks and loops through recoveries.
    const goals = sim.robots.filter(r => r.planner === 'external' && r.goal && !r.done).map(r => {
      const [x, y] = toRos(r.goal[0], r.goal[1]), [rx, ry] = toRos(r.x, r.z);
      return { id: r.id, x: r3(x), y: r3(y), th: r3(Math.atan2(y - ry, x - rx)) };
    });
    const key = goals.map(g => `${g.id}:${g.x.toFixed(2)},${g.y.toFixed(2)}`).join('|');
    if (key !== this.goalKey) {
      // keep the heading from when the goal was first sent, so it does not drift as the robot moves
      const prev = Object.fromEntries((this.lastGoals || []).map(g => [`${g.id}:${g.x.toFixed(2)},${g.y.toFixed(2)}`, g]));
      const out = goals.map(g => prev[`${g.id}:${g.x.toFixed(2)},${g.y.toFixed(2)}`] || g);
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
      case 'cmd_vel': { const r = robot(m.robot); if (r) r.ext = { v: +m.v || 0, w: +m.w || 0, t: sim.t }; break; }
      case 'goal': { const [x, z] = fromRos(m.x, m.y); this.app.setGoal(m.robot, x, z); break; }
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
