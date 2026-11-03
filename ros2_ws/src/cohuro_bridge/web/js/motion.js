// Procedural human motion written for this project: idle, walk, run, a nod and a head shake. No motion-capture data.
// The pedestrians walk with the Universal Animation Library's clips and stand and run with the project's own
// (assets/anim/); these clips drive everyone when those files are missing.
// The gestures are used by everyone.
//
// Clips are defined on a canonical skeleton: its own joint names (Hips, Spine, LeftArm …), T-pose, facing +Z, the person's left = +X, metres,
// 1.75 m tall. Each clip gives joint rotations relative to that T-pose (gait curves for hips, knees and ankles,
// pelvis rotation and list, counter-rotating spine, arms swinging against the legs). The renderer re-targets the
// result onto every body. Hip height is solved each frame so the lowest point of either foot stays on the floor.
import * as THREE from 'three';

// Height of the canonical skeleton (m). The renderer scales clips to each character's height.
export const HEIGHT = 1.75;
const L = (x, y, z) => [x, y, z], mirror = p => [-p[0], p[1], p[2]];
// T-pose positions of the left-side joints (x = +left, y = up, z = forward); the right side is mirrored in x.
const LEFT = {
  Shoulder: L(0.04, 1.44, 0), Arm: L(0.17, 1.44, 0), ForeArm: L(0.45, 1.44, 0), Hand: L(0.70, 1.44, 0), HandMiddle1: L(0.80, 1.44, 0),
  UpLeg: L(0.09, 0.93, 0), Leg: L(0.09, 0.52, 0), Foot: L(0.09, 0.09, 0), ToeBase: L(0.09, 0.02, 0.13),
};
// T-pose joint positions
export const CANON = {
  Hips: L(0, 0.98, 0), Spine: L(0, 1.08, 0), Spine1: L(0, 1.20, 0), Spine2: L(0, 1.33, 0), Neck: L(0, 1.50, 0), Head: L(0, 1.60, 0), HeadTop_End: L(0, 1.75, 0),
  ...Object.fromEntries(Object.entries(LEFT).flatMap(([k, p]) => [['Left' + k, p], ['Right' + k, mirror(p)]])),
};
// Parent of each joint in the canonical skeleton (Hips is the root).
export const PARENT = { Spine: 'Hips', Spine1: 'Spine', Spine2: 'Spine1', Neck: 'Spine2', Head: 'Neck', HeadTop_End: 'Head' };
for (const s of ['Left', 'Right']) Object.assign(PARENT, {
  [s + 'Shoulder']: 'Spine2', [s + 'Arm']: s + 'Shoulder', [s + 'ForeArm']: s + 'Arm', [s + 'Hand']: s + 'ForeArm', [s + 'HandMiddle1']: s + 'Hand',
  [s + 'UpLeg']: 'Hips', [s + 'Leg']: s + 'UpLeg', [s + 'Foot']: s + 'Leg', [s + 'ToeBase']: s + 'Foot',
});
const ORDER = Object.keys(CANON);  // parents come before children

// ---- small helpers (angles in degrees)
const D = Math.PI / 180, TAU = Math.PI * 2;
const X = new THREE.Vector3(1, 0, 0), Y = new THREE.Vector3(0, 1, 0), Z = new THREE.Vector3(0, 0, 1);
// Rotations about the X, Y and Z axes by a degrees.
const rx = a => new THREE.Quaternion().setFromAxisAngle(X, a * D);
const ry = a => new THREE.Quaternion().setFromAxisAngle(Y, a * D);
const rz = a => new THREE.Quaternion().setFromAxisAngle(Z, a * D);
const mul = (...qs) => qs.reduce((a, b) => a.multiply(b), new THREE.Quaternion());  // mul(A, B) applies B first, then A
// Wrap a phase into [0, 1).
const wrap01 = p => p - Math.floor(p);
const bump = (p, c, w) => { const d = wrap01(p - c + 0.5) - 0.5; return Math.exp(-d * d / (2 * w * w)); };  // periodic bump at phase c

// Sign conventions on the T-pose: thigh forward = rx(-a), knee bend = rx(+a), toes up = rx(-a), lean forward = rx(+a),
// left side forward = ry(-a), left side up = rz(+a). Arms: lower = rz(-s*a), swing forward = rx(-a), elbow bend = ry(-s*a)
// with s = +1 for the left side and -1 for the right.
// Set both legs from a gait function f(phase) -> { hip, knee, ankle, abd } in degrees. The right leg runs half a
// cycle behind the left.
function legs(R, phaseL, f) {
  for (const [s, side] of [[1, 'Left'], [-1, 'Right']]) {
    const g = f(wrap01(phaseL + (s < 0 ? 0.5 : 0)));
    R[side + 'UpLeg'] = mul(rz(s * (g.abd || 0)), rx(-g.hip));
    R[side + 'Leg'] = rx(g.knee);
    R[side + 'Foot'] = rx(-g.ankle);
  }
}
// Set both arms from f(side) -> { clavicle, lower, swing, elbow, wrist } in degrees; side is +1 left, -1 right.
function arms(R, f) {
  for (const [s, side] of [[1, 'Left'], [-1, 'Right']]) {
    const g = f(s);
    R[side + 'Shoulder'] = rz(-s * g.clavicle);
    R[side + 'Arm'] = mul(rx(-g.swing), rz(-s * g.lower));
    R[side + 'ForeArm'] = ry(-s * g.elbow);
    R[side + 'Hand'] = rz(-s * (g.wrist || 0));
  }
}

// Each clip: duration (s), loop, and pose(p) for phase p in [0, 1): local rotations R and a hips offset (metres).
export const CLIPS = {
  // Standing: slow weight shift, breathing in the spine, small head movements, arms hanging relaxed.
  idle: {
    duration: 6, loop: true,
    pose(p) {
      const R = {}, w = TAU * p;
      R.Hips = mul(ry(1.5 * Math.sin(w + 1)), rz(1.2 * Math.sin(w)));
      R.Spine = rx(0.8 * Math.sin(2 * w)); R.Spine1 = rx(0.8 * Math.sin(2 * w)); R.Spine2 = rx(0.5 * Math.sin(2 * w + 0.5));
      R.Neck = ry(5 * Math.sin(w + 2)); R.Head = mul(ry(3 * Math.sin(w + 2.5)), rx(2 * Math.sin(3 * w)));
      legs(R, 0, () => ({ hip: 3, knee: 5, ankle: -2, abd: 1.5 }));
      arms(R, s => ({ clavicle: 5, lower: 70, swing: 2 + 1.5 * Math.sin(2 * w + s), elbow: 10, wrist: 3 }));
      return { R, hips: [0.012 * Math.sin(w), 0, 0] };
    },
  },
  // Walking: hip flexion follows a cosine; the knee bends a little at heel strike (q ~ 0.12) and a lot in swing
  // (q ~ 0.72); the ankle rolls through the stance and pushes off. Arms swing opposite to the legs.
  walk: {
    duration: 1.1, loop: true,
    pose(p) {
      const R = {}, w = TAU * p;
      R.Hips = mul(ry(-5 * Math.cos(w)), rz(3 * Math.sin(w)), rx(3));
      R.Spine = rx(1); R.Spine1 = ry(2.5 * Math.cos(w)); R.Spine2 = mul(ry(2.5 * Math.cos(w)), rz(-1.5 * Math.sin(w)));
      R.Head = rx(-4);
      legs(R, p, q => ({
        hip: 7 + 19 * Math.cos(TAU * (q - 0.02)),
        knee: 4 + 14 * bump(q, 0.12, 0.07) + 58 * bump(q, 0.72, 0.11),
        ankle: 2 + 8 * bump(q, 0.45, 0.12) - 17 * bump(q, 0.62, 0.06) + 6 * bump(q, 0.88, 0.08) - 6 * bump(q, 0.03, 0.04),
        abd: 2 * bump(q, 0.75, 0.15),
      }));
      arms(R, s => { const swing = 3 - s * 15 * Math.cos(w); return { clavicle: 6, lower: 68, swing, elbow: 14 + 0.6 * Math.max(0, swing), wrist: 2 }; });
      return { R, hips: [0.018 * Math.sin(w), 0, 0] };
    },
  },
  // Running: larger strides, deeper knee bends, forward lean, bent elbows, and a short flight phase.
  run: {
    duration: 0.7, loop: true,
    pose(p) {
      const R = {}, w = TAU * p;
      R.Hips = mul(ry(-8 * Math.cos(w)), rz(4 * Math.sin(w)), rx(7));
      R.Spine = rx(4); R.Spine1 = ry(5 * Math.cos(w)); R.Spine2 = ry(5 * Math.cos(w));
      R.Head = rx(-10);
      legs(R, p, q => ({
        hip: 14 + 32 * Math.cos(TAU * (q - 0.03)),
        knee: 18 + 22 * bump(q, 0.1, 0.06) + 92 * bump(q, 0.66, 0.12),
        ankle: 8 * bump(q, 0.3, 0.1) - 22 * bump(q, 0.48, 0.06) + 10 * bump(q, 0.8, 0.1),
        abd: 2 * bump(q, 0.7, 0.15),
      }));
      arms(R, s => { const swing = 6 - s * 32 * Math.cos(w); return { clavicle: 8, lower: 70, swing, elbow: 85 + 10 * Math.max(0, swing) / 38, wrist: 0 }; });
      // flight phase: both feet off the ground once per step
      const flight = 0.035 * (bump(p, 0.42, 0.06) + bump(p, 0.92, 0.06));
      return { R, hips: [0.012 * Math.sin(w), flight, 0], airborne: true };
    },
  },
};

// Forward kinematics on the canonical skeleton: world rotation deltas W (relative to the T-pose) and joint positions.
function fk(R, hips) {
  const W = {}, P = {};
  for (const b of ORDER) {
    const par = PARENT[b], r = R[b] || new THREE.Quaternion();
    if (!par) { W[b] = r.clone(); P[b] = new THREE.Vector3(...CANON[b]).add(new THREE.Vector3(...hips)); continue; }
    W[b] = W[par].clone().multiply(r);
    const off = new THREE.Vector3(...CANON[b]).sub(new THREE.Vector3(...CANON[par])).applyQuaternion(W[par]);
    P[b] = P[par].clone().add(off);
  }
  return { W, P };
}
// lowest point of the soles (heel and toe of each foot)
function soleLow(W, P) {
  let y = Infinity;
  for (const s of ['Left', 'Right']) for (const o of [[0, -0.09, -0.05], [0, -0.09, 0.16]]) y = Math.min(y, P[s + 'Foot'].y + new THREE.Vector3(...o).applyQuaternion(W[s + 'Foot']).y);
  return y;
}

const cache = new Map();
// Sampled clip: frames of { W: {bone: world rotation delta}, P: {bone: position}, hips: offset from the T-pose hips (m) }.
// The hips height of each frame is solved so the lowest point of either sole touches the floor (y = 0).
// Results are cached per clip and frame rate.
export function frames(name, fps = 30) {
  const key = name + fps; if (cache.has(key)) return cache.get(key);
  const c = CLIPS[name], n = Math.max(2, Math.round(c.duration * fps) + 1), out = { duration: c.duration, times: [], frames: [] };
  for (let i = 0; i < n; i++) {
    const t = Math.min(c.duration, i / fps), p = c.loop ? (i === n - 1 ? 0 : t / c.duration) : t / c.duration;  // loops end exactly where they start
    const { R, hips } = c.pose(p);
    const hp = new THREE.Vector3(...hips);
    const g = fk(R, [hp.x, 0, hp.z]); hp.y -= soleLow(g.W, g.P);  // lowest foot on the floor, then any flight on top
    const { W, P } = fk(R, hp.toArray());
    out.times.push(t); out.frames.push({ W, P, hips: hp });
  }
  cache.set(key, out);
  return out;
}

// Ground speed (m/s, for a 1.75 m person) at which an in-place locomotion clip shows no foot sliding:
// a stance foot moves back relative to the hips by one step length per half cycle.
export function strideSpeed(name) {
  const F = frames(name); let mn = Infinity, mx = -Infinity;
  for (const { P } of F.frames) { const z = P.LeftFoot.z - P.Hips.z; mn = Math.min(mn, z); mx = Math.max(mx, z); }
  return (mx - mn) * 2 / F.duration * 0.92;
}

// Head gestures, laid over whatever clip is playing: total head pitch (down +) and yaw (to the left +) in radians at
// time t (s). agree: three nods every 2 s; shake: three shakes every 2 s, fading in and out.
// render.js blends these in and out (over about a third of a second) and adds them to the head's pitch and yaw.
export function gesture(name, t) {
  const p = (t / 2) % 1;
  if (name === 'agree') return { pitch: 20 * D * (0.5 - 0.5 * Math.cos(TAU * 3 * p)), yaw: 0 };
  return { pitch: 0, yaw: 30 * D * Math.sin(TAU * 3 * p) * Math.sin(Math.PI * p) };
}
