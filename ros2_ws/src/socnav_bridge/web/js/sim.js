// Social navigation simulation core. No rendering, no DOM: runs in a browser or in Node.
// Humans: social force model (Helbing & Molnar) with tasks, groups, queues and robot awareness.
// Robots: unicycle kinematics, A* global path + selectable local planner.
import { buildEnv, inRects, inObstacle, seatsOf, SEAT_Y } from './env.js';
import { Interactions, estimateSpeech, rosId } from './interact.js';
export { parseDialogue, dialogueText, estimateSpeech, rosId, RESPONSES, PHASES, TALK_DEFAULTS } from './interact.js';

export const DT = 1 / 30;
const TAU = Math.PI * 2;
export const wrap = a => ((a + Math.PI) % TAU + TAU) % TAU - Math.PI;
const clamp = (v, a, b) => v < a ? a : v > b ? b : v;
const hyp = Math.hypot;

export function makeRng(seed) {
  let a = (seed >>> 0) || 1;
  return () => { a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
}

export const ROBOT_TYPES = {
  delivery: { label: 'Delivery rover', r: 0.38, vmax: 1.0 },
  service:  { label: 'Service robot',  r: 0.32, vmax: 1.0 },
  base:     { label: 'Mobile base',    r: 0.22, vmax: 0.8 },
  humanoid: { label: 'Humanoid',       r: 0.28, vmax: 1.1 },
};
// URDF robots register here at runtime as 'urdf:<name>' (see urdf.js).
export function registerRobotType(key, def) { ROBOT_TYPES[key] = def; }

// Pedestrian bodies. The renderer registers extra characters (assets/humans/index.json); they join the 'mixed'
// rotation. The choice uses the appearance random stream only, so it never changes trajectories or metrics.
// 'mixed' is adults (some of them older); children only come when a group asks for them.
export const HUMAN_MODELS = ['woman', 'man', 'xbot', 'child', 'elder'];
const BUILT_IN_MODELS = HUMAN_MODELS.length;
export function registerHumanModel(key) { if (!HUMAN_MODELS.includes(key)) HUMAN_MODELS.push(key); }
function pickModel(g, ra) {
  if (g.model !== 'mixed') return HUMAN_MODELS.includes(g.model) ? g.model : 'man';
  const extra = HUMAN_MODELS.slice(BUILT_IN_MODELS);
  if (extra.length && ra() < 0.35) return extra[Math.floor(ra() * extra.length)];
  if (ra() < 0.12) return 'elder';
  return ra() < 0.5 ? 'man' : ra() < 0.8 ? 'woman' : 'xbot';
}
const typeDef = (t, spec) => ROBOT_TYPES[t] || { label: t, r: spec?.radius ?? 0.3, vmax: 0.8 };

export const PLANNERS = {
  dwa_social:   'Social DWA (proxemics-aware)',
  social_force: 'Social force',
  stop_wait:    'Stop and wait',
  naive:        'Naive path following',
  external:     'External (ROS 2 cmd_vel)',
};
export const HUMAN_TASKS = {
  wander: 'Wander between random goals',
  goto: 'Walk to a goal',
  flow: 'Stream from spawn to goal (respawn)',
  patrol: 'Walk a waypoint loop',
  chat: 'Stand in conversation circles',
  queue: 'Wait in a queue',
  stand: 'Stand still',
  sit: 'Sit at desks, tables and benches',
  followRobot: 'Follow a robot (being guided)',
};
export const ROBOT_TASKS = {
  goto: 'Go to goal', patrol: 'Patrol waypoints', random: 'Roam random goals',
  follow: 'Follow a person', guide: 'Guide a person to goal', idle: 'Stay idle',
};

// ---------- scenario normalisation ----------
export function normalizeScenario(s) {
  s = JSON.parse(JSON.stringify(s || {}));
  s.name ??= 'Untitled scenario';
  s.seed = (s.seed ?? 1) | 0;
  s.env ??= { preset: 'plaza' };
  s.humans ??= []; s.robots ??= []; s.events ??= [];
  s.humans.forEach((g, i) => {
    g.id ??= 'p' + (i + 1);
    g.task = HUMAN_TASKS[g.task] ? g.task : 'wander';
    g.count = clamp(g.count ?? 1, 0, 120) | 0;
    g.speed ??= [1.0, 1.4];
    g.awareness ??= 0.7;
    g.distracted ??= 0;
    g.carry ??= 0;
    g.walker ??= 0;
    g.groupSize ??= g.task === 'chat' ? 3 : 1;
    g.model ??= 'mixed';
    g.startTime ??= 0;
  });
  s.robots.forEach((r, i) => {
    r.id ??= 'r' + (i + 1);
    r.type = ROBOT_TYPES[r.type] || /^urdf:/.test(r.type || '') ? r.type : 'delivery';
    r.planner = PLANNERS[r.planner] ? r.planner : 'dwa_social';
    r.task = ROBOT_TASKS[r.task] ? r.task : 'goto';
    r.maxSpeed ??= typeDef(r.type, r).vmax;
    r.comfort ??= 1.0;
    r.socialWeight ??= 1.5;
    r.start ??= { x: 0, z: 0, yaw: 0 };
  });
  return s;
}

// ---------- spatial grid: signed distance field + A* ----------
const RES = 0.1;
function edt1d(f, n, d, v, z) {
  let k = 0; v[0] = 0; z[0] = -1e20; z[1] = 1e20;
  for (let q = 1; q < n; q++) {
    let s = ((f[q] + q * q) - (f[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k]);
    while (s <= z[k]) { k--; s = ((f[q] + q * q) - (f[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k]); }
    k++; v[k] = q; z[k] = s; z[k + 1] = 1e20;
  }
  k = 0;
  for (let q = 0; q < n; q++) { while (z[k + 1] < q) k++; d[q] = (q - v[k]) * (q - v[k]) + f[v[k]]; }
}
function edt2d(mask, nx, nz, target) { // squared distance to nearest cell where mask==target
  const out = new Float64Array(nx * nz), n = Math.max(nx, nz);
  const f = new Float64Array(n), d = new Float64Array(n), v = new Int32Array(n), z = new Float64Array(n + 1);
  for (let i = 0; i < nx; i++) {
    for (let j = 0; j < nz; j++) f[j] = mask[j * nx + i] === target ? 0 : 1e20;
    edt1d(f, nz, d, v, z);
    for (let j = 0; j < nz; j++) out[j * nx + i] = d[j];
  }
  for (let j = 0; j < nz; j++) {
    for (let i = 0; i < nx; i++) f[i] = out[j * nx + i];
    edt1d(f, nx, d, v, z);
    for (let i = 0; i < nx; i++) out[j * nx + i] = d[i];
  }
  return out;
}

class Heap {
  constructor() { this.k = []; this.p = []; }
  push(key, pr) {
    const k = this.k, p = this.p; let i = k.length; k.push(key); p.push(pr);
    while (i > 0) { const j = (i - 1) >> 1; if (p[j] <= pr) break; k[i] = k[j]; p[i] = p[j]; i = j; }
    k[i] = key; p[i] = pr;
  }
  pop() {
    const k = this.k, p = this.p, top = k[0], lk = k.pop(), lp = p.pop(), n = k.length;
    if (n) {
      let i = 0;
      for (;;) {
        let c = 2 * i + 1; if (c >= n) break;
        if (c + 1 < n && p[c + 1] < p[c]) c++;
        if (p[c] >= lp) break;
        k[i] = k[c]; p[i] = p[c]; i = c;
      }
      k[i] = lk; p[i] = lp;
    }
    return top;
  }
  get size() { return this.k.length; }
}

export class Grid {
  constructor(env) {
    const [x0, z0, x1, z1] = env.bounds, m = 1.2;
    this.ox = x0 - m; this.oz = z0 - m;
    const nx = this.nx = Math.ceil((x1 - x0 + 2 * m) / RES) + 1;
    const nz = this.nz = Math.ceil((z1 - z0 + 2 * m) / RES) + 1;
    const mask = new Uint8Array(nx * nz); // 1 = blocked
    for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++)
      mask[j * nx + i] = inRects(env.walk, this.ox + i * RES, this.oz + j * RES) ? 0 : 1;
    for (const o of env.obstacles) {
      const ext = o.shape === 'circle' ? o.r : hyp(o.w, o.d) / 2;
      const i0 = Math.max(0, Math.floor((o.x - ext - this.ox) / RES)), i1 = Math.min(nx - 1, Math.ceil((o.x + ext - this.ox) / RES));
      const j0 = Math.max(0, Math.floor((o.z - ext - this.oz) / RES)), j1 = Math.min(nz - 1, Math.ceil((o.z + ext - this.oz) / RES));
      for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++)
        if (inObstacle(o, this.ox + i * RES, this.oz + j * RES)) mask[j * nx + i] = 1;
    }
    if (env.occ) { // occupancy rasterized from an imported world mesh
      const o = env.occ;
      for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) {
        const oi = Math.floor((this.ox + i * RES - o.ox) / o.res), oj = Math.floor((this.oz + j * RES - o.oz) / o.res);
        if (oi >= 0 && oj >= 0 && oi < o.nx && oj < o.nz && o.data[oj * o.nx + oi]) mask[j * nx + i] = 1;
      }
    }
    this.mask = mask; this.res = RES;
    const dOut = edt2d(mask, nx, nz, 1), dIn = edt2d(mask, nx, nz, 0);
    const sd = this.sd = new Float32Array(nx * nz);
    for (let c = 0; c < nx * nz; c++) sd[c] = mask[c] ? -(Math.sqrt(dIn[c]) * RES - RES / 2) : Math.sqrt(dOut[c]) * RES - RES / 2;
    // coarse planning grid
    this.pr = 0.2; this.px = Math.ceil(nx / 2); this.pz = Math.ceil(nz / 2);
    this.pclr = new Float32Array(this.px * this.pz);
    for (let j = 0; j < this.pz; j++) for (let i = 0; i < this.px; i++)
      this.pclr[j * this.px + i] = this.clear(this.ox + i * this.pr, this.oz + j * this.pr);
  }
  clear(x, z) { // bilinear signed clearance in metres
    let fx = (x - this.ox) / RES, fz = (z - this.oz) / RES;
    if (fx < 0 || fz < 0 || fx >= this.nx - 1 || fz >= this.nz - 1) return -1;
    const i = fx | 0, j = fz | 0, tx = fx - i, tz = fz - j, n = this.nx, s = this.sd, c = j * n + i;
    return (s[c] * (1 - tx) + s[c + 1] * tx) * (1 - tz) + (s[c + n] * (1 - tx) + s[c + n + 1] * tx) * tz;
  }
  grad(x, z) {
    const h = RES;
    const gx = this.clear(x + h, z) - this.clear(x - h, z), gz = this.clear(x, z + h) - this.clear(x, z - h);
    const l = hyp(gx, gz) || 1;
    return [gx / l, gz / l];
  }
  los(ax, az, bx, bz, rad, blk) {
    const d = hyp(bx - ax, bz - az), n = Math.ceil(d / 0.1);
    for (let k = 1; k <= n; k++) { const t = k / n; if (this.clear(ax + (bx - ax) * t, az + (bz - az) * t) < rad) return false; }
    if (blk) for (const b of blk) if (segDist(ax, az, bx, bz, b[0], b[1]) < b[2]) return false;
    return true;
  }
  nearestFree(x, z, rad) {
    if (this.clear(x, z) >= rad) return [x, z];
    let best = null, bd = 1e9;
    for (let dz = -4; dz <= 4; dz += 0.2) for (let dx = -4; dx <= 4; dx += 0.2) {
      const d = dx * dx + dz * dz;
      if (d < bd && this.clear(x + dx, z + dz) >= rad) { bd = d; best = [x + dx, z + dz]; }
    }
    return best || [x, z];
  }
  path(ax, az, bx, bz, rad, blk = null) {
    [ax, az] = this.nearestFree(ax, az, rad); [bx, bz] = this.nearestFree(bx, bz, rad);
    // blockers that contain the start or goal are ignored (we must be able to leave / arrive)
    if (blk) blk = blk.filter(b => hyp(ax - b[0], az - b[1]) > b[2] && hyp(bx - b[0], bz - b[1]) > b[2]);
    if (blk && !blk.length) blk = null;
    if (this.los(ax, az, bx, bz, rad, blk)) return [[bx, bz]];
    const W = this.px, H = this.pz, pr = this.pr;
    const ci = x => clamp(Math.round((x - this.ox) / pr), 0, W - 1), cj = z => clamp(Math.round((z - this.oz) / pr), 0, H - 1);
    const s = cj(az) * W + ci(ax), g = cj(bz) * W + ci(bx);
    const gs = new Float32Array(W * H).fill(Infinity), from = new Int32Array(W * H).fill(-1), closed = new Uint8Array(W * H);
    const heap = new Heap(), gi = g % W, gj = (g / W) | 0, rr = rad * 0.9;
    let dyn = null;
    if (blk) {
      dyn = new Uint8Array(W * H);
      for (const [cx, cz, cr] of blk) {
        const i0 = Math.max(0, Math.floor((cx - cr - this.ox) / pr)), i1 = Math.min(W - 1, Math.ceil((cx + cr - this.ox) / pr));
        const j0 = Math.max(0, Math.floor((cz - cr - this.oz) / pr)), j1 = Math.min(H - 1, Math.ceil((cz + cr - this.oz) / pr));
        for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) if (hyp(this.ox + i * pr - cx, this.oz + j * pr - cz) < cr) dyn[j * W + i] = 1;
      }
    }
    const h = c => { const dx = Math.abs(c % W - gi), dz = Math.abs(((c / W) | 0) - gj); return (dx + dz + (Math.SQRT2 - 2) * Math.min(dx, dz)) * pr; };
    gs[s] = 0; heap.push(s, h(s));
    const nb = [[1, 0, 1], [-1, 0, 1], [0, 1, 1], [0, -1, 1], [1, 1, Math.SQRT2], [1, -1, Math.SQRT2], [-1, 1, Math.SQRT2], [-1, -1, Math.SQRT2]];
    let found = false, iter = 0;
    while (heap.size && iter++ < 200000) {
      const c = heap.pop(); if (closed[c]) continue; closed[c] = 1;
      if (c === g) { found = true; break; }
      const i = c % W, j = (c / W) | 0;
      for (const [di, dj, w] of nb) {
        const ni = i + di, nj = j + dj; if (ni < 0 || nj < 0 || ni >= W || nj >= H) continue;
        const n = nj * W + ni; if (closed[n]) continue;
        const clr = this.pclr[n]; if ((clr < rr || dyn && dyn[n]) && n !== g) continue;
        const cost = gs[c] + w * pr * (1 + 1.5 * Math.max(0, 1.1 - clr));
        if (cost < gs[n]) { gs[n] = cost; from[n] = c; heap.push(n, cost + h(n)); }
      }
    }
    if (!found) return blk ? this.path(ax, az, bx, bz, rad) : [[bx, bz]];
    const cells = []; for (let c = g; c !== -1; c = from[c]) cells.push([this.ox + (c % W) * pr, this.oz + ((c / W) | 0) * pr]);
    cells.reverse(); cells[cells.length - 1] = [bx, bz];
    // string pulling
    const out = []; let cx = ax, cz = az, k = 0;
    while (k < cells.length - 1) {
      let far = k;
      for (let m = cells.length - 1; m > k; m--) if (this.los(cx, cz, cells[m][0], cells[m][1], rad * 0.95, blk)) { far = m; break; }
      if (far === k) far = k + 1;
      out.push(cells[far]); [cx, cz] = cells[far]; k = far;
    }
    return out.length ? out : [[bx, bz]];
  }
}

function segDist(ax, az, bx, bz, px, pz) {
  const dx = bx - ax, dz = bz - az, l2 = dx * dx + dz * dz;
  const t = l2 ? clamp(((px - ax) * dx + (pz - az) * dz) / l2, 0, 1) : 0;
  return hyp(ax + dx * t - px, az + dz * t - pz);
}

// ---------- region helpers ----------
function sampleRegion(sim, reg, rad = 0.3, tries = 300) {
  const rng = sim.rng, [bx0, bz0, bx1, bz1] = sim.env.bounds;
  for (let t = 0; t < tries; t++) {
    let x, z;
    if (!reg) { x = bx0 + rng() * (bx1 - bx0); z = bz0 + rng() * (bz1 - bz0); }
    else if (reg.w != null || reg.d != null) { x = reg.x + (rng() - 0.5) * (reg.w ?? 1); z = reg.z + (rng() - 0.5) * (reg.d ?? 1); }
    else { const a = rng() * TAU, r = Math.sqrt(rng()) * (reg.r ?? 0); x = reg.x + Math.cos(a) * r; z = reg.z + Math.sin(a) * r; }
    if (sim.grid.clear(x, z) > rad + 0.15 && !sim._occupied(x, z, rad)) return [x, z];
  }
  return reg ? sim.grid.nearestFree(reg.x, reg.z, rad) : [0, 0];
}
const rand = (rng, a, b) => a + rng() * (b - a);
const seatKey = st => `${st.x.toFixed(2)},${st.z.toFixed(2)}`;

// ---------- the simulator ----------
export class Sim {
  constructor(scenario, opts = {}) {
    this.sc = normalizeScenario(scenario);
    this.seed = opts.seed ?? this.sc.seed;
    this.rng = makeRng(this.seed);
    this.rngLook = makeRng((this.seed * 2654435761) >>> 0 ^ 0x5bd1e995); // appearance only, separate stream
    this.env = buildEnv(this.sc.env);
    this.grid = new Grid(this.env);
    this.t = 0; this.humans = []; this.robots = []; this.groups = []; this.chats = []; this.queues = []; this.seatsTaken = new Set();
    this.notes = []; this.ended = false; this.wantPause = false; this.keepRunning = false;
    this.traj = []; this._trajT = -1; this.record = opts.record !== false;
    this.events = this.sc.events.map(e => ({ ...e, fired: false }));
    // Speech and conversations. Their random streams are separate, so trajectories stay as they were until someone talks.
    // audio: true when a voice layer plays the speech (the page); scripted lines then last until their audio has played.
    this.audio = false; this.said = []; this.transcript = []; this.talkEvents = []; this._uttN = 0;
    this.talk = new Interactions(this, makeRng((this.seed * 2246822519) >>> 0 ^ 0x27d4eb2f), makeRng((this.seed * 3266489917) >>> 0 ^ 0x165667b1));
    for (const r of this.sc.robots) this.addRobot(r);
    for (const g of this.sc.humans) this.addGroup(g);
  }

  _occupied(x, z, rad) {
    for (const h of this.humans) if (hyp(h.x - x, h.z - z) < h.r + rad + 0.1) return true;
    for (const r of this.robots) if (hyp(r.x - x, r.z - z) < r.r + rad + 0.3) return true;
    return false;
  }

  // ----- humans -----
  addGroup(g) {
    g = normalizeScenario({ humans: [g] }).humans[0];
    if (this.groups.find(o => o.id === g.id)) g.id += '_' + this.groups.length;
    const G = { spec: g, members: [], subgroups: [] };
    this.groups.push(G);
    const rng = this.rng, n = g.count, ra = this.rngLook;
    const mk = (i, x, z, rank = i % 3) => {  // rank: place in a walking group or circle (families: the first is the adult)
      const h = {
        kind: 'human', id: `${g.id}-${i + 1}`, gid: g.id, idx: i, x, z, vx: 0, vz: 0, yaw: rand(rng, -Math.PI, Math.PI),
        r: 0.24 + rng() * 0.04, v0: rand(rng, g.speed[0], g.speed[1]), awareness: g.awareness,
        distracted: rng() < g.distracted, model: pickModel(g, ra),
        height: 0.94 + ra() * 0.12, tint: ra(), start: g.startTime, goal: null, path: null, pi: 0, wait: 0, state: 'move',
        gesture: null, gestT: rand(rng, 1, 5), gaze: 0, phone: false, active: true, G, replan: 0, goalVer: 0,
      };
      h.phone = h.distracted;
      if (g.model === 'family') h.model = rank === 0 ? (ra() < 0.5 ? 'man' : 'woman') : 'child';
      if (h.model === 'child') h.r = 0.17 + (h.r - 0.24) * 0.75;
      // a walking frame: slow, and the frame in front takes room (draws only when the group has any)
      if (g.walker > 0 && rng() < g.walker) {
        h.walker = true; h.v0 = Math.min(h.v0, rand(rng, 0.45, 0.7)); h.r += 0.12; h.phone = false;
        if (g.model === 'mixed') h.model = 'elder';
      }
      if (g.carry > 0 && !h.walker && ra() < g.carry) { h.carry = true; h.phone = false; }  // a box in both hands
      this.humans.push(h); G.members.push(h); return h;
    };

    if (g.task === 'sit') {  // on the chairs of desks and tables and on benches in the area, else on a chair of their own
      const reg = g.area || g.at || g.spawn || null, seats = this._freeSeats(reg);
      for (let i = 0; i < n; i++) {
        let st = seats[i];
        if (!st) { const [x, z] = sampleRegion(this, reg, 0.45); st = { x, z, yaw: g.face != null ? g.face * Math.PI / 180 : rand(rng, -Math.PI, Math.PI), kind: 'chair', seatY: SEAT_Y.chair, front: null }; }
        this.seatsTaken.add(seatKey(st));
        const h = mk(i, st.x, st.z);
        h.seat = st; h.yaw = st.yaw; h.state = 'hold'; h.slot = [st.x, st.z]; h.home = [st.x, st.z]; h.walker = false; h.carry = false;
      }
      return G;
    }

    if (g.task === 'chat') {
      const size = Math.max(2, g.groupSize | 0), nc = Math.ceil(n / size);
      let made = 0;
      for (let c = 0; c < nc; c++) {
        const k = Math.min(size, n - made); if (k <= 0) break;
        const ro = 0.38 + 0.11 * k;
        const [cx, cz] = sampleRegion(this, g.at || g.spawn, ro + 0.4);
        const chat = { x: cx, z: cz, ro, gid: g.id, members: [] };
        this.chats.push(chat);
        const a0 = rng() * TAU;
        for (let m = 0; m < k; m++) {
          const a = a0 + m * TAU / k + rand(rng, -0.15, 0.15);
          const h = mk(made++, cx + Math.sin(a) * ro, cz + Math.cos(a) * ro, m);
          h.slot = [h.x, h.z]; h.yaw = wrap(a + Math.PI); h.chat = chat; h.state = 'hold'; chat.members.push(h);
        }
      }
      return G;
    }
    if (g.task === 'queue') {
      const at = g.at || g.spawn || { x: 0, z: 0 }, dir = (g.dir ?? 0) * Math.PI / 180;
      const Q = { gid: g.id, x: at.x, z: at.z, dir, spacing: g.spacing ?? 0.8, service: g.serviceTime ?? 6, timer: g.serviceTime ?? 6, order: [], exit: g.exit || null };
      this.queues.push(Q);
      for (let i = 0; i < n; i++) {
        const [sx, sz] = this._queueSlot(Q, i);
        const h = mk(i, sx + rand(rng, -0.05, 0.05), sz + rand(rng, -0.05, 0.05));
        h.queue = Q; h.state = 'queue'; h.yaw = wrap(dir + Math.PI); Q.order.push(h);
      }
      return G;
    }

    // moving or standing tasks, optionally in walking subgroups
    const size = g.task === 'stand' || g.task === 'followRobot' ? 1 : Math.max(1, g.groupSize | 0);
    for (let i = 0; i < n; i += size) {
      const k = Math.min(size, n - i), sg = { members: [] };
      const [lx, lz] = sampleRegion(this, g.spawn, 0.3 + 0.35 * (k - 1));
      for (let m = 0; m < k; m++) {
        const off = (m - (k - 1) / 2) * 0.75;
        const [x, z] = k === 1 ? [lx, lz] : this.grid.nearestFree(lx + off, lz + rand(rng, -0.2, 0.2), 0.3);
        const h = mk(i + m, x, z, m);
        h.sg = sg; h.leader = m === 0; h.off = off; sg.members.push(h);
      }
      const vmin = Math.min(...sg.members.map(h => h.v0));
      sg.members.forEach(h => { h.v0 = vmin; });
      G.subgroups.push(sg);
    }
    G.members.forEach((h, i) => {
      h.home = [h.x, h.z];
      if (g.task === 'flow' || g.task === 'goto') h.start = g.startTime + (g.interval ? (h.sg.members[0].idx / Math.max(1, size)) * g.interval : 0);
      if (g.task === 'stand') { h.state = 'hold'; h.slot = [h.x, h.z]; if (g.face != null) h.yaw = g.face * Math.PI / 180; }
      if (g.task === 'patrol') h.wpi = (g.waypoints?.length ? Math.floor(rng() * g.waypoints.length) : 0);
      if (g.task === 'goto' || g.task === 'flow') if (g.face != null) h.yaw = g.face * Math.PI / 180;
      if ((g.task === 'goto' || g.task === 'flow') && g.goal) {
        const gx = g.goal.x - h.x, gz = g.goal.z - h.z; if (g.face == null) h.yaw = Math.atan2(gx, gz);
      }
    });
    return G;
  }

  // Free seats on the furniture in a region (all of it without one), in random order.
  _freeSeats(reg) {
    const near = (x, z) => !reg || (reg.w != null || reg.d != null
      ? Math.abs(x - reg.x) <= (reg.w ?? 1) / 2 + 0.5 && Math.abs(z - reg.z) <= (reg.d ?? 1) / 2 + 0.5
      : hyp(x - reg.x, z - reg.z) <= (reg.r ?? 0) + 0.5);
    const seats = this.env.obstacles.flatMap(seatsOf).filter(st => near(st.x, st.z) && !this.seatsTaken.has(seatKey(st)) && inRects(this.env.walk, st.x, st.z));
    for (let i = seats.length - 1; i > 0; i--) { const j = Math.floor(this.rng() * (i + 1)); [seats[i], seats[j]] = [seats[j], seats[i]]; }
    return seats;
  }

  _standUp(h) { if (h.seat) { this.seatsTaken.delete(seatKey(h.seat)); delete h.seat; } }

  removeGroup(id) {
    const G = this.groups.find(g => g.spec.id === id); if (!G) return;
    G.members.forEach(h => this._standUp(h));
    this.humans = this.humans.filter(h => h.G !== G);
    this.chats = this.chats.filter(c => c.gid !== id);
    this.queues = this.queues.filter(q => q.gid !== id);
    this.groups = this.groups.filter(g => g !== G);
  }

  // Lateral sidestep when something is ahead on our course: step away from it, keeping right on a dead-centre approach.
  _evade(h, hx, hz, ox, oz, d, rr, k) {
    const ahead = hx * ox + hz * oz; if (ahead < 0.55) return;
    const lat = ox * hz - oz * hx; // >0: obstacle on our right
    const side = Math.abs(lat) < 0.15 ? -1 : (lat > 0 ? -1 : 1); // -1 = step left of obstacle... i.e. move to our left
    // right vector of the walker is (hz, -hx); move away from the obstacle side
    const sgn = Math.abs(lat) < 0.15 ? 1 : (lat > 0 ? -1 : 1);
    const f = k * ahead * Math.exp((rr - d) / 1.1);
    h.ex = (h.ex || 0) + hz * sgn * f; h.ez = (h.ez || 0) - hx * sgn * f;
  }

  _queueSlot(Q, k) { return [Q.x + Math.sin(Q.dir) * Q.spacing * k, Q.z + Math.cos(Q.dir) * Q.spacing * k]; }

  _setGoal(h, x, z) {
    [x, z] = this.grid.nearestFree(x, z, h.r + 0.05);
    h.goal = [x, z]; h.path = this.grid.path(h.x, h.z, x, z, h.r + 0.05); h.pi = 0; h.goalVer++; h.arrived = false;
  }

  _humanTask(h, dt) {
    const g = h.G.spec, rng = this.rng;
    if (this.t < h.start) { h.desired = 0; return; }
    // followers in a walking subgroup mirror their leader
    if (h.sg && !h.leader && h.sg.members[0].active && ['wander', 'goto', 'flow', 'patrol'].includes(g.task)) {
      const L = h.sg.members[0];
      if (L.goal && L.goalVer !== h.lver) {
        h.lver = L.goalVer;
        const [fx, fz] = this.grid.nearestFree(L.goal[0] + h.off * Math.cos(L.yaw), L.goal[1] - h.off * Math.sin(L.yaw), h.r + 0.05);
        this._setGoal(h, fx, fz);
      }
      h.desired = L.wait > 0 || L.desired === 0 ? 0 : h.v0;
      if (h.goal && hyp(h.goal[0] - h.x, h.goal[1] - h.z) < 0.6) h.desired = 0;
      return;
    }
    const near = () => h.goal ? hyp(h.goal[0] - h.x, h.goal[1] - h.z) : 0;
    switch (g.task) {
      case 'wander': {
        if (!h.goal) { this._setGoal(h, ...sampleRegion(this, g.area || null, 0.3)); }
        if (h.wait > 0) { h.wait -= dt; h.desired = 0; if (h.wait <= 0) this._setGoal(h, ...sampleRegion(this, g.area || null, 0.3)); return; }
        if (near() < 0.5) { const p = g.pause || [0, 4]; h.wait = rand(rng, p[0], p[1]); h.desired = 0; if (h.wait <= 0) this._setGoal(h, ...sampleRegion(this, g.area || null, 0.3)); return; }
        h.desired = h.v0; return;
      }
      case 'goto': case 'flow': {
        if (!h.goal && !h.arrivedFinal) this._setGoal(h, ...sampleRegion(this, g.goal || null, 0.3));
        if (h.arrivedFinal) { h.desired = 0; return; }
        if (near() < 0.5) {
          const then = g.task === 'flow' ? 'loop' : (g.then || 'stand');
          if (then === 'loop') {
            const [x, z] = sampleRegion(this, g.spawn, 0.3);
            for (const m of (h.sg?.members || [h])) { m.x = x + (m.off || 0); m.z = z; m.vx = m.vz = 0; m.teleported = true; }
            this._setGoal(h, ...sampleRegion(this, g.goal || null, 0.3));
          } else if (then === 'return') {
            h.back = !h.back;
            this._setGoal(h, ...(h.back ? h.home : sampleRegion(this, g.goal || null, 0.3)));
          } else if (then === 'despawn') { h.active = false; h.desired = 0; return; }
          else { h.arrivedFinal = true; h.desired = 0; return; }
        }
        h.desired = h.v0; return;
      }
      case 'patrol': {
        const wp = g.waypoints || [];
        if (!wp.length) { h.desired = 0; return; }
        if (!h.goal || near() < 0.6) { const p = wp[h.wpi % wp.length]; h.wpi++; this._setGoal(h, p[0], p[1]); }
        h.desired = h.v0; return;
      }
      case 'followRobot': {
        const R = this.robots.find(r => r.id === g.robot) || this.robots[0];
        if (!R) { h.desired = 0; return; }
        const d = hyp(R.x - h.x, R.z - h.z), fd = g.followDist ?? 1.4;
        h.replan -= dt;
        const tx = R.x - Math.sin(R.yaw) * fd, tz = R.z - Math.cos(R.yaw) * fd;
        if (h.replan <= 0 || !h.goal) { h.replan = 0.8; this._setGoal(h, tx, tz); }
        h.desired = d < fd + 0.15 ? 0 : clamp((d - fd) * 1.2, 0, h.v0 * 1.15); return;
      }
      default: h.desired = 0;
    }
  }

  _queueTick(Q, dt) {
    const head = Q.order[0];
    if (head && head.state === 'queue' && hyp(head.x - Q.x, head.z - Q.z) < 0.5) {
      Q.timer -= dt;
      if (Q.timer <= 0) {
        Q.timer = Q.service * (0.7 + this.rng() * 0.6);
        Q.order.shift(); head.state = 'leave';
        const ex = Q.exit || { x: Q.x + Math.cos(Q.dir) * 6, z: Q.z - Math.sin(Q.dir) * 6, r: 1.5 };
        this._setGoal(head, ...sampleRegion(this, ex, 0.3));
      }
    }
    Q.order.forEach((h, k) => {
      const [sx, sz] = this._queueSlot(Q, k);
      if (!h.goal || hyp(h.goal[0] - sx, h.goal[1] - sz) > 0.3) this._setGoal(h, sx, sz);
    });
  }

  _humanQueueTask(h) {
    if (h.state === 'leave') {
      if (hyp(h.goal[0] - h.x, h.goal[1] - h.z) < 0.6) { h.state = 'queue'; h.queue.order.push(h); h.goal = null; }
      h.desired = h.v0; return;
    }
    const d = h.goal ? hyp(h.goal[0] - h.x, h.goal[1] - h.z) : 0;
    h.desired = d < 0.15 ? 0 : Math.min(h.v0, 0.3 + d);
    h.faceYaw = wrap(h.queue.dir + Math.PI);
  }

  _gestures(h, dt) {
    if (!h.chat) return;
    h.gestT -= dt;
    if (h.gestT <= 0) {
      const r = this.rng();
      h.gesture = r < 0.35 ? 'agree' : r < 0.55 ? 'shake' : null;
      h.gestT = 2 + this.rng() * 4;
    }
  }

  _stepHumans(dt) {
    const H = this.humans, R = this.robots, grid = this.grid;
    for (const Q of this.queues) this._queueTick(Q, dt);
    for (const h of H) {
      if (!h.active) continue;
      h.faceYaw = null;
      if (h.seat) { h.desired = 0; h.faceYaw = h.seat.yaw; continue; }
      if (h.talk && this.talk.controlHuman(h, dt)) continue;  // in a conversation with a robot
      if (h.state === 'hold') {
        const d = hyp(h.slot[0] - h.x, h.slot[1] - h.z);
        h.desired = d > 0.12 ? Math.min(0.6, d) : 0; h.goal = h.slot; h.path = [h.slot]; h.pi = 0;
        if (h.chat) h.faceYaw = Math.atan2(h.chat.x - h.x, h.chat.z - h.z);
        this._gestures(h, dt);
      } else if (h.queue) this._humanQueueTask(h);
      else this._humanTask(h, dt);
    }
    // forces
    for (const h of H) {
      if (!h.active) continue;
      if (h.seat) { h.fx = h.fz = 0; h.ex = h.ez = 0; continue; }  // seated people stay put
      let fx = 0, fz = 0, ex = 0, ez = 0;
      if (h.desired > 0 && h.path && h.path.length) {
        while (h.pi < h.path.length - 1 && (hyp(h.path[h.pi][0] - h.x, h.path[h.pi][1] - h.z) < 0.6 ||
               grid.los(h.x, h.z, h.path[h.pi + 1][0], h.path[h.pi + 1][1], h.r))) h.pi++;
        const p = h.path[h.pi], dx = p[0] - h.x, dz = p[1] - h.z, d = hyp(dx, dz) || 1;
        ex = dx / d; ez = dz / d;
        const fin = h.goal ? hyp(h.goal[0] - h.x, h.goal[1] - h.z) : d;
        const sp = h.desired * Math.min(1, 0.35 + fin / 1.2);
        fx = (ex * sp - h.vx) / 0.5; fz = (ez * sp - h.vz) / 0.5;
      } else { fx = -h.vx / 0.3; fz = -h.vz / 0.3; }
      const hs = hyp(h.vx, h.vz), hx = hs > 0.1 ? h.vx / hs : Math.sin(h.yaw), hz = hs > 0.1 ? h.vz / hs : Math.cos(h.yaw);
      // other humans
      for (const o of H) {
        if (o === h || !o.active) continue;
        const dx = h.x - o.x, dz = h.z - o.z, d = hyp(dx, dz);
        if (d > 5 || d < 1e-6) continue;
        const nx = dx / d, nz = dz / d, rr = h.r + o.r;
        const cosPhi = -(nx * hx + nz * hz), w = 0.35 + 0.65 * (1 + cosPhi) / 2;
        const same = h.sg && h.sg === o.sg || h.chat && h.chat === o.chat;
        const A = same ? 0.8 : 2.0, B = same ? 0.2 : 0.32;
        const f = A * Math.exp((rr - d) / B) * w;
        fx += nx * f; fz += nz * f;
        if (!same && d < 2.5 && h.desired > 0) this._evade(h, hx, hz, -nx, -nz, d, rr, 0.5);
      }

      // robots: people keep a larger, awareness-dependent distance (not from the one they are talking with)
      const partner = this.talk.partnerOf(h);
      for (const r of R) {
        if (r === partner) continue;
        const dx = h.x - r.x, dz = h.z - r.z, d = hyp(dx, dz);
        if (d > 7 || d < 1e-6) continue;
        const nx = dx / d, nz = dz / d, rr = h.r + r.r;
        const cosPhi = -(nx * hx + nz * hz);
        let aw = h.awareness;
        if (h.distracted && d > 1.6) aw *= 0.2;
        const w = 0.3 + 0.7 * (1 + cosPhi) / 2;
        const f = (1.0 + 3.0 * aw) * Math.exp((rr - d) / (0.25 + 0.45 * aw)) * w;
        fx += nx * f; fz += nz * f;
        if (d < 3.5 && aw > 0.15 && h.desired > 0) this._evade(h, hx, hz, -nx, -nz, d, rr, 1.4 * aw);
      }
      fx += h.ex || 0; fz += h.ez || 0; h.ex = h.ez = 0;
      // walking-group cohesion
      if (h.sg && h.sg.members.length > 1 && h.desired > 0) {
        let cx = 0, cz = 0, c = 0; for (const m of h.sg.members) if (m.active) { cx += m.x; cz += m.z; c++; }
        cx /= c; cz /= c; const d = hyp(cx - h.x, cz - h.z), lim = 0.35 * (c - 1) + 0.2;
        if (d > lim) { fx += (cx - h.x) / d * (d - lim) * 2.0; fz += (cz - h.z) / d * (d - lim) * 2.0; }
      }
      // static obstacles
      const clr = grid.clear(h.x, h.z);
      if (clr < 1.2) { const [gx, gz] = grid.grad(h.x, h.z); const f = 3.0 * Math.exp((h.r - clr) / 0.18); fx += gx * f; fz += gz * f; }
      h.fx = fx; h.fz = fz;
    }
    for (const h of H) {
      if (!h.active) continue;
      h.px = h.x; h.pz = h.z; h.pyaw = h.yaw;
      if (h.seat) { h.vx = h.vz = 0; h.x = h.seat.x; h.z = h.seat.z; h.yaw = h.seat.yaw; continue; }
      if (h.teleported) { h.teleported = false; h.px = h.x; h.pz = h.z; }
      h.vx += h.fx * dt; h.vz += h.fz * dt;
      const vmax = Math.max(0.6, h.v0 * 1.3), s = hyp(h.vx, h.vz);
      if (s > vmax) { h.vx *= vmax / s; h.vz *= vmax / s; }
      if (h.desired === 0 && s < 0.08) { h.vx *= 0.5; h.vz *= 0.5; }
      h.x += h.vx * dt; h.z += h.vz * dt;
      const sp = hyp(h.vx, h.vz);
      let tgt = null;
      if (sp > 0.25) tgt = Math.atan2(h.vx, h.vz);
      else if (h.faceYaw != null) tgt = h.faceYaw;
      if (tgt != null) h.yaw = wrap(h.yaw + wrap(tgt - h.yaw) * Math.min(1, dt * (sp > 0.25 ? 6 : 3)));
    }
    // positional constraints: no interpenetration
    for (let i = 0; i < H.length; i++) {
      const a = H[i]; if (!a.active) continue;
      for (let j = i + 1; j < H.length; j++) {
        const b = H[j]; if (!b.active || a.seat && b.seat) continue;
        const dx = b.x - a.x, dz = b.z - a.z, d = hyp(dx, dz), rr = a.r + b.r;
        if (d < rr && d > 1e-6) {  // a seated person does not get pushed: the other moves the whole way
          const pa = b.seat ? rr - d : a.seat ? 0 : (rr - d) / 2, pb = rr - d - pa;
          a.x -= dx / d * pa; a.z -= dz / d * pa; b.x += dx / d * pb; b.z += dz / d * pb;
        }
      }
      if (a.seat) continue;
      for (const r of R) {
        const dx = a.x - r.x, dz = a.z - r.z, d = hyp(dx, dz), rr = a.r + r.r;
        if (d < rr && d > 1e-6) { a.x += dx / d * (rr - d); a.z += dz / d * (rr - d); }
      }
      const c = grid.clear(a.x, a.z);
      if (c < a.r) { const [gx, gz] = grid.grad(a.x, a.z); a.x += gx * (a.r - c); a.z += gz * (a.r - c); }
    }
    // gaze toward nearby robots, or the one they are talking with
    for (const h of H) {
      if (!h.active) continue;
      const p = this.talk.partnerOf(h);
      if (p) { h.gaze = clamp(wrap(Math.atan2(p.x - h.x, p.z - h.z) - h.yaw), -1.5, 1.5); continue; }
      let best = 0, bd = 4.5;
      if (!h.distracted && h.awareness > 0.15) for (const r of R) {
        const d = hyp(r.x - h.x, r.z - h.z); if (d > bd) continue;
        const rel = wrap(Math.atan2(r.x - h.x, r.z - h.z) - h.yaw);
        if (Math.abs(rel) < 1.9) { bd = d; best = clamp(rel, -1.1, 1.1); }
      }
      h.gaze = best;
    }
  }

  // ----- robots -----
  addRobot(spec) {
    spec = normalizeScenario({ robots: [spec] }).robots[0];
    if (this.robots.find(o => o.id === spec.id)) spec.id += '_' + this.robots.length;
    const T = typeDef(spec.type, spec);
    const st = spec.start || {};
    const [x, z] = this.grid.nearestFree(st.x ?? 0, st.z ?? 0, T.r);
    const r = {
      kind: 'robot', id: spec.id, spec, type: spec.type, x, z, px: x, pz: z, yaw: (st.yaw ?? 0) * Math.PI / 180, v: 0, w: 0,
      r: spec.radius ?? T.r, vmax: spec.maxSpeed, amax: spec.maxAccel ?? 0.8, wmax: spec.maxTurn ?? 1.6, walpha: 3.0,
      planner: spec.planner, comfort: spec.comfort, sw: spec.socialWeight,
      task: spec.task, goal: null, path: null, pi: 0, done: false, wpi: 0, home: [x, z], stuck: 0, look: null, back: false,
      m: { time: 0, path: 0, goals: 0, ttg: [], minGap: Infinity, intimate: 0, personal: 0, collisions: 0, group: 0, freeze: 0, active: 0, speedSum: 0,
        talks: 0, talk: 0, asked: 0, declined: 0 },
      contacts: new Set(), legT: 0,
    };
    r.pyaw = r.yaw;
    this.robots.push(r);
    this._robotPickGoal(r, true);
    return r;
  }
  removeRobot(id) { this.robots = this.robots.filter(r => r.id !== id); }

  // Standing people, conversation groups, queues and parked robots become temporary obstacles for the global planner.
  _blockers(r) {
    const b = [];
    for (const h of this.humans) if (h.active && !h.chat && hyp(h.vx, h.vz) < 0.25 && hyp(h.x - r.x, h.z - r.z) < 15) b.push([h.x, h.z, h.r + r.r + 0.25]);
    for (const c of this.chats) b.push([c.x, c.z, c.ro + 0.3 + r.r + 0.2]);
    for (const Q of this.queues) for (let i = 0; i + 1 < Q.order.length; i++) {
      const [ax, az] = this._queueSlot(Q, i), [bx, bz] = this._queueSlot(Q, i + 1);
      b.push([(ax + bx) / 2, (az + bz) / 2, 0.45 + r.r]);
    }
    for (const o of this.robots) if (o !== r && Math.abs(o.v) < 0.1) b.push([o.x, o.z, o.r + r.r + 0.15]);
    return b;
  }
  _robotSetGoal(r, x, z) {
    [x, z] = this.grid.nearestFree(x, z, r.r + 0.1);
    if (r.talkNav) { Object.assign(r.talkNav, { goal: [x, z], path: null, pi: 0, done: false }); r.goalT = this.t; return; }  // after the conversation
    r.goal = [x, z]; r.done = false; r.goalT = this.t; this._robotReplan(r);
  }
  _robotReplan(r) {
    if (r.planner === 'external') { r.path = r.extPath || null; r.pi = 0; r.replanT = 1e9; return; }
    r.blk = r.planner === 'naive' ? null : this._blockers(r);
    r.path = this.grid.path(r.x, r.z, r.goal[0], r.goal[1], r.r + 0.08, r.blk); r.pi = 0; r.replanT = 2.5;
  }
  _robotPickGoal(r, first) {
    const s = r.spec;
    if (r.task === 'goto' || r.task === 'guide') {
      if (first) { const g = s.goal || { x: 0, z: 0 }; this._robotSetGoal(r, g.x, g.z); return; }
      const then = s.then || 'stop';
      if (then === 'return') { r.back = !r.back; const g = r.back ? { x: r.home[0], z: r.home[1] } : s.goal; this._robotSetGoal(r, g.x, g.z); }
      else if (then === 'random') this._robotSetGoal(r, ...sampleRegion(this, null, r.r + 0.3));
      else { r.done = true; r.path = null; }
    } else if (r.task === 'patrol') {
      const wp = s.waypoints || []; if (!wp.length) { r.done = true; return; }
      const p = wp[r.wpi++ % wp.length]; this._robotSetGoal(r, p[0], p[1]);
    } else if (r.task === 'random') this._robotSetGoal(r, ...sampleRegion(this, s.area || null, r.r + 0.3));
    else if (r.task === 'idle') { r.done = true; r.path = null; }
  }

  // Robot driven by velocity commands from outside (ROS 2 /cmd_vel). Commands older than 0.5 s of sim time stop the robot.
  _external(r, dt) {
    const e = r.ext, fresh = e && this.t - e.t < 0.5;
    const v = fresh ? clamp(e.v, -0.3 * r.vmax, r.vmax) : 0, w = fresh ? clamp(e.w, -r.wmax, r.wmax) : 0;
    if (!r.done && r.goal && hyp(r.goal[0] - r.x, r.goal[1] - r.z) < 0.35) {
      r.m.goals++; r.m.ttg.push(+(this.t - r.goalT).toFixed(2)); r.done = true;
    }
    r.v += clamp(v - r.v, -r.amax * 2 * dt, r.amax * 1.5 * dt);
    r.w += clamp(w - r.w, -r.walpha * 1.5 * dt, r.walpha * 1.5 * dt);
    r.yaw = wrap(r.yaw + r.w * dt);
    const nx = r.x + Math.sin(r.yaw) * r.v * dt, nz = r.z + Math.cos(r.yaw) * r.v * dt;
    if (this.grid.clear(nx, nz) > r.r * 0.6) { r.x = nx; r.z = nz; } else r.v = 0;
    r.cmd = [v, w]; r.look = null; r.legT += r.v * dt;
  }

  // Goal from outside (RViz 2D Goal Pose, a script). Position only, in sim coordinates.
  setRobotGoal(id, x, z) {
    const r = this.robots.find(o => o.id === id); if (!r) return;
    r.spec.goal = { x, z };
    if (!['goto', 'guide'].includes(r.task)) { r.task = 'goto'; r.spec.then = 'stop'; }
    this._robotSetGoal(r, x, z);
  }

  // Simulated planar lidar at the robot centre. Returns ranges counter-clockwise from -pi (behind) in the ROS
  // convention (angle 0 = robot forward). Infinity means no return within rmax.
  scan(r, n = 360, rmax = 12, noise = 0.01) {
    const out = new Array(n), g = this.grid, base = r.yaw - Math.PI / 2;
    const bodies = [];
    for (const h of this.humans) if (h.active && hyp(h.x - r.x, h.z - r.z) < rmax + 1) bodies.push([h.x, h.z, h.r * 0.85]);
    for (const o of this.robots) if (o !== r && hyp(o.x - r.x, o.z - r.z) < rmax + 1) bodies.push([o.x, o.z, o.r]);
    for (let i = 0; i < n; i++) {
      const phi = base - Math.PI + i * 2 * Math.PI / n, dx = Math.cos(phi), dz = -Math.sin(phi);
      let t = 0, hit = Infinity;
      while (t < rmax) {
        const d = g.clear(r.x + dx * t, r.z + dz * t);
        if (d < 0.01) { hit = t; break; }
        t += Math.max(d, 0.02);
      }
      for (const [bx, bz, br] of bodies) {
        const ox = r.x - bx, oz = r.z - bz, b = ox * dx + oz * dz, c = ox * ox + oz * oz - br * br, disc = b * b - c;
        if (disc < 0) continue;
        const tt = -b - Math.sqrt(disc);
        if (tt > 0 && tt < hit) hit = tt;
      }
      out[i] = hit < rmax ? Math.max(0.05, hit + noise * (Math.random() + Math.random() + Math.random() - 1.5)) : Infinity;
    }
    return out;
  }

  _lookahead(r, L = 3) {
    if (!r.path || !r.path.length) return null;
    const g = this.grid;
    while (r.pi < r.path.length - 1 && (hyp(r.path[r.pi][0] - r.x, r.path[r.pi][1] - r.z) < 0.5 ||
           g.los(r.x, r.z, r.path[r.pi + 1][0], r.path[r.pi + 1][1], r.r, r.blk))) r.pi++;
    const p = r.path[r.pi], d = hyp(p[0] - r.x, p[1] - r.z);
    if (d <= L || r.pi === r.path.length - 1) return p;
    return [r.x + (p[0] - r.x) / d * L, r.z + (p[1] - r.z) / d * L];
  }

  _pursuit(r, t, vcap) {
    const e = wrap(Math.atan2(t[0] - r.x, t[1] - r.z) - r.yaw);
    const w = clamp(2.2 * e, -r.wmax, r.wmax);
    const v = Math.abs(e) > 1.0 ? 0 : vcap * Math.pow(Math.max(0, Math.cos(e)), 2);
    return [v, w];
  }

  _plan(r, t, vcap, dt) {
    const partner = r.talk?.human;  // walking up to someone to talk is not an intrusion on them
    const H = this.humans.filter(h => h.active && h !== partner && hyp(h.x - r.x, h.z - r.z) < 9);
    const others = this.robots.filter(o => o !== r && hyp(o.x - r.x, o.z - r.z) < 6);
    if (r.planner === 'naive') return this._pursuit(r, t, vcap);
    if (r.planner === 'stop_wait') {
      const [v, w] = this._pursuit(r, t, vcap);
      for (const h of [...H, ...others]) {
        const d = hyp(h.x - r.x, h.z - r.z) - r.r - h.r;
        const rel = Math.abs(wrap(Math.atan2(h.x - r.x, h.z - r.z) - r.yaw));
        if (d < r.comfort && rel < 1.05) return [0, 0];
      }
      return [v, w];
    }
    if (r.planner === 'social_force') {
      const cvx = Math.sin(r.yaw) * r.v, cvz = Math.cos(r.yaw) * r.v;
      const dx = t[0] - r.x, dz = t[1] - r.z, d = hyp(dx, dz) || 1;
      let fx = (dx / d * vcap - cvx) / 0.6, fz = (dz / d * vcap - cvz) / 0.6;
      for (const h of [...H, ...others]) {
        for (const k of [0, 0.8]) {
          const hx = h.x + (h.vx ?? Math.sin(h.yaw) * h.v) * k, hz = h.z + (h.vz ?? Math.cos(h.yaw) * h.v) * k;
          const ax = r.x - hx, az = r.z - hz, e = hyp(ax, az) || 1e-3;
          const f = (k ? 0.6 : 1) * 2.2 * r.sw * Math.exp((r.r + h.r + 0.2 * r.comfort - e) / (0.45 * r.comfort));
          fx += ax / e * f; fz += az / e * f;
        }
      }
      const clr = this.grid.clear(r.x, r.z);
      if (clr < 1.0) { const [gx, gz] = this.grid.grad(r.x, r.z); const f = 2 * Math.exp((r.r - clr) / 0.2); fx += gx * f; fz += gz * f; }
      const vx = cvx + fx * 0.5, vz = cvz + fz * 0.5, sp = Math.min(vcap, hyp(vx, vz));
      const e = wrap(Math.atan2(vx, vz) - r.yaw);
      return [sp * Math.max(0, Math.cos(e)) * (Math.abs(e) > 1.2 ? 0 : 1), clamp(2.4 * e, -r.wmax, r.wmax)];
    }
    // social DWA
    const T = 2.4, sdt = 0.3, steps = 8, win = 0.5;
    const vlo = Math.max(0, r.v - r.amax * win), vhi = Math.min(vcap, r.v + r.amax * win);
    const wlo = Math.max(-r.wmax, r.w - r.walpha * win), whi = Math.min(r.wmax, r.w + r.walpha * win);
    let best = null, bc = Infinity;
    const tgDist = hyp(t[0] - r.x, t[1] - r.z) || 1, clr0 = this.grid.clear(r.x, r.z) - r.r;
    const hv = H.map(h => { const s = hyp(h.vx, h.vz); return { h, s, hx: s > 0.15 ? h.vx / s : Math.sin(h.yaw), hz: s > 0.15 ? h.vz / s : Math.cos(h.yaw) }; });
    const ov = others.map(o => ({ o, vx: Math.sin(o.yaw) * o.v, vz: Math.cos(o.yaw) * o.v }));
    const vs = [], ws = [];
    for (let i = 0; i < 6; i++) vs.push(vlo + (vhi - vlo) * i / 5);
    vs.push(0);
    for (let i = 0; i < 11; i++) ws.push(wlo + (whi - wlo) * i / 10);
    for (const v of vs) for (const w of ws) {
      let x = r.x, z = r.z, th = r.yaw, ok = true, soc = 0, minClr = 9;
      for (let k = 1; k <= steps && ok; k++) {
        th += w * sdt; x += Math.sin(th) * v * sdt; z += Math.cos(th) * v * sdt;
        const tk = k * sdt, disc = 1 - 0.5 * tk / T;
        const clr = this.grid.clear(x, z) - r.r;
        if (clr < 0.03 && v > 0 && clr < clr0 - 0.005) { ok = false; break; }
        minClr = Math.min(minClr, clr);
        for (const q of hv) {
          const h = q.h, hx = h.x + h.vx * tk, hz = h.z + h.vz * tk;
          const dx = x - hx, dz = z - hz, d = hyp(dx, dz);
          if (v > 0 && d - r.r - h.r < 0.08 && tk < 1.6) { ok = false; break; }
          const f = dx * q.hx + dz * q.hz, s = dx * q.hz - dz * q.hx;
          const sf = r.comfort * (f > 0 ? 1.0 + 0.8 * q.s : 0.65), ss = r.comfort * (s > 0 ? 0.95 : 0.6);
          soc += Math.exp(-(f * f / (2 * sf * sf) + s * s / (2 * ss * ss))) * disc;
        }
        for (const q of ov) {
          const d = hyp(x - (q.o.x + q.vx * tk), z - (q.o.z + q.vz * tk));
          if (v > 0 && d - r.r - q.o.r < 0.15 && tk < 1.6) { ok = false; break; }
          soc += 0.3 * Math.exp(-((d - r.r - q.o.r) ** 2) / 0.5) * disc;
        }
        for (const c of this.chats) { const d = hyp(x - c.x, z - c.z); if (d < c.ro + r.r + 0.25) soc += 1.5 * disc; }
      }
      if (!ok) continue;
      const dEnd = hyp(t[0] - x, t[1] - z);
      const head = Math.abs(wrap(Math.atan2(t[0] - x, t[1] - z) - th)) / Math.PI;
      const cost = 1.6 * dEnd / tgDist + 0.35 * head + r.sw * 1.1 * soc / steps + 0.04 / (minClr + 0.05) + 0.25 * (1 - v / Math.max(0.05, vcap));
      if (cost < bc) { bc = cost; best = [v, w]; }
    }
    if (!best) { const e = wrap(Math.atan2(t[0] - r.x, t[1] - r.z) - r.yaw); best = [0, clamp(e, -0.6, 0.6)]; }
    return best;
  }

  // Acceleration limits + unicycle integration towards the commanded (v, w).
  _drive(r, v, w, dt, target = null) {
    r.v += clamp(v - r.v, -r.amax * 1.5 * dt, r.amax * dt);
    r.w += clamp(w - r.w, -r.walpha * dt, r.walpha * dt);
    r.yaw = wrap(r.yaw + r.w * dt);
    const nx = r.x + Math.sin(r.yaw) * r.v * dt, nz = r.z + Math.cos(r.yaw) * r.v * dt;
    if (this.grid.clear(nx, nz) > r.r * 0.6) { r.x = nx; r.z = nz; } else r.v = 0;
    r.cmd = [v, w]; r.look = target;
    r.legT += r.v * dt;
  }

  _stepRobots(dt) {
    for (const r of this.robots) {
      r.px = r.x; r.pz = r.z; r.pyaw = r.yaw;
      if (r.planner === 'external') { this._external(r, dt); continue; }
      if (r.talk) { this.talk.driveRobot(r, dt); continue; }  // approaching someone, or talking
      const s = r.spec;
      let target = null, vcap = r.vmax;
      if (r.task === 'follow' || r.task === 'guide') r.person = this.humans.find(h => h.id === s.target && h.active) || null;
      if (r.task === 'follow') {
        const h = r.person;
        if (h) {
          const fd = s.followDist ?? 1.3, d = hyp(h.x - r.x, h.z - r.z);
          r.replan = (r.replan ?? 0) - dt;
          if (r.replan <= 0) { r.replan = 0.7; const k = Math.max(0, d - fd) / (d || 1); this._robotSetGoal(r, r.x + (h.x - r.x) * k, r.z + (h.z - r.z) * k); }
          if (d < fd + 0.1) { r.path = null; vcap = 0; }
          else vcap = Math.min(r.vmax, (d - fd) * 1.0 + hyp(h.vx, h.vz));
          r.facePerson = h;
        }
      } else if (!r.done && r.goal && hyp(r.goal[0] - r.x, r.goal[1] - r.z) < 0.3) {
        r.m.goals++; r.m.ttg.push(+(this.t - r.goalT).toFixed(2));
        this._robotPickGoal(r, false);
      }
      if (r.task === 'guide' && r.person && !r.done) {
        const d = hyp(r.person.x - r.x, r.person.z - r.z);
        if (d > 4) vcap = 0; else if (d > 2.6) vcap = r.vmax * 0.35;
      }
      if (r.path && !r.done && r.task !== 'follow') { r.replanT -= dt; if (r.replanT <= 0) this._robotReplan(r); }
      if (r.path && !r.done) {
        target = this._lookahead(r);
        const dg = hyp(r.goal[0] - r.x, r.goal[1] - r.z);
        vcap = Math.min(vcap, 0.15 + dg * 0.8);
      }
      let v = 0, w = 0;
      if (target && vcap > 0) [v, w] = this._plan(r, target, vcap, dt);
      else if (r.facePerson) { const e = wrap(Math.atan2(r.facePerson.x - r.x, r.facePerson.z - r.z) - r.yaw); w = clamp(1.5 * e, -r.wmax, r.wmax); }
      r.facePerson = null;
      // replan if stuck
      if (!r.done && r.path && r.v < 0.05) { r.stuck += dt; if (r.stuck > 3) { r.stuck = 0; this._robotReplan(r); } } else r.stuck = 0;
      this._drive(r, v, w, dt, target);
    }
    // robot-robot separation
    for (let i = 0; i < this.robots.length; i++) for (let j = i + 1; j < this.robots.length; j++) {
      const a = this.robots[i], b = this.robots[j], dx = b.x - a.x, dz = b.z - a.z, d = hyp(dx, dz), rr = a.r + b.r;
      if (d < rr && d > 1e-6) { const p = (rr - d) / 2; a.x -= dx / d * p; a.z -= dz / d * p; b.x += dx / d * p; b.z += dz / d * p; }
    }
  }

  _metrics(dt) {
    for (const r of this.robots) {
      const m = r.m, busy = !r.done;
      // talking: standing still is not freezing, and the person it talks with is not intruded on
      const partner = this.talk.partnerOf(r);
      m.time += dt; m.path += hyp(r.x - r.px, r.z - r.pz); m.speedSum += Math.abs(r.v) * dt;
      if (partner) m.talk += dt;
      if (busy) { m.active += dt; if (Math.abs(r.v) < 0.05 && r.task !== 'follow' && !r.talk) m.freeze += dt; }
      let minGap = Infinity;
      for (const h of this.humans) {
        if (!h.active) continue;
        const gap = hyp(h.x - r.x, h.z - r.z) - h.r - r.r;
        // gap after positional correction is >= 0; count contact when bodies touch
        if (gap < 0.02) { if (!r.contacts.has(h.id)) { r.contacts.add(h.id); m.collisions++; } }
        else if (gap > 0.15) r.contacts.delete(h.id);
        if (h !== partner && gap < minGap) minGap = gap;
      }
      if (minGap < m.minGap) m.minGap = minGap;
      if (minGap < 0.45) m.intimate += dt;
      if (minGap < 1.2) m.personal += dt;
      for (const c of this.chats) if (hyp(r.x - c.x, r.z - c.z) < c.ro) { m.group += dt; break; }
    }
  }

  _events() {
    for (const e of this.events) {
      if (e.fired) continue;
      let go = false;
      if (e.t != null) go = this.t >= e.t;
      else if (e.when) {
        const w = e.when, R = this.robots.find(r => r.id === w.robot) || this.robots[0];
        if (w.time != null) go = this.t >= w.time;
        else if (R && w.near) go = hyp(R.x - w.near.x, R.z - w.near.z) < (w.near.r ?? 2);
        else if (R && w.humanWithin != null) go = this.humans.some(h => h.active && hyp(h.x - R.x, h.z - R.z) < w.humanWithin);
        else if (R && w.reached) go = R.m.goals >= (w.reached === true ? 1 : w.reached);
      }
      if (!go) continue;
      e.fired = true; this._apply(e);
    }
  }

  _apply(e) {
    const tgtR = e.robot && this.robots.find(r => r.id === e.robot);
    const tgtG = e.group && this.groups.find(g => g.spec.id === e.group);
    switch (e.do) {
      case 'note': this.notes.push({ t: this.t, text: e.text || '' }); break;
      case 'pause': this.wantPause = true; break;
      case 'end': if (!this.keepRunning) this.ended = true; break;
      case 'setGoal':
        if (tgtR) { tgtR.spec.goal = e.goal; tgtR.task = tgtR.task === 'idle' ? 'goto' : tgtR.task; tgtR.done = false; this._robotSetGoal(tgtR, e.goal.x, e.goal.z); }
        if (tgtG) for (const h of tgtG.members) { this._standUp(h); h.arrivedFinal = false; h.state = 'move'; delete h.slot; const [x, z] = sampleRegion(this, e.goal, 0.3); h.G.spec.goal = e.goal; h.G.spec.task = ['stand', 'sit'].includes(h.G.spec.task) ? 'goto' : h.G.spec.task; h.start = 0; this._setGoal(h, x, z); }
        break;
      case 'setSpeed':
        if (tgtR) tgtR.vmax = e.speed;
        if (tgtG) for (const h of tgtG.members) h.v0 = Array.isArray(e.speed) ? rand(this.rng, e.speed[0], e.speed[1]) : e.speed;
        break;
      case 'setTask':
        if (tgtR) { tgtR.task = e.task; Object.assign(tgtR.spec, e); tgtR.done = false; this._robotPickGoal(tgtR, true); }
        if (tgtG) { const spec = { ...tgtG.spec, ...e, id: tgtG.spec.id, count: tgtG.members.length }; delete spec.do; delete spec.t; delete spec.when; delete spec.group; delete spec.fired;
          const pos = tgtG.members.map(h => [h.x, h.z]); this.removeGroup(tgtG.spec.id); const G = this.addGroup(spec); G.members.forEach((h, i) => { if (pos[i] && spec.task !== 'chat' && spec.task !== 'queue') { h.x = pos[i][0]; h.z = pos[i][1]; h.home = pos[i]; h.start = 0; } }); }
        break;
      case 'spawn': if (e.humans) this.addGroup(e.humans); if (e.robotSpec) this.addRobot(e.robotSpec); break;
      case 'remove': if (e.group) this.removeGroup(e.group); if (e.robot) this.removeRobot(e.robot); break;
      case 'interact': {  // start a conversation: robot, human (id or "nearest") or group (its nearest free member)
        const { do: _d, t: _t, when: _w, fired: _f, ...spec } = e;
        const res = this.talk.start({ ...spec, source: 'script' });
        if (res.error) this.notes.push({ t: this.t, text: 'Conversation not started: ' + res.error });
        break;
      }
      case 'say': {  // a scripted line (spoken with text to speech): robot, human, or the group member nearest the robot
        const ref = tgtR || this.robots[0];
        const a = e.human ? this.findHuman(e.human) : tgtG ? tgtG.members.filter(h => h.active).sort((p, q) => (ref ? hyp(p.x - ref.x, p.z - ref.z) - hyp(q.x - ref.x, q.z - ref.z) : 0))[0] : tgtR;
        if (a && e.text) this.say(a, e.text, { source: 'script' });
        break;
      }
    }
  }

  // ----- speech -----
  // Something an agent says. source: 'script' (scenario dialogue, spoken with text to speech), 'gui' (typed in the
  // page) or 'ros' (from the agent's audio_text / audio topics). Lines from the page and from ROS are never synthesized.
  say(agent, text, { source = 'script' } = {}) {
    text = String(text ?? '').replace(/\s+/g, ' ').trim();
    const tts = source === 'script' && !!text;
    const u = { id: ++this._uttN, t: this.t, speaker: agent, sid: agent.id, kind: agent.kind, text, source, tts,
      iid: agent.talk?.id ?? null, end: this.t + estimateSpeech(text), audio: tts && this.audio ? 'pending' : null, done: false };
    agent.utter = u;
    this.said.push(u); if (this.said.length > 300) this.said.shift();  // the page drains it; headless runs never do
    this.transcript.push(u); if (this.transcript.length > 300) this.transcript.shift();
    this.talk.onUtterance(u);
    return u;
  }
  // A line is over when its audio has played; without audio, after its estimated length (sim time).
  uttDone(u) {
    if (!u || u.done || u.audio === 'done') return true;
    if (this.t - u.t > 120) return true;
    if (u.audio === 'pending' || u.audio === 'playing') return false;
    return this.t >= u.end;
  }
  speaking(a) { return !!a?.utter && !this.uttDone(a.utter); }
  // Ids as written or as in ROS topic names (walkers-3 or walkers_3).
  findRobot(id) { const k = rosId(id); return this.robots.find(r => r.id === id) || this.robots.find(r => rosId(r.id) === k) || null; }
  findHuman(id) { const k = rosId(id); return this.humans.find(h => h.id === id) || this.humans.find(h => rosId(h.id) === k) || null; }
  findAgent(id, kind) { return kind === 'robot' ? this.findRobot(id) : kind === 'human' ? this.findHuman(id) : this.findRobot(id) || this.findHuman(id); }

  step(dt = DT) {
    if (this.ended) return;
    this.t += dt;
    this._events();
    this.talk.step(dt);
    this._stepHumans(dt);
    this._stepRobots(dt);
    this._metrics(dt);
    if (this.record && this.t - this._trajT >= 0.1 - 1e-6 && this.traj.length < 400000) {
      this._trajT = this.t; const t = +this.t.toFixed(2);
      for (const r of this.robots) this.traj.push([t, 'robot', r.id, +r.x.toFixed(3), +r.z.toFixed(3), +r.yaw.toFixed(3), +r.v.toFixed(3)]);
      for (const h of this.humans) if (h.active) this.traj.push([t, 'human', h.id, +h.x.toFixed(3), +h.z.toFixed(3), +h.yaw.toFixed(3), +hyp(h.vx, h.vz).toFixed(3)]);
    }
    if (this.keepRunning) return;  // past the end of the trial, running on (ROS connected)
    const dur = this.sc.duration;
    if (dur && this.t >= dur) this.ended = true;
    const gotos = this.robots.filter(r => r.task === 'goto' && (r.spec.then || 'stop') === 'stop');
    if (this.sc.endWhenDone !== false && gotos.length && gotos.length === this.robots.length && gotos.every(r => r.done) && !this.talk.list.length) this.ended = true;
  }

  summary() {
    return this.robots.map(r => {
      const m = r.m;
      return {
        robot: r.id, planner: r.planner, seed: this.seed,
        success: r.task === 'goto' || r.task === 'guide' ? (m.goals > 0 ? 1 : 0) : null,
        time_to_goal_s: m.ttg.length ? m.ttg[0] : null,
        goals: m.goals, path_m: +m.path.toFixed(2),
        avg_speed: +(m.speedSum / Math.max(1e-6, m.time)).toFixed(3),
        min_gap_m: Number.isFinite(m.minGap) ? +m.minGap.toFixed(3) : null,
        intimate_s: +m.intimate.toFixed(2), personal_s: +m.personal.toFixed(2),
        collisions: m.collisions, group_intrusion_s: +m.group.toFixed(2), freeze_s: +m.freeze.toFixed(2),
        interactions: m.talks, talk_s: +m.talk.toFixed(2), asked: m.asked, declined: m.declined,
      };
    });
  }

  trajectoryCSV() {
    return 't,kind,id,x,z,yaw,speed\n' + this.traj.map(r => r.join(',')).join('\n');
  }
}

// Run a scenario without rendering (for batch trials).
export function runHeadless(scenario, seed, maxT = 120) {
  const sim = new Sim(scenario, { seed, record: false });
  const lim = scenario.duration || maxT;
  while (!sim.ended && sim.t < lim) sim.step(DT);
  return sim.summary();
}
