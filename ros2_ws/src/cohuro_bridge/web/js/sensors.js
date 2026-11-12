// Robot sensors: 2D lidar, 3D lidar, RGB camera and RGB-D camera. No rendering and no DOM, so it runs in the page
// and in Node. Cameras are rendered by render.js (captureCamera); everything else is here:
//   - sensor specs: defaults, known models, normalisation, ROS topic names
//   - detection of sensors in a URDF (Gazebo <sensor> blocks, else link names and meshes) and their mount poses
//   - ray casting for lidars against walls, furniture (with heights), floor, ceiling, people and robots
//   - SensorHub: runs each sensor at its own rate in simulation time and keeps the latest result
//
// Frames. A sensor's mount is given in the robot's base frame in ROS convention: xyz = [forward, left, up] in metres
// and rpy = [roll, pitch, yaw] in degrees (URDF / ROS order: yaw about z, then pitch about y, then roll about x).
// The base frame sits `lift` metres above the floor (0 for built-in bodies and for URDFs rooted at base_footprint).
// A sensor looks along its own +x, with +y to its left and +z up, like a ROS camera_link or laser link; camera
// images are published in the matching optical frame (z forward, x right, y down).
import { inRects, inObstacle, floorOf, onLevel, solids, SLAB } from './env.js';

const D2R = Math.PI / 180, R2D = 180 / Math.PI;
const hyp = Math.hypot;

export const SENSOR_TYPES = {
  lidar2d: '2D lidar (planar scan)',
  lidar3d: '3D lidar (point cloud)',
  camera: 'RGB camera',
  rgbd: 'RGB-D camera (colour + depth)',
};

// Parameters of each type, used for anything a sensor spec leaves out.
//   hfov: horizontal field of view (deg); samples: rays per sweep (per channel for 3D); channels / vfov: vertical
//   rays and their elevation range (deg); rangeMin / rangeMax (m); noise: range noise (m, about 1 sigma);
//   width / height: image size (px); near / far: camera clip distances (m); depthMin / depthMax: valid depth (m);
//   rate: measurements per second of simulation time; pattern: 'grid' (fixed rays) or 'nonrepetitive' (Livox: the rays
//   shift by a random fraction of a step every sweep, so they cover the field of view over time).
// Resolutions are the real sensors' (points per sweep), not reduced for speed: in the page lidars are rendered on the GPU.
export const SENSOR_DEFAULTS = {
  lidar2d: { hfov: 360, samples: 720, rangeMin: 0.05, rangeMax: 12, noise: 0.01, rate: 20 },
  lidar3d: { hfov: 360, samples: 1024, channels: 16, vfov: [-15, 15], rangeMin: 0.1, rangeMax: 30, noise: 0.01, rate: 20 },
  camera: { hfov: 60, width: 640, height: 480, near: 0.05, far: 60, rate: 20, jpegQuality: 80 },
  rgbd: { hfov: 87, width: 640, height: 480, near: 0.05, far: 60, depthMin: 0.2, depthMax: 10, rate: 20, jpegQuality: 80 },
};

// Known sensor models, matched against a sensor link's name, its parents' names and its mesh file names (and, for a
// robot with a single sensor of that kind, the comments in the URDF). First match wins, so specific models come first.
export const SENSOR_MODELS = [
  { match: /mid.?360/, model: 'Livox Mid-360', type: 'lidar3d', p: { hfov: 360, samples: 500, channels: 40, vfov: [-7, 52], rangeMin: 0.1, rangeMax: 40, pattern: 'nonrepetitive' } },
  { match: /mid.?70|avia|horizon/, model: 'Livox (Mid-70 / Avia)', type: 'lidar3d', p: { hfov: 70, samples: 100, channels: 100, vfov: [-35, 35], rangeMin: 0.1, rangeMax: 90, pattern: 'nonrepetitive' } },
  { match: /livox/, model: 'Livox Mid-360', type: 'lidar3d', p: { hfov: 360, samples: 500, channels: 40, vfov: [-7, 52], rangeMin: 0.1, rangeMax: 40, pattern: 'nonrepetitive' } },
  { match: /vlp.?16|puck|velodyne/, model: 'Velodyne VLP-16', type: 'lidar3d', p: { hfov: 360, samples: 1800, channels: 16, vfov: [-15, 15], rangeMin: 0.9, rangeMax: 100 } },
  { match: /ouster|\bos[0-2]\b|os[0-2]_/, model: 'Ouster OS1-32', type: 'lidar3d', p: { hfov: 360, samples: 1024, channels: 32, vfov: [-22.5, 22.5], rangeMin: 0.3, rangeMax: 120 } },
  { match: /hesai|pandar|xt32/, model: 'Hesai XT32', type: 'lidar3d', p: { hfov: 360, samples: 1000, channels: 32, vfov: [-16, 15], rangeMin: 0.05, rangeMax: 120 } },
  { match: /tim.?571/, model: 'SICK TiM571', type: 'lidar2d', p: { hfov: 270, samples: 811, rangeMin: 0.05, rangeMax: 25 } },
  { match: /tim.?5\d\d|sick/, model: 'SICK TiM5xx', type: 'lidar2d', p: { hfov: 270, samples: 811, rangeMin: 0.05, rangeMax: 10 } },
  { match: /utm.?30|hokuyo_utm/, model: 'Hokuyo UTM-30LX', type: 'lidar2d', p: { hfov: 270, samples: 1081, rangeMin: 0.1, rangeMax: 30 } },
  { match: /(?:^|[^a-z])urg(?![a-z])|hokuyo/, model: 'Hokuyo URG-04LX', type: 'lidar2d', p: { hfov: 240, samples: 683, rangeMin: 0.02, rangeMax: 5.6 } },
  { match: /(?:^|[^a-z])lds(?![a-z])|turtlebot3/, model: 'LDS-01 (TurtleBot3)', type: 'lidar2d', p: { hfov: 360, samples: 360, rangeMin: 0.12, rangeMax: 3.5 } },
  { match: /rplidar|ydlidar/, model: 'RPLIDAR', type: 'lidar2d', p: { hfov: 360, samples: 720, rangeMin: 0.15, rangeMax: 12 } },
  { match: /gemini.?33[05]|orbbec/, model: 'Orbbec Gemini 335L', type: 'rgbd', p: { hfov: 90, width: 640, height: 400, depthMin: 0.17, depthMax: 10 } },
  { match: /realsense|d4[0-9]{2}\b|d4[0-9]{2}_/, model: 'Intel RealSense D435', type: 'rgbd', p: { hfov: 87, width: 848, height: 480, depthMin: 0.2, depthMax: 10 } },
  { match: /kinect|xtion|astra/, model: 'Kinect-class RGB-D', type: 'rgbd', p: { hfov: 60, width: 640, height: 480, depthMin: 0.6, depthMax: 8 } },
  { match: /\bzed/, model: 'Stereolabs ZED', type: 'rgbd', p: { hfov: 110, width: 672, height: 376, depthMin: 0.3, depthMax: 20 } },
];

// ---------------------------------------------------------------- specs
// Fill in a sensor spec (from a scenario, a URDF or the editor). Unknown types become 2D lidars.
export function normalizeSensor(s = {}, i = 0) {
  const type = SENSOR_TYPES[s.type] ? s.type : 'lidar2d';
  const out = { ...SENSOR_DEFAULTS[type], ...s, type };
  out.id = String(s.id || `${type}${i ? i + 1 : ''}`).replace(/[^A-Za-z0-9_]/g, '_');
  out.enabled = s.enabled !== false;
  out.frame = s.frame || `${out.id}_link`;
  out.xyz = [0, 1, 2].map(k => +(s.xyz?.[k] ?? 0) || 0);
  out.rpy = [0, 1, 2].map(k => +(s.rpy?.[k] ?? 0) || 0);
  if (type === 'lidar3d') out.vfov = [+(out.vfov?.[0] ?? -15), +(out.vfov?.[1] ?? 15)];
  if (type === 'camera' || type === 'rgbd') out.optical ||= `${out.frame}_optical_frame`;
  for (const k of ['hfov', 'samples', 'channels', 'rangeMin', 'rangeMax', 'noise', 'rate', 'width', 'height', 'near', 'far', 'depthMin', 'depthMax', 'jpegQuality'])
    if (out[k] != null) out[k] = +out[k];
  out.hfov = Math.min(360, Math.max(1, out.hfov));
  out.rate = Math.max(0.1, out.rate);
  for (const k of ['samples', 'channels', 'width', 'height']) if (out[k] != null) out[k] = Math.max(1, Math.round(out[k]));
  if (out.jpegQuality != null) out.jpegQuality = Math.min(100, Math.max(1, Math.round(out.jpegQuality) || 80));
  return out;
}

// The sensors of a robot: its own list, else its body's (detected in its URDF), else one 2D lidar.
// Ids are made unique, and topics are filled in (see sensorTopic).
export function resolveSensors(list, bodyDefault) {
  const src = Array.isArray(list) ? list : Array.isArray(bodyDefault) ? bodyDefault : defaultSensors();
  const out = [], used = new Set();
  src.forEach((s, i) => {
    const n = normalizeSensor(s, i);
    let id = n.id, k = 2; while (used.has(id)) id = `${n.id}_${k++}`;
    used.add(id); n.id = id; out.push(n);
  });
  const lidars2d = out.filter(s => s.type === 'lidar2d' && s.enabled);
  // With several 2D lidars the one furthest forward is the front one, the one furthest back the rear one.
  const front = lidars2d.reduce((a, s) => s.xyz[0] > a.xyz[0] ? s : a, lidars2d[0]);
  const back = lidars2d.reduce((a, s) => s.xyz[0] <= a.xyz[0] ? s : a, lidars2d[0]);
  for (const s of out) s.topic = s.topicOverride || sensorTopic(s, lidars2d.length, s === front ? 'front' : s === back ? 'back' : null);
  return out;
}

// The default sensor of the built-in bodies: one 360° 2D lidar in the middle of the robot, 0.3 m up.
export function defaultSensors() {
  return [{ id: 'lidar', type: 'lidar2d', frame: 'base_scan', xyz: [0, 0, 0.3], rpy: [0, 0, 0], model: 'Generic 2D lidar' }];
}

// ROS topic of a sensor, relative to the robot's namespace. A robot with a single 2D lidar publishes it on `scan`
// (what Nav2 expects). With several, the front and rear ones (end) publish `scan_front` and `scan_back`, any others
// `<id>/scan`, and `scan` is all of them merged (mergedSpec). 3D lidars publish `<id>/points`. Cameras use `<id>` as
// the prefix of `image_raw` / `camera_info` (RGB) or `color/...` and `depth/...` (RGB-D).
export function sensorTopic(s, n2d = 1, end = null) {
  if (s.type === 'lidar2d') return n2d === 1 ? 'scan' : end ? `scan_${end}` : `${s.id}/scan`;
  if (s.type === 'lidar3d') return `${s.id}/points`;
  return s.id;
}

// Every topic a sensor publishes on (relative to the robot's namespace), for the ROS 2 window and the docs.
export function sensorTopics(s) {
  if (s.type === 'camera') return [`${s.topic}/image_raw`, `${s.topic}/image_raw/compressed`, `${s.topic}/camera_info`];
  if (s.type === 'rgbd') return [`${s.topic}/color/image_raw`, `${s.topic}/color/image_raw/compressed`, `${s.topic}/color/camera_info`, `${s.topic}/depth/image_raw`, `${s.topic}/depth/camera_info`];
  return [s.topic];
}

// The merged scan of a robot with several 2D lidars, as a sensor spec, or null. It is not a real sensor: no rays are
// cast for it, and it is not in r.sensors. Its frame is the URDF's merged-scan frame (r.scanFrame, such as PAL's
// virtual_base_laser_link), else `scan_merged` above the base at the lidars' mean height. A full circle, as fine as
// the finest lidar, at the rate of the fastest. Ranges are measured from this frame, so range_max grows by the
// distance of the furthest lidar. A scan an override already puts on `scan` leaves no room for it.
export function mergedSpec(r) {
  const on = (r.sensors || []).filter(s => s.enabled), lidars = on.filter(s => s.type === 'lidar2d');
  if (lidars.length < 2 || on.some(s => s.topic === 'scan')) return null;
  const m = r.scanFrame || { frame: 'scan_merged', xyz: [0, 0, lidars.reduce((a, s) => a + s.xyz[2], 0) / lidars.length], rpy: [0, 0, 0] };
  const reach = Math.max(...lidars.map(s => hyp(s.xyz[0] - m.xyz[0], s.xyz[1] - m.xyz[1]) + s.rangeMax));
  const samples = Math.ceil(2 * Math.PI / Math.min(...lidars.map(s => lidarGrid(s).inc)));
  return { id: 'scan_merged', type: 'lidar2d', merged: true, enabled: true, topic: 'scan', frame: m.frame, xyz: m.xyz, rpy: m.rpy,
    hfov: 360, samples, rangeMin: Math.min(...lidars.map(s => s.rangeMin)), rangeMax: reach, rate: Math.max(...lidars.map(s => s.rate)), lidars };
}

// Merge lidar results (scan2d or render.js lidarScan, measured at different moments) into one scan from robot r's
// current pose. Each ray goes through the world, using the pose its lidar had when it measured, so the lidars' mounts
// and the robot's movement between their sweeps are taken care of. Per direction the nearest return wins. A direction
// rays went through without a return is Infinity; one no ray reached is NaN (REP-117: unknown), because Infinity would
// tell Nav2 that a blind spot is free and clear real obstacles from its costmap.
export function mergeScans(r, spec, results, pose = sensorWorld(r, spec)) {
  const Rt = tr(pose.R), n = spec.samples, inc = 2 * Math.PI / n, ranges = new Array(n).fill(NaN);
  for (const res of results) for (let i = 0; i < res.ranges.length; i++) {
    const a = res.angleMin + i * res.angleInc, hit = Number.isFinite(res.ranges[i]), t = hit ? res.ranges[i] : res.rangeMax;
    const d = mv(res.pose.R, [Math.cos(a), Math.sin(a), 0]);
    const p = mv(Rt, [0, 1, 2].map(k => res.pose.o[k] + d[k] * t - pose.o[k]));
    const k = Math.min(n - 1, Math.floor((Math.atan2(p[1], p[0]) + Math.PI) / inc));
    if (hit) { const q = hyp(p[0], p[1]); if (!(ranges[k] <= q)) ranges[k] = q; }
    else if (Number.isNaN(ranges[k])) ranges[k] = Infinity;
  }
  return { kind: 'scan', pose, ranges, angleMin: -Math.PI, angleInc: inc, rangeMin: spec.rangeMin, rangeMax: spec.rangeMax };
}

// Pinhole intrinsics of a camera with square pixels: focal length from the horizontal FOV; vfov follows the aspect.
export function cameraIntrinsics(s) {
  const fx = s.width / 2 / Math.tan(s.hfov * D2R / 2);
  return { fx, fy: fx, cx: s.width / 2, cy: s.height / 2, vfov: 2 * Math.atan(s.height / 2 / fx) * R2D };
}

// Short description for the editors: "270° · 10 m · 811 rays · 15 Hz".
export function sensorSummary(s) {
  const r = `${+s.rate.toFixed(1)} Hz`;
  if (s.type === 'lidar2d') return `${s.hfov}° · ${s.rangeMax} m · ${s.samples} rays · ${r}`;
  if (s.type === 'lidar3d') return `${s.hfov}° × ${s.vfov[0]}…${s.vfov[1]}° · ${s.channels} ch · ${s.rangeMax} m · ${r}`;
  const v = cameraIntrinsics(s).vfov;
  return `${s.hfov}° × ${v.toFixed(0)}° · ${s.width}×${s.height}${s.type === 'rgbd' ? ` · depth ${s.depthMin}–${s.depthMax} m` : ''} · ${r}`;
}

// ---------------------------------------------------------------- small 3x3 / pose maths (row-major arrays)
const rx = a => [1, 0, 0, 0, Math.cos(a), -Math.sin(a), 0, Math.sin(a), Math.cos(a)];
const ry = a => [Math.cos(a), 0, Math.sin(a), 0, 1, 0, -Math.sin(a), 0, Math.cos(a)];
const rz = a => [Math.cos(a), -Math.sin(a), 0, Math.sin(a), Math.cos(a), 0, 0, 0, 1];
const mul = (A, B) => { const C = new Array(9); for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) C[i * 3 + j] = A[i * 3] * B[j] + A[i * 3 + 1] * B[3 + j] + A[i * 3 + 2] * B[6 + j]; return C; };
const mv = (A, v) => [A[0] * v[0] + A[1] * v[1] + A[2] * v[2], A[3] * v[0] + A[4] * v[1] + A[5] * v[2], A[6] * v[0] + A[7] * v[1] + A[8] * v[2]];
const tr = A => [A[0], A[3], A[6], A[1], A[4], A[7], A[2], A[5], A[8]];
// Rotation from roll, pitch, yaw (radians) in the URDF / ROS convention: R = Rz(yaw) · Ry(pitch) · Rx(roll).
export const rpyMat = (r, p, y) => mul(rz(y), mul(ry(p), rx(r)));
// Roll, pitch, yaw (radians) of a rotation matrix (inverse of rpyMat).
export const matRpy = R => [Math.atan2(R[7], R[8]), Math.asin(Math.max(-1, Math.min(1, -R[6]))), Math.atan2(R[3], R[0])];
// Rotation of an optical frame relative to its body-convention parent (z forward, x right, y down).
const OPTICAL = rpyMat(-Math.PI / 2, 0, -Math.PI / 2);

// Where a sensor is in the simulator's world and how it is turned. Returns o = [x, y, z] (three.js world: y up) and
// R, a row-major 3x3 whose columns are the sensor's +x (forward), +y (left) and +z (up) axes in world coordinates.
// The robot's body axes in the world: forward (sin yaw, 0, cos yaw), left (cos yaw, 0, -sin yaw), up (0, 1, 0).
export function sensorWorld(r, s) {
  const c = Math.cos(r.yaw), sn = Math.sin(r.yaw);
  const B = [sn, c, 0, 0, 0, 1, c, -sn, 0];               // columns: forward, left, up
  const [mx, my, mz] = s.xyz;
  const o = [r.x + sn * mx + c * my, (r.y || 0) + (r.baseH || 0) + mz, r.z + c * mx - sn * my];
  return { o, R: mul(B, rpyMat(s.rpy[0] * D2R, s.rpy[1] * D2R, s.rpy[2] * D2R)) };
}
// A direction or point given in the sensor frame, in world coordinates.
export const toWorld = (pose, v) => { const w = mv(pose.R, v); return [pose.o[0] + w[0], pose.o[1] + w[1], pose.o[2] + w[2]]; };

// ---------------------------------------------------------------- ray casting
// Heights (m) of the obstacle types as drawn in props.js, so a sensor can see over low furniture. Walls are as high
// as the ceiling indoors; outdoors the edge of the walkable area (kerb and bollards) counts as 1 m.
export const OBSTACLE_HEIGHT = { pillar: 9, column: 9, tree: 5, plant: 1.3, bench: 0.85, planter: 1.1, table: 0.76, desk: 1.25, shelf: 3.6,
  crate: 1.3, counter: 2.0, kiosk: 2.0, lamp: 4.3, bin: 0.95, wall: 1.64, barrier: 0.95,
  glass: 2.8, board: 1.9, stairs: 2.8, elevator: 2.8, door: 2.8, kitchen: 2.2, workdesk: 1.1, cabinet: 1.9, sofa: 0.85,
  liftdoor: 2.6, rail: 1.0 };
// Heights of the built-in robot bodies (URDF robots use their model's height).
export const BODY_HEIGHT = { delivery: 0.75, service: 1.37, base: 0.4, humanoid: 1.62 };

// Height of whatever blocks the grid at (x, z): a wall, an obstacle, or part of an imported world mesh.
// lv: the floor (heights are above that floor).
function heightAt(env, x, z, lv = 0) {
  const F = env.floors ? floorOf(env, lv) : { area: env.walk };
  if (!inRects(F.area, x, z)) return env.outdoor ? 1.0 : (env.ceiling || 3);
  for (const o of env.obstacles) if (onLevel(o, lv)) for (const p of solids(o)) if (inObstacle(p, x, z, 0.12)) return o.type === 'glass' && o.h ? o.h : OBSTACLE_HEIGHT[o.type] ?? 1.5;
  return env.occ ? 1.8 : 1.0;
}

// The height of the tallest thing a ray can hit: the ceiling indoors; outdoors the tallest obstacle, at least 2.5 m
// (people and robots). Cached on the environment.
function maxHeight(env) {
  if (env._sensorTop == null) env._sensorTop = env.outdoor
    ? Math.max(2.5, ...env.obstacles.map(o => OBSTACLE_HEIGHT[o.type] ?? 1.5), env.occ ? 1.8 : 0) : (env.ceiling || 3);
  return env._sensorTop;
}

// The people and other robots a sensor can hit, as upright cylinders [x, z, radius, height].
function bodiesFor(sim, r, range) {
  const out = [];
  // (cylinders [x, z, radius, height, foot height]; only people and robots on about the robot's floor)
  const near = a => Math.abs((a.y || 0) - (r.y || 0)) < 1.6;
  for (const h of sim.humans) if (h.active && near(h) && hyp(h.x - r.x, h.z - r.z) < range + 1)
    out.push([h.x, h.z, h.r * 0.85, (h.seat ? 1.3 : h.model === 'child' ? 1.25 : 1.72) * (h.height || 1), h.y || 0]);
  for (const o of sim.robots) if (o !== r && near(o) && hyp(o.x - r.x, o.z - r.z) < range + 1) out.push([o.x, o.z, o.r, o.bodyH || 0.6, o.y || 0]);
  return out;
}

// Distance along unit direction d from world point o to the first thing hit, or Infinity within rmax.
// Walls and furniture: sphere tracing in the 2D distance field, with a hit only below the obstacle's height (a ray can
// pass over a table). Floor (y = 0) and, indoors, the ceiling: analytically. People and robots: ray-cylinder tests.
// On a world with several floors, the ray stays on the floor of its origin (its walls, furniture, floor and ceiling).
export function castRay(sim, o, d, rmax, bodies) {
  const env = sim.env, lv = env.floors?.length > 1 ? Math.floor((o[1] + 0.3) / env.storey) : 0;
  const g = sim.grids?.get(lv) || sim.grid, fy = lv * (env.storey || 0), hs = hyp(d[0], d[2]);
  const ceil = env.floors?.length > 1 && lv < env.floors[env.floors.length - 1].level ? env.storey - SLAB : env.ceiling;
  let hit = Infinity, tSurf = Infinity;   // tSurf: where the ray meets the floor or the ceiling
  if (d[1] < -1e-9) tSurf = (fy - o[1]) / d[1];
  else if (d[1] > 1e-9 && !env.outdoor && ceil > 0) tSurf = (fy + ceil - o[1]) / d[1];
  let tEnd = Math.min(rmax, tSurf);
  // A rising ray that has climbed above the tallest thing in the world can't hit anything more (saves most of the
  // work for 3D lidars outdoors, whose upper rays would otherwise march to their full range).
  const top = maxHeight(env);
  if (d[1] > 1e-9 && o[1] < fy + top) tEnd = Math.min(tEnd, (fy + top - o[1]) / d[1]);
  if (hs > 1e-6) {
    const xMax = g.ox + (g.nx - 1) * g.res, zMax = g.oz + (g.nz - 1) * g.res;
    for (let t = 0; t < tEnd;) {
      const x = o[0] + d[0] * t, z = o[2] + d[2] * t;
      if (x <= g.ox || z <= g.oz || x >= xMax || z >= zMax) break;   // left the map: only the floor can still be hit
      const c = g.clear(x, z);
      if (c < 0.01) {
        if (o[1] + d[1] * t - fy <= heightAt(env, x, z, lv)) { hit = t; break; }
        t += 0.05 / hs;                                   // above this obstacle: step on through it
      } else t += Math.max(c, 0.02) / hs;
    }
  }
  if (hit === Infinity && tSurf <= rmax) hit = tSurf;    // the floor or the ceiling
  // People and robots: the nearest entry into a cylinder between its foot and its top.
  const a = d[0] * d[0] + d[2] * d[2];
  if (a > 1e-12) for (const [bx, bz, br, bh, by = 0] of bodies) {
    const px = o[0] - bx, pz = o[2] - bz, b = px * d[0] + pz * d[2], cc = px * px + pz * pz - br * br, disc = b * b - a * cc;
    if (disc < 0) continue;
    const t = (-b - Math.sqrt(disc)) / a;
    if (t > 0 && t < hit) { const y = o[1] + d[1] * t - by; if (y >= 0 && y <= bh) hit = t; }
  }
  return hit <= rmax ? hit : Infinity;
}

// The rays of a lidar sweep, shared by the CPU and GPU versions: n azimuths from a0 in steps of inc (radians,
// counter-clockwise about the sensor's +z) and m elevations from e0 in steps of einc. A full 360° sweep starts behind
// the sensor (-180°). With pattern 'nonrepetitive', the whole grid shifts by a random fraction of a step each sweep.
export function lidarGrid(s) {
  const n = s.samples, m = s.type === 'lidar3d' ? s.channels : 1, full = s.hfov >= 359.999, nr = s.pattern === 'nonrepetitive';
  const inc = full ? 2 * Math.PI / n : s.hfov * D2R / Math.max(1, n - (nr ? 0 : 1));
  const v0 = s.type === 'lidar3d' ? s.vfov[0] * D2R : 0, v1 = s.type === 'lidar3d' ? s.vfov[1] * D2R : 0;
  const einc = m > 1 ? (v1 - v0) / (m - (nr ? 0 : 1)) : 0;
  const oa = nr ? Math.random() * inc : 0, oe = nr && m > 1 ? Math.random() * einc : 0;
  return { n, m, inc, einc, a0: (full ? -Math.PI : -s.hfov * D2R / 2) + oa, e0: v0 + oe, full };
}

const jitter = noise => noise ? noise * (Math.random() + Math.random() + Math.random() - 1.5) : 0;

// A 2D lidar sweep. Angles follow sensor_msgs/LaserScan: counter-clockwise about the sensor's +z, from angleMin, with
// `angleInc` between rays. A full 360° sweep starts behind the sensor (-180°). Ranges are Infinity for no return.
export function scan2d(sim, r, s) {
  const pose = sensorWorld(r, s), { n, inc, a0 } = lidarGrid(s);
  const bodies = bodiesFor(sim, r, s.rangeMax), ranges = new Array(n);
  for (let i = 0; i < n; i++) {
    const a = a0 + i * inc, d = mv(pose.R, [Math.cos(a), Math.sin(a), 0]);
    const t = castRay(sim, pose.o, d, s.rangeMax, bodies);
    ranges[i] = t < s.rangeMin || t === Infinity ? Infinity : Math.max(s.rangeMin, t + jitter(s.noise));
  }
  return { kind: 'scan', pose, ranges, angleMin: a0, angleInc: inc, rangeMin: s.rangeMin, rangeMax: s.rangeMax };
}

// A 3D lidar sweep: `channels` rows evenly between vfov[0] and vfov[1] (deg), `samples` columns across hfov.
// Returns the returns as packed x, y, z (sensor frame, metres) in a Float32Array; misses are left out.
export function scan3d(sim, r, s) {
  const pose = sensorWorld(r, s), { n, m, inc, a0, e0, einc } = lidarGrid(s);
  const bodies = bodiesFor(sim, r, s.rangeMax), pts = new Float32Array(n * m * 3);
  let k = 0;
  for (let j = 0; j < m; j++) {
    const e = e0 + j * einc, ce = Math.cos(e), se = Math.sin(e);
    for (let i = 0; i < n; i++) {
      const a = a0 + i * inc, v = [ce * Math.cos(a), ce * Math.sin(a), se];
      const t = castRay(sim, pose.o, mv(pose.R, v), s.rangeMax, bodies);
      if (t === Infinity || t < s.rangeMin) continue;
      const q = t + jitter(s.noise);
      pts[k++] = v[0] * q; pts[k++] = v[1] * q; pts[k++] = v[2] * q;
    }
  }
  return { kind: 'points', pose, points: pts.subarray(0, k) };
}

// ---------------------------------------------------------------- the hub
// Runs every robot's sensors at their own rates in simulation time and keeps each sensor's latest result, for the
// ROS bridge (ros.js) and the sensor-ray overlay (render.js). Lidars are computed here; cameras are only scheduled
// (render.js draws them). Nothing is computed unless something asks for it.
export class SensorHub {
  constructor() { this.reset(); }
  // Forget timers and results (a new Sim: its clock starts again at 0).
  reset() { this.next = new Map(); this.last = new Map(); this.version = 0; this.ready = []; this.epoch = (this.epoch || 0) + 1; }
  key(r, s) { return r.id + '\u0000' + s.id; }
  // Whether sensor s of robot r is due now (and if so, when it is due next). Each sensor starts at its own phase of
  // its period (the first one at once), so they don't all fire in the same frame; real sensors aren't synchronised
  // either.
  _due(sim, r, s) {
    const k = this.key(r, s), period = 1 / s.rate;
    let due = this.next.get(k);
    if (due == null) due = sim.t + period * ((this.next.size * 0.618034) % 1);
    if (sim.t + 1e-9 < due) { this.next.set(k, due); return false; }
    this.next.set(k, sim.t > due + period ? sim.t + period : due + period);
    return true;
  }
  // Start the lidars that are due, and return the results that are ready ({ robot, sensor, t, kind, pose, ... }).
  // gpu(sim, r, s, done): the page's renderer (render.js lidarScan), which casts the rays against the rendered 3D
  // scene. It returns the result, or true when it hands it to done() later (once the GPU has written it; the page
  // collects those with take()). Without it (Node, a page that lost WebGL) the CPU ray caster below is used.
  // A robot's merged scan goes out with each sweep of its fastest lidar, with the latest sweep of the others, built
  // once all of that robot's lidars measured in the same step are back, from the robot's pose at that step.
  tick(sim, gpu = null) {
    const epoch = this.epoch;
    for (const r of sim.robots) {
      const due = (r.sensors || []).filter(s => s.enabled && (s.type === 'lidar2d' || s.type === 'lidar3d') && this._due(sim, r, s));
      if (!due.length) continue;
      const t = sim.t, m = mergedSpec(r), first = m && m.lidars.reduce((a, s) => s.rate > a.rate ? s : a);
      const group = { left: due.length, merge: m && due.includes(first) ? sensorWorld(r, m) : null };
      const finish = (s, res) => {
        if (epoch !== this.epoch) return;   // from before a reset: a trial that is over
        Object.assign(res, { robot: r, sensor: s, t });
        this.last.set(this.key(r, s), res); this.ready.push(res); this.version++;
        if (--group.left || !group.merge) return;
        const parts = m.lidars.map(x => this.last.get(this.key(r, x))).filter(p => p && t - p.t < 2 / p.sensor.rate);
        this.ready.push(Object.assign(mergeScans(r, m, parts, group.merge), { robot: r, sensor: m, t }));
      };
      for (const s of due) {
        let res = null;
        if (gpu) try { res = gpu(sim, r, s, x => finish(s, x)); } catch (e) { console.warn('GPU lidar failed, using the CPU version:', e); res = null; }
        if (res === true) continue;
        finish(s, res ?? (s.type === 'lidar2d' ? scan2d(sim, r, s) : scan3d(sim, r, s)));
      }
    }
    return this.take();
  }
  // The results that became ready since the last call.
  take() { const out = this.ready; this.ready = []; return out; }
  // Whether any sensor (lidar or camera) is due at this time, without starting it: the page poses its 3D scene only
  // for steps that measure something.
  anyDue(sim) {
    for (const r of sim.robots) for (const s of r.sensors || []) {
      if (!s.enabled) continue;
      const due = this.next.get(this.key(r, s));
      if (due == null || sim.t + 1e-9 >= due) return true;
    }
    return false;
  }
  // Cameras whose next image is due, as [robot, sensor] pairs.
  dueCameras(sim) {
    const out = [];
    for (const r of sim.robots) for (const s of r.sensors || [])
      if (s.enabled && (s.type === 'camera' || s.type === 'rgbd') && this._due(sim, r, s)) out.push([r, s]);
    return out;
  }
}

// ---------------------------------------------------------------- URDF detection
// Sensors in a URDF, with their mount poses, plus the URDF's fixed joints (for the bridge to publish as static TF).
//   1. <gazebo reference="link"><sensor type="..."> blocks give the type and the parameters (FOV, resolution, range).
//   2. Otherwise links are recognised by name: lidar / laser / scan / camera / depth ... and known model names
//      (SENSOR_MODELS), also in their mesh file names. Frames that only hang off a sensor (optical frames, mounts,
//      "virtual" merged-scan frames) are skipped; of a sensor link and a geometry-free frame below it (Livox's
//      livox_frame, the point-cloud origin), the frame is taken.
// Returns { sensors: [spec...], tf: [{ parent, child, xyz, rpy (rad) }] }. Parsing is textual, so it runs in Node too.
export function detectSensorsFromUrdf(xml, rootLink) {
  const text = String(xml || ''), body = text.replace(/<!--[\s\S]*?-->/g, '');
  const comments = [...text.matchAll(/<!--([\s\S]*?)-->/g)].map(m => m[1]).join(' ').toLowerCase();
  const attr = (s, k) => (s.match(new RegExp(`\\b${k}\\s*=\\s*"([^"]*)"`)) || [])[1];
  const nums = (s, n) => { const v = String(s || '').trim().split(/\s+/).map(Number); return Array.from({ length: n }, (_, i) => Number.isFinite(v[i]) ? v[i] : 0); };

  const links = new Map();
  for (const m of body.matchAll(/<link\b([^>]*?)(\/>|>([\s\S]*?)<\/link>)/g)) {
    const name = attr(m[1], 'name'); if (!name) continue;
    const inner = m[3] || '';
    links.set(name, { name, visual: /<visual\b/.test(inner), meshes: [...inner.matchAll(/filename\s*=\s*"([^"]+)"/g)].map(x => x[1].toLowerCase()).join(' ') });
  }
  const joints = new Map(), children = new Map(), tf = [];
  for (const m of body.matchAll(/<joint\b([^>]*)>([\s\S]*?)<\/joint>/g)) {
    const parent = attr(m[2].match(/<parent\b[^>]*>/)?.[0] || '', 'link'), child = attr(m[2].match(/<child\b[^>]*>/)?.[0] || '', 'link');
    if (!parent || !child) continue;
    const og = m[2].match(/<origin\b[^>]*>/)?.[0] || '';
    const j = { parent, child, type: attr(m[1], 'type') || 'fixed', xyz: nums(attr(og, 'xyz'), 3), rpy: nums(attr(og, 'rpy'), 3) };
    joints.set(child, j);
    if (!children.has(parent)) children.set(parent, []);
    children.get(parent).push(child);
    if (j.type === 'fixed') tf.push({ parent, child, xyz: j.xyz, rpy: j.rpy });
  }
  const root = rootLink && links.has(rootLink) ? rootLink : [...links.keys()].find(l => !joints.has(l)) || 'base_link';
  // Pose of a link relative to the root, with every joint at zero: [R (3x3), t].
  const fk = l => {
    let R = [1, 0, 0, 0, 1, 0, 0, 0, 1], t = [0, 0, 0];
    for (let c = l, guard = 0; c !== root && guard < 200; guard++) {
      const j = joints.get(c); if (!j) return null;          // not connected to the root
      const Rj = rpyMat(...j.rpy);
      t = mv(Rj, t).map((v, k) => v + j.xyz[k]); R = mul(Rj, R); c = j.parent;
    }
    return [R, t];
  };
  const ancestors = (l, n) => { const out = []; for (let c = joints.get(l)?.parent; c && out.length < n; c = joints.get(c)?.parent) out.push(c); return out; };
  const descr = l => [l, ...ancestors(l, 2)].map(n => n.toLowerCase() + ' ' + (links.get(n)?.meshes || '')).join(' ');

  // 1. Gazebo sensor blocks.
  const found = new Map();   // link -> partial spec
  for (const m of body.matchAll(/<gazebo\b([^>]*)>([\s\S]*?)<\/gazebo>/g)) {
    const ref = attr(m[1], 'reference'), sm = m[2].match(/<sensor\b([^>]*)>([\s\S]*?)<\/sensor>/);
    if (!ref || !sm || !links.has(ref)) continue;
    const gt = (attr(sm[1], 'type') || '').toLowerCase(), g = sm[2];
    const val = (re, def) => { const x = g.match(re); return x ? +x[1] : def; };
    const p = { source: 'gazebo', name: attr(sm[1], 'name') };
    const rate = val(/<update_rate>\s*([\d.eE+-]+)/, null); if (rate) p.rate = rate;
    if (/camera|depth|rgbd|multicamera/.test(gt)) {
      p.type = /depth|rgbd/.test(gt) ? 'rgbd' : 'camera';
      const fov = val(/<horizontal_fov>\s*([\d.eE+-]+)/, null); if (fov) p.hfov = +(fov * R2D).toFixed(2);
      const w = val(/<width>\s*(\d+)/, null), h = val(/<height>\s*(\d+)/, null); if (w) p.width = w; if (h) p.height = h;
      const near = val(/<near>\s*([\d.eE+-]+)/, null), far = val(/<far>\s*([\d.eE+-]+)/, null);
      if (near) p.near = near; if (far) { p.far = far; if (p.type === 'rgbd') p.depthMax = far; }
    } else if (/ray|lidar|laser/.test(gt)) {
      const hz = g.match(/<horizontal>([\s\S]*?)<\/horizontal>/)?.[1] || '', vt = g.match(/<vertical>([\s\S]*?)<\/vertical>/)?.[1] || '';
      const num = (s, k) => { const x = s.match(new RegExp(`<${k}>\\s*([\\d.eE+-]+)`)); return x ? +x[1] : null; };
      const vs = num(vt, 'samples');
      p.type = vs > 1 ? 'lidar3d' : 'lidar2d';
      const hsmp = num(hz, 'samples'), a0 = num(hz, 'min_angle'), a1 = num(hz, 'max_angle');
      if (hsmp) p.samples = hsmp;
      if (a0 != null && a1 != null) p.hfov = +Math.min(360, (a1 - a0) * R2D).toFixed(2);
      if (vs > 1) { p.channels = vs; const v0 = num(vt, 'min_angle'), v1 = num(vt, 'max_angle'); if (v0 != null && v1 != null) p.vfov = [+(v0 * R2D).toFixed(2), +(v1 * R2D).toFixed(2)]; }
      const rg = g.match(/<range>([\s\S]*?)<\/range>/)?.[1] || '';
      const r0 = num(rg, 'min'), r1 = num(rg, 'max'); if (r0 != null) p.rangeMin = r0; if (r1 != null) p.rangeMax = r1;
    } else continue;
    found.set(ref, p);
  }

  // 2. Links recognised by name.
  const SKIP = /optical|virtual|mount|holder|bracket|support|cover|plate|imu|antenna|dock|gps|sonar|ultrasonic|bumper|cliff|wheel|caster|speaker|microphone|screen/;
  const KIND = [
    ['lidar3d', /velodyne|vlp|puck|ouster|hesai|pandar|livox|mid.?360|mid.?70|robosense|rslidar|3d.?lidar|lidar.?3d|\bos[0-2]\b|os[0-2]_/],
    ['lidar2d', /laser|lidar|scan|hokuyo|(?:^|[^a-z])urg(?![a-z])|sick|tim\d|lms\d|rplidar|(?:^|[^a-z])lds(?![a-z])|ydlidar/],
    ['rgbd', /depth|rgbd|realsense|kinect|xtion|astra|orbbec|gemini|\bzed|stereo|d4\d\d/],
    ['camera', /camera|\bcam\b|_cam\b|cam_|rgb|webcam/],
  ];
  const cands = new Map();
  for (const l of links.keys()) {
    if (found.has(l)) continue;
    const n = l.toLowerCase(); if (SKIP.test(n)) continue;
    const k = KIND.find(([, re]) => re.test(n + ' ' + links.get(l).meshes));
    if (k) cands.set(l, k[0]);
  }
  // Of a sensor and a candidate below it of the same kind, keep the geometry-free frame (the data origin), else the top one.
  for (const [l, kind] of [...cands]) {
    if (!cands.has(l)) continue;
    const up = ancestors(l, 6).find(a => cands.get(a) === kind || (kind.startsWith('lidar') && cands.get(a)?.startsWith('lidar')));
    if (!up) continue;
    if (links.get(l).visual) cands.delete(l); else cands.delete(up);
  }
  for (const [l, kind] of cands) {
    let type = kind;
    // A camera with colour or depth frames under it is an RGB-D camera (RealSense / Orbbec naming).
    const kids = (function all(c) { return (children.get(c) || []).flatMap(k => [k, ...all(k)]); })(l);
    if (type === 'camera' && kids.some(k => /depth|color|colour|infra/.test(k.toLowerCase()))) type = 'rgbd';
    found.set(l, { type, source: 'name' });
  }

  // Fill in models, mounts and frames.
  const sensors = [];
  for (const [l, p] of found) {
    const pose = fk(l); if (!pose) continue;
    const kind = p.type, same = [...found.values()].filter(q => q.type === kind || (q.type?.startsWith('lidar') && kind.startsWith('lidar'))).length;
    const hay = descr(l) + (same === 1 ? ' ' + comments : '');
    const mdl = SENSOR_MODELS.find(x => x.match.test(hay) && (x.type === kind || (x.type.startsWith('lidar') && kind.startsWith('lidar')) || (x.type === 'rgbd' && kind === 'camera')));
    let [R, t] = pose;
    if (/optical/.test(l.toLowerCase())) R = mul(R, tr(OPTICAL));   // an optical frame looks along z: turn back to body axes
    const rpy = matRpy(R).map(v => +(v * R2D).toFixed(3));
    const type = p.source === 'gazebo' ? kind : mdl?.type ?? kind;
    const optical = (type === 'camera' || type === 'rgbd')
      ? ((children.get(l) || []).find(k => /optical/.test(k.toLowerCase()) && /color|colour|rgb/.test(k.toLowerCase()))
        || (children.get(l) || []).find(k => /optical/.test(k.toLowerCase())) || null) : null;
    const spec = { id: l.replace(/_(link|frame)$/i, '') || l, type, frame: l, xyz: t.map(v => +v.toFixed(4)), rpy,
      model: mdl?.model || (p.source === 'gazebo' ? `Gazebo sensor ${p.name || ''}`.trim() : `Generic ${SENSOR_TYPES[type].split(' (')[0]}`),
      source: p.source, ...(p.source === 'gazebo' ? {} : mdl?.p || {}) };
    for (const [k, v] of Object.entries(p)) if (!['source', 'name', 'type'].includes(k)) spec[k] = v;
    if (optical) spec.optical = optical;
    sensors.push(spec);
  }
  // Stable order: lidars, then cameras; in each, front before rear, then by name.
  const rank = s => ({ lidar2d: 0, lidar3d: 1, rgbd: 2, camera: 3 })[s.type] * 10 + (/front/.test(s.frame) ? 0 : /rear|back/.test(s.frame) ? 2 : 1);
  sensors.sort((a, b) => rank(a) - rank(b) || a.frame.localeCompare(b.frame));
  // A frame the URDF keeps for a merged scan, such as PAL's virtual_base_laser_link (see mergedSpec).
  const merged = [...links.keys()].find(l => /virtual|merged/i.test(l) && /laser|lidar|scan/i.test(l)), mp = merged && fk(merged);
  const scanFrame = mp ? { frame: merged, xyz: mp[1].map(v => +v.toFixed(4)), rpy: matRpy(mp[0]).map(v => +(v * R2D).toFixed(3)) } : null;
  return { sensors, tf, root, scanFrame };
}
