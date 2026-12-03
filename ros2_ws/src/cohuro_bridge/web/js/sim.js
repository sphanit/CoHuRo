// Social navigation simulation core. No rendering, no DOM: runs in a browser or in Node.
// Humans: social force model (Helbing & Molnar) with tasks, groups, queues and robot awareness.
// Robots: unicycle kinematics, A* global path + selectable local planner.
//
// Conventions used throughout this file:
//   - The world is the horizontal x/z plane of three.js, in metres. y is up. A world can have several floors
//     (env.floors): each person and robot has a floor `lv` and a height `y` (the floor's height, or in between on
//     stairs and in a moving elevator), and only meets people and robots at about its own height.
//   - Yaw is in radians inside the simulation (degrees only in scenario JSON). yaw = 0 faces +z and yaw = pi/2
//     faces +x, so a heading vector is (sin yaw, cos yaw) and the bearing of a vector (dx, dz) is atan2(dx, dz).
//   - Humans and robots are plain objects (kind: 'human' | 'robot') with position (x, z), radius r and a velocity.
//   - One call to Sim.step(dt) advances everything by dt seconds (DT = 1/30 s by default) in this order:
//     scripted events -> conversations -> humans -> robots -> metrics -> trajectory recording -> end checks.
//   - All randomness comes from seeded generators (makeRng), so a scenario + seed always replays identically.
import { buildEnv, inRects, inObstacle, seatsOf, SEAT_Y, onLevel, solids, doorOpening, doorLeaves, DOOR_SWING, floorOf, stairT, stairU, stairSteps } from './env.js';
import { Interactions, estimateSpeech, rosId } from './interact.js';
import { resolveSensors, BODY_HEIGHT } from './sensors.js';
export { parseDialogue, dialogueText, estimateSpeech, rosId, RESPONSES, PHASES, TALK_DEFAULTS } from './interact.js';

// Default simulation step (s). The page runs this many steps per frame as the speed setting asks.
export const DT = 1 / 30;
const TAU = Math.PI * 2;
// Wrap an angle into [-pi, pi).
export const wrap = a => ((a + Math.PI) % TAU + TAU) % TAU - Math.PI;
const clamp = (v, a, b) => v < a ? a : v > b ? b : v;
const hyp = Math.hypot;

// Seeded pseudo-random generator (mulberry32). Returns a function giving floats in [0, 1).
// Math.random is never used for anything that affects trajectories, so runs are reproducible from the seed.
export function makeRng(seed) {
  let a = (seed >>> 0) || 1;
  return () => { a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
}

// Built-in robot bodies: r = footprint radius (m) used for collisions and planning, vmax = default top speed (m/s).
// The 3D look of each type is built in render.js.
export const ROBOT_TYPES = {
  delivery: { label: 'Delivery rover', r: 0.38, vmax: 1.0 },
  service:  { label: 'Service robot',  r: 0.32, vmax: 1.0 },
  base:     { label: 'Mobile base',    r: 0.22, vmax: 0.8 },
  humanoid: { label: 'Humanoid',       r: 0.28, vmax: 1.1 },
};
// URDF robots register here at runtime as 'urdf:<name>' (see urdf.js).
export function registerRobotType(key, def) { ROBOT_TYPES[key] = def; }

// Pedestrian bodies. The choice uses the appearance random stream only, so it never changes trajectories or metrics.
// 'mixed' is adults (some of them older); children only come when a group asks for them.
export const HUMAN_MODELS = ['woman', 'man', 'xbot', 'child', 'elder'];
// Choose the character model for one member of group g, using the appearance random stream ra.
function pickModel(g, ra) {
  if (g.model !== 'mixed') return HUMAN_MODELS.includes(g.model) ? g.model : 'man';
  if (ra() < 0.12) return 'elder';
  return ra() < 0.5 ? 'man' : ra() < 0.8 ? 'woman' : 'xbot';
}
// Body definition of a robot type; unknown types (e.g. a URDF robot that failed to load) get a small default body.
const typeDef = (t, spec) => ROBOT_TYPES[t] || { label: t, r: spec?.radius ?? 0.3, vmax: 0.8 };

// Local planners a robot can use (key -> label shown in the Robots window). Every planner except 'external'
// follows the A* path from Grid.path(); they differ in how they turn that path into a (v, w) command:
//   dwa_social    Sim._plan, "social DWA" part: samples (v, w) pairs and scores rollouts, with a proxemics cost
//   social_force  Sim._plan: attraction to the path, repulsion from people, robots and walls
//   stop_wait     Sim._plan: pure pursuit, but stops while anyone is close in front
//   naive         Sim._pursuit: pure pursuit only; people are not even avoided by the global path
//   external      Sim._external: velocity commands from ROS 2 /cmd_vel; nothing is planned here
// To add one, see "Adding a planner" in docs/extending.md.
export const PLANNERS = {
  dwa_social:   'Social DWA (proxemics-aware)',
  social_force: 'Social force',
  stop_wait:    'Stop and wait',
  naive:        'Naive path following',
  external:     'External (ROS 2 cmd_vel)',
};
// What a group of people does (key -> label). Placement is in Sim.addGroup, behaviour in Sim._humanTask,
// _humanQueueTask and the 'hold' state of _stepHumans.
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
// What a robot does (key -> label). Goals are chosen in Sim._robotPickGoal; follow and guide are in _stepRobots.
export const ROBOT_TASKS = {
  goto: 'Go to goal', patrol: 'Patrol waypoints', random: 'Roam random goals',
  follow: 'Follow a person', guide: 'Guide a person to goal', idle: 'Stay idle',
};

// ---------- scenario normalisation ----------
// Return a deep copy of a scenario with every field the simulator reads filled in, and unknown tasks, planners
// and robot types replaced by defaults. The input is never modified, so editors can keep their own copy.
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
// The static world (walkable rectangles minus obstacles, plus an imported mesh's occupancy) is rasterised once per
// scenario. From it we keep a signed distance field: distance (m) to the nearest blocked cell, negative inside
// obstacles. Everything that asks "how far is the nearest wall" (human wall forces, robot collision checks,
// DWA rollouts, the lidar ray marcher, path clearance) samples it in O(1).
// RES is the fine grid resolution (m per cell).
const RES = 0.1;
// 1-D exact squared Euclidean distance transform (Felzenszwalb & Huttenlocher, "Distance Transforms of Sampled
// Functions"). f: input costs (0 at sites, 1e20 elsewhere), n: length, d: output. v and z are scratch arrays
// holding the lower envelope of parabolas (v = parabola vertices, z = boundaries between them).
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
  // The 2-D transform is separable: one 1-D pass down every column, then one along every row of the result.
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

// Binary min-heap used as the A* open list. Keys (cell indices) and priorities (f = g + h) are kept in two parallel
// arrays to avoid allocating an object per entry. Duplicate keys are allowed; A* skips stale ones via `closed`.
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

// Occupancy and signed distance field of the static world, and the A* global planner on top of it.
// Two resolutions: the fine 0.1 m grid (mask, sd) for distances, and a coarse 0.2 m grid (pclr) for A*,
// which has 4x fewer cells and is fast enough to replan every couple of seconds for every agent.
export class Grid {
  // level: which floor of env to rasterise (its walkable area, voids and the obstacles standing on it).
  // noStairs: flights of stairs are blocked too (the grid of robots on wheels). doorsOpen: every door counts as wide
  // open (elevator landing doors as shut), so the grid does not change as doors open and close.
  constructor(env, level = 0, noStairs = false, doorsOpen = false) {
    const F = env.floors ? floorOf(env, level) : { area: env.walk, voids: [] };
    // a flight of stairs may cross a void (the hole it goes down through): it stays walkable
    const flights = (env.stairs || []).filter(s => s.top === level || s.bottom === level).map(s => s.rect);
    this.level = level;
    // A 1.2 m margin around the world bounds keeps distance queries near the edge well defined.
    const [x0, z0, x1, z1] = env.bounds, m = 1.2;
    this.ox = x0 - m; this.oz = z0 - m;
    const nx = this.nx = Math.ceil((x1 - x0 + 2 * m) / RES) + 1;
    const nz = this.nz = Math.ceil((z1 - z0 + 2 * m) / RES) + 1;
    const mask = new Uint8Array(nx * nz); // 1 = blocked
    for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++)
      // Start from the walkable area: anything outside every env.walk rectangle is blocked.
      mask[j * nx + i] = inRects(F.area, this.ox + i * RES, this.oz + j * RES) &&
        (!inRects(F.voids, this.ox + i * RES, this.oz + j * RES) || inRects(flights, this.ox + i * RES, this.oz + j * RES)) ? 0 : 1;
    // Stamp each obstacle, testing only the cells inside its bounding square. Other floors' furniture does not block;
    // a door blocks what its opening leaves in the way (env.js doorSolids).
    for (const o of env.obstacles.flatMap(o => !doorsOpen ? solids(o) : o.type === 'door' ? [] : [o])) {
      if (!onLevel(o, level)) continue;
      const ext = o.shape === 'circle' ? o.r : hyp(o.w, o.d) / 2;
      const i0 = Math.max(0, Math.floor((o.x - ext - this.ox) / RES)), i1 = Math.min(nx - 1, Math.ceil((o.x + ext - this.ox) / RES));
      const j0 = Math.max(0, Math.floor((o.z - ext - this.oz) / RES)), j1 = Math.min(nz - 1, Math.ceil((o.z + ext - this.oz) / RES));
      for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++)
        if (inObstacle(o, this.ox + i * RES, this.oz + j * RES)) mask[j * nx + i] = 1;
    }
    if (noStairs) for (const st of env.stairs || []) {
      const [x0, z0, x1, z1] = st.rect;
      for (let j = Math.max(0, Math.floor((z0 - this.oz) / RES)); j <= Math.min(nz - 1, Math.ceil((z1 - this.oz) / RES)); j++)
        for (let i = Math.max(0, Math.floor((x0 - this.ox) / RES)); i <= Math.min(nx - 1, Math.ceil((x1 - this.ox) / RES)); i++) mask[j * nx + i] = 1;
    }
    if (env.occ && level === 0) { // occupancy rasterized from an imported world mesh
      const o = env.occ;
      for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) {
        const oi = Math.floor((this.ox + i * RES - o.ox) / o.res), oj = Math.floor((this.oz + j * RES - o.oz) / o.res);
        if (oi >= 0 && oj >= 0 && oi < o.nx && oj < o.nz && o.data[oj * o.nx + oi]) mask[j * nx + i] = 1;
      }
    }
    this.mask = mask; this.res = RES;
    // Signed distance: outside obstacles, the distance to the nearest blocked cell; inside, minus the distance to
    // the nearest free cell. The half-cell offset puts the zero crossing on the boundary between cells.
    const dOut = edt2d(mask, nx, nz, 1), dIn = edt2d(mask, nx, nz, 0);
    const sd = this.sd = new Float32Array(nx * nz);
    for (let c = 0; c < nx * nz; c++) sd[c] = mask[c] ? -(Math.sqrt(dIn[c]) * RES - RES / 2) : Math.sqrt(dOut[c]) * RES - RES / 2;
    // coarse planning grid
    // pclr[c] = clearance (m) at the centre of coarse cell c; A* reads it to forbid and penalise cells near walls.
    this.pr = 0.2; this.px = Math.ceil(nx / 2); this.pz = Math.ceil(nz / 2);
    this.pclr = new Float32Array(this.px * this.pz);
    for (let j = 0; j < this.pz; j++) for (let i = 0; i < this.px; i++)
      this.pclr[j * this.px + i] = this.clear(this.ox + i * this.pr, this.oz + j * this.pr);
  }
  // Distance (m) from point (x, z) to the nearest static obstacle, bilinearly interpolated; negative inside one.
  // Points outside the grid return -1, so they count as blocked.
  clear(x, z) { // bilinear signed clearance in metres
    let fx = (x - this.ox) / RES, fz = (z - this.oz) / RES;
    if (fx < 0 || fz < 0 || fx >= this.nx - 1 || fz >= this.nz - 1) return -1;
    const i = fx | 0, j = fz | 0, tx = fx - i, tz = fz - j, n = this.nx, s = this.sd, c = j * n + i;
    return (s[c] * (1 - tx) + s[c + 1] * tx) * (1 - tz) + (s[c + n] * (1 - tx) + s[c + n + 1] * tx) * tz;
  }
  // Unit vector pointing away from the nearest obstacle (central-difference gradient of the distance field).
  // Used to push people and robots out of walls.
  grad(x, z) {
    const h = RES;
    const gx = this.clear(x + h, z) - this.clear(x - h, z), gz = this.clear(x, z + h) - this.clear(x, z - h);
    const l = hyp(gx, gz) || 1;
    return [gx / l, gz / l];
  }
  // Line of sight for a disc of radius rad moving from a to b: true if every sample along the segment (every 0.1 m)
  // has at least rad of clearance and the segment stays outside every dynamic blocker [x, z, radius] in blk.
  los(ax, az, bx, bz, rad, blk) {
    const d = hyp(bx - ax, bz - az), n = Math.ceil(d / 0.1);
    for (let k = 1; k <= n; k++) { const t = k / n; if (this.clear(ax + (bx - ax) * t, az + (bz - az) * t) < rad) return false; }
    if (blk) for (const b of blk) if (segDist(ax, az, bx, bz, b[0], b[1]) < b[2]) return false;
    return true;
  }
  // The closest point to (x, z), within 4 m and on a 0.2 m lattice, where a disc of radius rad fits.
  // Used to snap spawn points and goals that were placed inside furniture or too close to a wall.
  nearestFree(x, z, rad) {
    if (this.clear(x, z) >= rad) return [x, z];
    let best = null, bd = 1e9;
    for (let dz = -4; dz <= 4; dz += 0.2) for (let dx = -4; dx <= 4; dx += 0.2) {
      const d = dx * dx + dz * dz;
      if (d < bd && this.clear(x + dx, z + dz) >= rad) { bd = d; best = [x + dx, z + dz]; }
    }
    return best || [x, z];
  }
  // Global path for a disc of radius rad from (ax, az) to (bx, bz): A* on the coarse grid, then string pulling.
  // blk: optional dynamic blockers [x, z, radius] (standing people, conversation circles, queues, parked robots;
  // see Sim._blockers) treated as obstacles. Returns waypoints [[x, z], ...] ending at the goal; the start point
  // itself is not included. backedOut: this is the retry from a roomier start (see the end).
  path(ax, az, bx, bz, rad, blk = null, backedOut = false) {
    [ax, az] = this.nearestFree(ax, az, rad); [bx, bz] = this.nearestFree(bx, bz, rad);
    // blockers that contain the start or goal are ignored (we must be able to leave / arrive)
    if (blk) blk = blk.filter(b => hyp(ax - b[0], az - b[1]) > b[2] && hyp(bx - b[0], bz - b[1]) > b[2]);
    if (blk && !blk.length) blk = null;
    // Fast path: a straight, clear line needs no search.
    if (this.los(ax, az, bx, bz, rad, blk)) return [[bx, bz]];
    const W = this.px, H = this.pz, pr = this.pr;
    // ci / cj: world coordinate -> coarse cell column / row. s and g: start and goal cell indices.
    // gs: cost so far (g), from: parent cell for path reconstruction, closed: already expanded.
    // rr: cells with less clearance than this are impassable (a little under the radius, to fit through doors).
    const ci = x => clamp(Math.round((x - this.ox) / pr), 0, W - 1), cj = z => clamp(Math.round((z - this.oz) / pr), 0, H - 1);
    const s = cj(az) * W + ci(ax), g = cj(bz) * W + ci(bx);
    const gs = new Float32Array(W * H).fill(Infinity), from = new Int32Array(W * H).fill(-1), closed = new Uint8Array(W * H);
    const heap = new Heap(), gi = g % W, gj = (g / W) | 0, rr = rad * 0.9;
    // Rasterise the dynamic blockers into a mask of their own, so the static grid stays untouched between calls.
    let dyn = null;
    if (blk) {
      dyn = new Uint8Array(W * H);
      for (const [cx, cz, cr] of blk) {
        const i0 = Math.max(0, Math.floor((cx - cr - this.ox) / pr)), i1 = Math.min(W - 1, Math.ceil((cx + cr - this.ox) / pr));
        const j0 = Math.max(0, Math.floor((cz - cr - this.oz) / pr)), j1 = Math.min(H - 1, Math.ceil((cz + cr - this.oz) / pr));
        for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) if (hyp(this.ox + i * pr - cx, this.oz + j * pr - cz) < cr) dyn[j * W + i] = 1;
      }
    }
    // Heuristic: octile distance to the goal (exact on an obstacle-free 8-connected grid, so it is admissible).
    const h = c => { const dx = Math.abs(c % W - gi), dz = Math.abs(((c / W) | 0) - gj); return (dx + dz + (Math.SQRT2 - 2) * Math.min(dx, dz)) * pr; };
    gs[s] = 0; heap.push(s, h(s));
    // 8-connected neighbourhood: [di, dj, step length in cells].
    const nb = [[1, 0, 1], [-1, 0, 1], [0, 1, 1], [0, -1, 1], [1, 1, Math.SQRT2], [1, -1, Math.SQRT2], [-1, 1, Math.SQRT2], [-1, -1, Math.SQRT2]];
    let found = false, iter = 0;
    // Search, capped at 200k expansions so an unreachable goal can never stall a frame.
    while (heap.size && iter++ < 200000) {
      const c = heap.pop(); if (closed[c]) continue; closed[c] = 1;
      if (c === g) { found = true; break; }
      const i = c % W, j = (c / W) | 0;
      for (const [di, dj, w] of nb) {
        const ni = i + di, nj = j + dj; if (ni < 0 || nj < 0 || ni >= W || nj >= H) continue;
        const n = nj * W + ni; if (closed[n]) continue;
        // Impassable: too close to a wall, or inside a dynamic blocker (the goal cell itself is always allowed).
        // The step cost below grows by up to 1.5x as clearance drops under 1.1 m, so paths keep to the middle of corridors.
        const clr = this.pclr[n]; if ((clr < rr || dyn && dyn[n]) && n !== g) continue;
        const cost = gs[c] + w * pr * (1 + 1.5 * Math.max(0, 1.1 - clr));
        if (cost < gs[n]) { gs[n] = cost; from[n] = c; heap.push(n, cost + h(n)); }
      }
    }
    // No path: retry without the dynamic blockers (people may be boxing us in). Failing that, the start may be
    // wedged in a tight spot (pushed into a door frame, say) where no cell around it is open: back out to the nearest
    // roomier point first and plan on from there. Failing that, head straight for the goal and let the local planner
    // do what it can; such a path is marked `failed`.
    if (!found) {
      if (blk) return this.path(ax, az, bx, bz, rad);
      if (!backedOut) {
        const [sx, sz] = this.nearestFree(ax, az, rad + 0.2);
        if (hyp(sx - ax, sz - az) > 0.05) { const rest = this.path(sx, sz, bx, bz, rad, null, true), p = [[sx, sz], ...rest]; p.failed = rest.failed; return p; }
      }
      const p = [[bx, bz]]; p.failed = true; return p;
    }
    // Walk the parent links back from the goal; the last cell is replaced by the exact goal position.
    const cells = []; for (let c = g; c !== -1; c = from[c]) cells.push([this.ox + (c % W) * pr, this.oz + ((c / W) | 0) * pr]);
    cells.reverse(); cells[cells.length - 1] = [bx, bz];
    // string pulling
    // From the current point, jump to the farthest cell still in line of sight. This removes the grid's staircase
    // and keeps only the corner points, so agents walk straight lines between them.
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

// Global path across floors: A* over (floor, coarse cell), where a cell inside a flight of stairs connects the two
// floors it joins. Each run of the path on one floor is string-pulled with that floor's grid. Returns waypoints
// [x, z, level]. grids: Map level -> Grid (all the same size), stairs: env.stairs.
function multiPath(grids, stairs, ax, az, alv, bx, bz, blv, rad) {
  const G0 = grids.get(alv), G1 = grids.get(blv);
  [ax, az] = G0.nearestFree(ax, az, rad); [bx, bz] = G1.nearestFree(bx, bz, rad);
  const levels = [...grids.keys()], li = new Map(levels.map((l, i) => [l, i]));
  const W = G0.px, H = G0.pz, pr = G0.pr, N = W * H, rr = rad * 0.9;
  const ci = x => clamp(Math.round((x - G0.ox) / pr), 0, W - 1), cj = z => clamp(Math.round((z - G0.oz) / pr), 0, H - 1);
  // which other floors each coarse cell leads to (cells inside a flight of stairs)
  const links = new Map();
  for (const st of stairs) {
    const [x0, z0, x1, z1] = st.rect;
    for (let j = cj(z0); j <= cj(z1); j++) for (let i = ci(x0); i <= ci(x1); i++) {
      const x = G0.ox + i * pr, z = G0.oz + j * pr; if (x < x0 || x > x1 || z < z0 || z > z1) continue;
      const c = j * W + i; if (!links.has(c)) links.set(c, []);
      links.get(c).push([st.top, st.bottom]);
    }
  }
  const s0 = li.get(alv) * N + cj(az) * W + ci(ax), g = li.get(blv) * N + cj(bz) * W + ci(bx);
  const gi = g % N % W, gj = ((g % N) / W) | 0;
  const gs = new Float32Array(N * levels.length).fill(Infinity), from = new Int32Array(N * levels.length).fill(-1), closed = new Uint8Array(N * levels.length);
  const h = c => { const cc = c % N, dx = Math.abs(cc % W - gi), dz = Math.abs(((cc / W) | 0) - gj); return (dx + dz + (Math.SQRT2 - 2) * Math.min(dx, dz)) * pr; };
  const heap = new Heap(); gs[s0] = 0; heap.push(s0, h(s0));
  const nb = [[1, 0, 1], [-1, 0, 1], [0, 1, 1], [0, -1, 1], [1, 1, Math.SQRT2], [1, -1, Math.SQRT2], [-1, 1, Math.SQRT2], [-1, -1, Math.SQRT2]];
  let found = false, iter = 0;
  while (heap.size && iter++ < 400000) {
    const c = heap.pop(); if (closed[c]) continue; closed[c] = 1;
    if (c === g) { found = true; break; }
    const L = (c / N) | 0, cc = c % N, i = cc % W, j = (cc / W) | 0, P = grids.get(levels[L]).pclr;
    const relax = (n, cost) => { if (!closed[n] && cost < gs[n]) { gs[n] = cost; from[n] = c; heap.push(n, cost + h(n)); } };
    for (const [di, dj, w] of nb) {
      const ni = i + di, nj = j + dj; if (ni < 0 || nj < 0 || ni >= W || nj >= H) continue;
      const n = nj * W + ni, clr = P[n]; if (clr < rr && L * N + n !== g) continue;
      relax(L * N + n, gs[c] + w * pr * (1 + 1.5 * Math.max(0, 1.1 - clr)));
    }
    for (const [a, b] of links.get(cc) || []) {   // change floor on the stairs
      const o = levels[L] === a ? b : levels[L] === b ? a : null; if (o == null) continue;
      const n = li.get(o) * N + cc; if (grids.get(o).pclr[cc] >= rr) relax(n, gs[c] + 0.01);
    }
  }
  if (!found) return [[bx, bz, blv]];
  const cells = []; for (let c = g; c !== -1; c = from[c]) cells.push([G0.ox + (c % N % W) * pr, G0.oz + (((c % N) / W) | 0) * pr, levels[(c / N) | 0]]);
  cells.reverse(); cells[cells.length - 1] = [bx, bz, blv];
  // string pulling within each floor's stretch; the points where the floor changes are kept
  const out = []; let cx = ax, cz = az, k = 0;
  while (k < cells.length - 1) {
    const lv = cells[k][2], G = grids.get(lv); let far = k;
    for (let m = cells.length - 1; m > k; m--) {
      let same = true; for (let q = k + 1; q <= m; q++) if (cells[q][2] !== lv) { same = false; break; }
      if (same && G.los(cx, cz, cells[m][0], cells[m][1], rad * 0.95)) { far = m; break; }
    }
    if (far === k) far = k + 1;
    out.push(cells[far]); [cx, cz] = cells[far]; k = far;
  }
  return out.length ? out : [[bx, bz, blv]];
}

// Distance from point p to the segment a-b.
function segDist(ax, az, bx, bz, px, pz) {
  const dx = bx - ax, dz = bz - az, l2 = dx * dx + dz * dz;
  const t = l2 ? clamp(((px - ax) * dx + (pz - az) * dz) / l2, 0, 1) : 0;
  return hyp(ax + dx * t - px, az + dz * t - pz);
}

// ---------- region helpers ----------
// Random free point for a disc of radius rad inside a region. A region is a rectangle {x, z, w, d}, a circle
// {x, z, r}, or null for anywhere in the world. The point must be clear of walls and of other agents; after
// `tries` failed draws it falls back to the free point nearest the region centre.
// A region may give `level` (the floor; 0 when it gives none). Returns [x, z, level].
function sampleRegion(sim, reg, rad = 0.3, tries = 300) {
  const rng = sim.rng, [bx0, bz0, bx1, bz1] = sim.env.bounds, lv = reg?.level ?? 0, grid = sim.grids.get(lv) || sim.grid;
  for (let t = 0; t < tries; t++) {
    let x, z;
    if (!reg) { x = bx0 + rng() * (bx1 - bx0); z = bz0 + rng() * (bz1 - bz0); }
    else if (reg.w != null || reg.d != null) { x = reg.x + (rng() - 0.5) * (reg.w ?? 1); z = reg.z + (rng() - 0.5) * (reg.d ?? 1); }
    else { const a = rng() * TAU, r = Math.sqrt(rng()) * (reg.r ?? 0); x = reg.x + Math.cos(a) * r; z = reg.z + Math.sin(a) * r; }
    // (never on a flight of stairs, where nobody should stop or start, nor in an elevator car, which would carry
    // them off to another floor)
    if (grid.clear(x, z) > rad + 0.15 && !sim._occupied(x, z, rad, lv) && !sim._onStairs(x, z, 0.3) && !sim._inCab(x, z, 0.4)) return [x, z, lv];
  }
  return reg ? [...grid.nearestFree(reg.x, reg.z, rad), lv] : [0, 0, lv];
}
// Two agents (or an agent and a circle) are on the same floor if their heights are within 1.6 m (on stairs too).
const sameFloor = (a, b) => Math.abs((a.y || 0) - (b.y || 0)) < 1.6;
// Distance from an agent to its goal; Infinity while the goal is on another floor.
const goalDist = a => !a.goal ? 0 : (a.goal[2] ?? a.lv ?? 0) !== (a.lv ?? 0) ? Infinity : hyp(a.goal[0] - a.x, a.goal[1] - a.z);
// Whether waypoint p is on the agent's floor (waypoints without a floor are).
const wpHere = (a, p) => p && (p[2] ?? a.lv) === a.lv;
const rand = (rng, a, b) => a + rng() * (b - a);
// Seats are identified by their rounded position, so two people never get the same chair.
const seatKey = st => `${st.x.toFixed(2)},${st.z.toFixed(2)}`;

// What a robot's spoken line asks of the person holding a door for it: { open: a fraction, 'full' or 'release' },
// { more: a change of the opening }, or null when it asks nothing about a door. Plain English: "Could you open the
// door fully?", "Open it to 70 percent", "A bit wider, please", "Half open is enough", "You can let go now". A request
// with a negation in it ("no need to open it", "don't close it") asks nothing.
export function doorRequest(text) {
  const s = ` ${String(text ?? '').toLowerCase().replace(/[\u2018\u2019]/g, "'").replace(/[^a-z0-9%.' ]+/g, ' ')} `;
  if (/\b(don't|dont|do not|no need|not)\b/.test(s)) return null;
  if (/\b(let (it |the door )?go|close (it|the door)|shut (it|the door)|release (it|the door))\b/.test(s)) return { open: 'release' };
  if (!/\b(open|hold|keep|wider|door)\b/.test(s)) return null;
  const pct = s.match(/(\d{1,3}(?:\.\d+)?)\s*(?:%|percent\b|per cent\b)/) || s.match(/\b(?:to|at) (\d{1,3})\b/);
  if (pct && +pct[1] > 0) return { open: Math.min(1, +pct[1] / 100) };
  if (/\b(fully|full|all the way|completely|wide|the whole way|as far as)\b/.test(s)) return { open: 'full' };
  if (/\b(half ?way|half)\b/.test(s)) return { open: 0.5 };
  if (/\b(wider|more|further)\b/.test(s)) return { more: 0.3 };
  if (/\b(less|narrower)\b/.test(s)) return { more: -0.25 };
  if (/\b(open|hold)\b/.test(s)) return { open: 'full' };
  return null;
}

// ---------- the simulator ----------
// One running scenario. The page (main.js) creates a new Sim on every restart or edit and calls step() from its
// animation loop; render.js draws humans and robots from it each frame; ros.js reads and drives robots for the
// ROS bridge. opts.seed overrides the scenario seed; opts.record = false skips trajectory recording.
export class Sim {
  constructor(scenario, opts = {}) {
    this.sc = normalizeScenario(scenario);
    this.seed = opts.seed ?? this.sc.seed;
    // rng drives everything that affects motion. rngLook only picks appearance (model, height, tint), so changing
    // the characters never changes trajectories or metrics.
    this.rng = makeRng(this.seed);
    this.rngLook = makeRng((this.seed * 2654435761) >>> 0 ^ 0x5bd1e995); // appearance only, separate stream
    this.env = buildEnv(this.sc.env);
    // One grid per floor (grid: floor 0, kept for code that knows only one floor). Doors are the env's door
    // obstacles, opened and closed by setDoor; lifts: the elevators, moved by callLift (see _stepLifts).
    this.grids = new Map(this.env.floors.map(f => [f.level, new Grid(this.env, f.level)]));
    // Robots on wheels cannot take stairs: they plan and move on grids where the flights are blocked (wgrids), and
    // reach other floors by elevator (_liftStep). Without stairs in the world both are the same grids.
    this.wgrids = this.env.stairs.length ? new Map(this.env.floors.map(f => [f.level, new Grid(this.env, f.level, true)])) : this.grids;
    this.grid = this.grids.get(0) || this.grids.values().next().value;
    this.doors = this.env.obstacles.filter(o => o.type === 'door');
    this._openGrids = new Map();   // per floor, with every door open (see _robotPath)
    this.lifts = this.env.lifts.map(l => ({ ...l, y: l.at * this.env.storey, target: l.at, open: false, phase: 'idle', wait: 0 }));
    this._liftDoors();
    // t: simulation time (s). groups: one per human group spec, with its members and walking subgroups.
    // chats: conversation circles (F-formations) of 'chat' groups. queues: 'queue' groups. notes: messages from
    // scripted events, shown by the page. wantPause / ended: requests to the page's play loop. keepRunning: set by
    // the page while ROS is connected, so the world carries on past the end of the trial.
    this.t = 0; this.humans = []; this.robots = []; this.groups = []; this.chats = []; this.queues = []; this.seatsTaken = new Set();
    this.notes = []; this.ended = false; this.wantPause = false; this.keepRunning = false;
    // traj: rows [t, kind, id, x, z, yaw, speed] sampled at 10 Hz, exported by trajectoryCSV().
    this.traj = []; this._trajT = -1; this.record = opts.record !== false;
    this.events = this.sc.events.map(e => ({ ...e, fired: false }));
    // Speech and conversations. Their random streams are separate, so trajectories stay as they were until someone talks.
    // audio: true when a voice layer plays the speech (the page); scripted lines then last until their audio has played.
    this.audio = false; this.said = []; this.transcript = []; this.talkEvents = []; this._uttN = 0; this._doorAsks = [];
    this.talk = new Interactions(this, makeRng((this.seed * 2246822519) >>> 0 ^ 0x27d4eb2f), makeRng((this.seed * 3266489917) >>> 0 ^ 0x165667b1));
    for (const r of this.sc.robots) this.addRobot(r);
    for (const g of this.sc.humans) this.addGroup(g);
  }

  // True if a disc of radius rad at (x, z) on floor lv would overlap a person or come within 0.3 m of a robot.
  _occupied(x, z, rad, lv = 0) {
    for (const h of this.humans) if ((h.lv ?? 0) === lv && hyp(h.x - x, h.z - z) < h.r + rad + 0.1) return true;
    for (const r of this.robots) if ((r.lv ?? 0) === lv && hyp(r.x - x, r.z - z) < r.r + rad + 0.3) return true;
    return false;
  }

  // ----- floors, doors and elevators -----
  // The grid of an agent's floor.
  // Top speed on a flight of stairs, or within 0.4 m of one and heading along it: one step per tread, about 1.7 steps
  // a second going up and 2 going down, less for slower walkers (v0: their speed on the flat). A 29 cm tread is
  // climbed at about 0.5 m/s. (ex, ez): the walking direction. null when not on or at a flight.
  _stairCap(a, ex, ez, v0) {
    for (const s of this.env.stairs) {
      const [x0, z0, x1, z1] = s.rect, lv = a.lv ?? 0, along = ex * s.dir[0] + ez * s.dir[1];
      if (s.dir[0] ? a.z < z0 || a.z > z1 : a.x < x0 || a.x > x1) continue;
      const u = stairU(s, a.x, a.z);
      if (u < -0.4 || u > s.len + 0.4 || (u < 0 ? lv !== s.top : u > s.len ? lv !== s.bottom : lv !== s.top && lv !== s.bottom)) continue;
      if ((u < 0 || u > s.len) && Math.abs(along) < 0.5) continue;   // crossing the landing past the end
      return stairSteps(s).run * (along > 0 ? 2.0 : 1.7) * Math.min(1, v0 / 1.3);
    }
    return null;
  }
  // Within pad of a flight of stairs.
  _onStairs(x, z, pad = 0) { for (const s of this.env.stairs) { const r = s.rect; if (x > r[0] - pad && x < r[2] + pad && z > r[1] - pad && z < r[3] + pad) return true; } return false; }
  // Within pad of an elevator car (on any floor).
  _inCab(x, z, pad = 0) { for (const L of this.env.lifts) { const c = L.cab; if (x > c[0] - pad && x < c[2] + pad && z > c[1] - pad && z < c[3] + pad) return true; } return false; }
  gridOf(a) { return (a?.kind === 'robot' && !a.climbs ? this.wgrids : this.grids).get(a?.lv ?? 0) || this.grid; }
  // Height of a floor (m).
  levelY(lv) { return (lv || 0) * this.env.storey; }
  // A path for agent a (radius rad) to (x, z) on floor lv: on one floor when start and goal share it, else across
  // floors by the stairs. blk: dynamic blockers (one floor only).
  pathFor(a, x, z, lv, rad, blk = null) {
    const al = a.lv ?? 0; lv ??= al;
    const G = this.gridOf(a), climbs = a.kind !== 'robot' || a.climbs;
    if (lv === al) {
      const p = G.path(a.x, a.z, x, z, rad, blk);
      // a single straight leg that is not actually clear may need another floor's stairs: try across floors
      if (p.length > 1 || !climbs || G.los(...G.nearestFree(a.x, a.z, rad), ...G.nearestFree(x, z, rad), rad) || !this.env.stairs.length) return p.map(q => [q[0], q[1], al]);
    }
    if (!climbs) return [[x, z, lv]];   // another floor, no stairs for wheels: _liftStep takes the elevator
    return multiPath(this.grids, this.env.stairs, a.x, a.z, al, x, z, lv, rad);
  }
  // Floor and height of an agent from where it stands: on a flight of stairs, the height along it (and the lower
  // floor from half way down); in an elevator car, the car's height; else its floor's height.
  _placeLevel(a) {
    if (a.lift) { a.y = a.lift.y; return; }
    for (const s of this.env.stairs) {
      if ((a.lv ?? 0) !== s.top && (a.lv ?? 0) !== s.bottom) continue;
      const [x0, z0, x1, z1] = s.rect; if (a.x < x0 || a.x > x1 || a.z < z0 || a.z > z1) continue;
      const t = stairT(s, a.x, a.z); a.lv = t < 0.5 ? s.top : s.bottom; a.y = s.yTop + (s.yBot - s.yTop) * t; return;
    }
    a.y = this.levelY(a.lv);
  }
  // Rebuild the grids of floors whose doors changed, and replan everyone on them.
  _regrid(levels) {
    for (const lv of new Set(levels)) {
      if (!this.grids.has(lv)) continue;
      this.grids.set(lv, new Grid(this.env, lv)); if (lv === 0) this.grid = this.grids.get(0);
      if (this.wgrids !== this.grids) this.wgrids.set(lv, new Grid(this.env, lv, true));
      for (const h of this.humans) if (h.active && (h.lv ?? 0) === lv && h.goal && !h.seat && h.state !== 'hold') this._setGoal(h, h.goal[0], h.goal[1], h.goal[2]);
      for (const r of this.robots) if ((r.lv ?? 0) === lv && r.goal && !r.done && r.planner !== 'external') this._robotReplan(r);
    }
  }
  // Set a door by id: open: true / 'open' / 'full', false / 'close', 'partial' (the door's own part opening), a
  // number from 0 (shut) to 1 (wide open), a percentage ('60%', or a number above 1), or 'toggle' (shut -> wide open, open at all -> shut). Returns the door,
  // or null.
  // A door someone holds open (holdDoor) is opened further or less by them (see _holdDoorChange). direct: set it
  // now, whoever holds it (the holder's own steps).
  setDoor(id, open = 'toggle', direct = false) {
    const d = this.findDoor(id); if (!d) return null;
    const v = open === 'toggle' ? (d.open > 0 ? 0 : 1) : doorOpening(d, open);
    const H = !direct && v > 0 ? this.humans.find(h => h.holdDoor?.d === d)?.holdDoor : null;
    if (H && (H.phase === 'hold' || H.phase === 'place')) { this._holdDoorChange(H, v); return d; }
    if (!direct) { const M = this.humans.find(h => h.holdDoor?.d === d && h.holdDoor.move)?.holdDoor; if (M) this._endDoorMove(M); }
    if (v === d.open) return d;
    d.open = v; this._regrid(d.levels || [d.level || 0]); return d;
  }
  findDoor(id) { return this.doors.find(o => o.id === id) || this.doors.find(o => rosId(o.id) === rosId(id)) || null; }
  // How far a door (or an elevator landing door) is open, as it is drawn: 0 shut to 1 wide open. While a holder moves
  // a door by hand (see _doorMoveStep) this is where their hand has got it to.
  doorOpen(id) { const d = this.doors.find(o => o.id === id); if (d) return d.drawK ?? d.open; const l = this.env.obstacles.find(o => o.id === id); return l?.open ? 1 : 0; }
  // Every door's state, for the page and ROS: { id, label, level, open (0 to 1), percent (0 to 100), state: 'closed' | 'partial' |
  // 'open', holder and robot (while someone holds it for a robot) }.
  doorStates() {
    return this.doors.map(d => {
      const H = this.humans.find(h => h.holdDoor?.d === d)?.holdDoor, waiting = this.robots.filter(r => r.doorWait === d.id).map(r => r.id);
      return { id: d.id, label: d.label || d.id, level: d.level || 0, x: d.x, z: d.z, open: d.open, percent: Math.round(d.open * 100), state: !d.open ? 'closed' : d.open < 1 ? 'partial' : 'open',
        ...(H ? { holder: H.h.id, robot: H.r.id, phase: H.phase } : {}), ...(waiting.length ? { waiting } : {}) };
    });
  }
  // Elevators. callLift(id, level): send the car (doors close first, then it travels, then they open); calling it to
  // the floor it stands at opens its doors, like pressing the call button. liftDoors(id, open): open, close or toggle
  // the doors of a car standing at a floor.
  callLift(id, level) {
    const L = this.lifts.find(l => l.id === id || rosId(l.id) === rosId(id)); if (!L || !L.levels.includes(level | 0)) return null;
    if (L.phase === 'idle' && L.at === (level | 0)) { L.target = L.at; if (!L.open) { L.open = true; this._liftDoors(); } return L; }
    L.target = level | 0; return L;
  }
  liftDoors(id, open = 'toggle') {
    const L = this.lifts.find(l => l.id === id || rosId(l.id) === rosId(id)); if (!L || L.phase !== 'idle') return null;
    const v = open === 'toggle' ? !L.open : !!open; if (v !== L.open) { L.open = v; this._liftDoors(); }
    return L;
  }
  // Make the landing doors match the cars (open where a car stands with its doors open) and regrid what changed.
  _liftDoors() {
    const changed = [];
    for (const o of this.env.obstacles) if (o.type === 'liftdoor') {
      const L = this.lifts.find(l => l.id === o.lift), v = !!L && L.open && L.phase === 'idle' && L.at === (o.level || 0);
      if (v !== o.open) { o.open = v; changed.push(o.level || 0); }
    }
    if (changed.length) this._regrid(changed);
  }
  // Inside an elevator's car (on the floor it is at).
  _inCar(a, L) { const [x0, z0, x1, z1] = L.cab; return a.active !== false && (a.lv ?? 0) === L.at && a.x > x0 && a.x < x1 && a.z > z0 && a.z < z1; }
  // Elevator cars: idle -> (doors close) closing 1.2 s -> moving at `speed` m/s carrying whoever is inside -> at the
  // floor, the riders step out on it and the doors open.
  _stepLifts(dt) {
    for (const L of this.lifts) {
      if (L.phase === 'idle' && L.target !== L.at) {
        if (L.open) { L.open = false; this._liftDoors(); }
        L.phase = 'closing'; L.wait = 1.2;
      } else if (L.phase === 'closing') {
        L.wait -= dt;
        if (L.wait <= 0) { L.phase = 'moving'; L.riders = [...this.humans, ...this.robots].filter(a => this._inCar(a, L)); for (const a of L.riders) a.lift = L; this._liftDoors(); }
      } else if (L.phase === 'moving') {
        const ty = this.levelY(L.target), d = ty - L.y, st = L.speed * dt;
        if (Math.abs(d) > st) L.y += Math.sign(d) * st;
        else {
          L.y = ty; L.at = L.target; L.phase = 'idle'; L.open = true;
          for (const a of L.riders) { delete a.lift; a.lv = L.at; a.y = ty; if (a.goal && a.kind === 'robot' && !a.done) this._robotReplan(a); else if (a.goal && a.kind === 'human' && !a.seat) this._setGoal(a, a.goal[0], a.goal[1], a.goal[2]); }
          L.riders = []; this._liftDoors();
        }
      }
    }
  }

  // ----- humans -----
  // Create the people of one group spec and place them according to the group's task:
  //   sit   -> on free seats of the furniture in the area (or on a chair of their own)
  //   chat  -> evenly around conversation circles of groupSize people, facing the centre
  //   queue -> on the queue's slots, one behind the other
  //   other -> at random points in `spawn`, in walking subgroups of groupSize people side by side
  // Returns the group record { spec, members, subgroups }.
  addGroup(g) {
    g = normalizeScenario({ humans: [g] }).humans[0];
    if (this.groups.find(o => o.id === g.id)) g.id += '_' + this.groups.length;
    const G = { spec: g, members: [], subgroups: [] };
    this.groups.push(G);
    const rng = this.rng, n = g.count, ra = this.rngLook;
    // the floor the group starts on: its spawn region's, area's or circle's `level`
    const glv = (g.spawn || g.area || g.at)?.level ?? g.level ?? 0, gGrid = this.grids.get(glv) || this.grid;
    const mk = (i, x, z, rank = i % 3) => {  // rank: place in a walking group or circle (families: the first is the adult)
      // The person record. Main fields: r = body radius, v0 = preferred walking speed, awareness = how much they
      // notice and avoid robots (0-1), distracted = on their phone, goal / path / pi = current target, A* waypoints
      // and index of the next one, state = 'move' | 'hold' (stay at slot) | 'queue' | 'leave', desired = the speed
      // the task asks for this step (0 = stand still). height and tint only change the look.
      const h = {
        kind: 'human', id: `${g.id}-${i + 1}`, gid: g.id, idx: i, x, z, vx: 0, vz: 0, yaw: rand(rng, -Math.PI, Math.PI),
        r: 0.24 + rng() * 0.04, v0: rand(rng, g.speed[0], g.speed[1]), awareness: g.awareness,
        distracted: rng() < g.distracted, model: pickModel(g, ra),
        height: 0.94 + ra() * 0.12, tint: ra(), start: g.startTime, goal: null, path: null, pi: 0, wait: 0, state: 'move',
        gesture: null, gestT: rand(rng, 1, 5), gaze: 0, phone: false, active: true, G, replan: 0, goalVer: 0,
        lv: glv, y: this.levelY(glv),
      };
      h.py = h.y;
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
        if (st.level != null) { h.lv = st.level; h.y = h.py = this.levelY(st.level); }
        h.seat = st; h.yaw = st.yaw; h.state = 'hold'; h.slot = [st.x, st.z]; h.home = [st.x, st.z]; h.walker = false; h.carry = false;
      }
      return G;
    }

    if (g.task === 'chat') {
      // F-formations: nc circles of up to `size` people. The circle radius ro grows with the number of people.
      const size = Math.max(2, g.groupSize | 0), nc = Math.ceil(n / size);
      let made = 0;
      for (let c = 0; c < nc; c++) {
        const k = Math.min(size, n - made); if (k <= 0) break;
        const ro = 0.38 + 0.11 * k;
        const [cx, cz] = sampleRegion(this, g.at || g.spawn, ro + 0.4);
        const chat = { x: cx, z: cz, ro, gid: g.id, members: [], lv: glv, y: this.levelY(glv) };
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
      // The queue head stands at `at`; the line extends in direction `dir`, everyone facing the head.
      // Q.timer counts down the service of the person at the head (see _queueTick).
      const at = g.at || g.spawn || { x: 0, z: 0 }, dir = (g.dir ?? 0) * Math.PI / 180;
      const Q = { gid: g.id, x: at.x, z: at.z, dir, spacing: g.spacing ?? 0.8, service: g.serviceTime ?? 6, timer: g.serviceTime ?? 6, order: [], exit: g.exit || null, lv: glv };
      this.queues.push(Q);
      for (let i = 0; i < n; i++) {
        const [sx, sz] = this._queueSlot(Q, i);
        const h = mk(i, sx + rand(rng, -0.05, 0.05), sz + rand(rng, -0.05, 0.05));
        h.queue = Q; h.state = 'queue'; h.yaw = wrap(dir + Math.PI); Q.order.push(h);
      }
      return G;
    }

    // moving or standing tasks, optionally in walking subgroups
    // Spawn in walking subgroups: members stand side by side, 0.75 m apart, and later follow the first (the leader).
    const size = g.task === 'stand' || g.task === 'followRobot' ? 1 : Math.max(1, g.groupSize | 0);
    for (let i = 0; i < n; i += size) {
      const k = Math.min(size, n - i), sg = { members: [] };
      const [lx, lz] = sampleRegion(this, g.spawn, 0.3 + 0.35 * (k - 1));
      for (let m = 0; m < k; m++) {
        const off = (m - (k - 1) / 2) * 0.75;
        const [x, z] = k === 1 ? [lx, lz] : gGrid.nearestFree(lx + off, lz + rand(rng, -0.2, 0.2), 0.3);
        const h = mk(i + m, x, z, m);
        h.sg = sg; h.leader = m === 0; h.off = off; sg.members.push(h);
      }
      // A walking group moves at the pace of its slowest member.
      const vmin = Math.min(...sg.members.map(h => h.v0));
      sg.members.forEach(h => { h.v0 = vmin; });
      G.subgroups.push(sg);
    }
    // Per-task initial state. For goto/flow with an `interval`, each subgroup's start time is staggered.
    G.members.forEach((h, i) => {
      h.home = [h.x, h.z, h.lv];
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
    const lv = reg?.level ?? 0, F = floorOf(this.env, lv);
    const seats = this.env.obstacles.filter(o => onLevel(o, lv)).flatMap(seatsOf).filter(st => near(st.x, st.z) && !this.seatsTaken.has(seatKey(st)) && inRects(F.area, st.x, st.z));
    for (let i = seats.length - 1; i > 0; i--) { const j = Math.floor(this.rng() * (i + 1)); [seats[i], seats[j]] = [seats[j], seats[i]]; }
    return seats;
  }

  // Free the seat a person was using.
  _standUp(h) { if (h.seat) { this.seatsTaken.delete(seatKey(h.seat)); delete h.seat; } }

  // Remove a group and everything that belongs to it (its people, circles and queue).
  removeGroup(id) {
    const G = this.groups.find(g => g.spec.id === id); if (!G) return;
    G.members.forEach(h => this._standUp(h));
    this.humans = this.humans.filter(h => h.G !== G);
    this.chats = this.chats.filter(c => c.gid !== id);
    this.queues = this.queues.filter(q => q.gid !== id);
    this.groups = this.groups.filter(g => g !== G);
  }

  // Lateral sidestep when something is ahead on our course: step away from it, keeping right on a dead-centre approach.
  // h: the walker, (hx, hz): their unit heading, (ox, oz): unit vector towards the other body, d: centre distance,
  // rr: sum of radii, k: strength. The push grows as the other gets closer and more directly ahead; it is added to
  // h.ex / h.ez, which _stepHumans adds to the walker's other forces. (`side` is unused; `sgn` is the side chosen.)
  _evade(h, hx, hz, ox, oz, d, rr, k) {
    const ahead = hx * ox + hz * oz; if (ahead < 0.55) return;
    const lat = ox * hz - oz * hx; // >0: obstacle on our right
    const side = Math.abs(lat) < 0.15 ? -1 : (lat > 0 ? -1 : 1); // -1 = step left of obstacle... i.e. move to our left
    // right vector of the walker is (hz, -hx); move away from the obstacle side
    const sgn = Math.abs(lat) < 0.15 ? 1 : (lat > 0 ? -1 : 1);
    const f = k * ahead * Math.exp((rr - d) / 1.1);
    h.ex = (h.ex || 0) + hz * sgn * f; h.ez = (h.ez || 0) - hx * sgn * f;
  }

  // Position of the k-th place in queue Q (0 = head).
  _queueSlot(Q, k) { return [Q.x + Math.sin(Q.dir) * Q.spacing * k, Q.z + Math.cos(Q.dir) * Q.spacing * k]; }

  // Give a person a new goal and plan an A* path to it. goalVer lets walking-group followers notice the change.
  // lv: the goal's floor (the person's own when not given).
  _setGoal(h, x, z, lv = h.lv) {
    lv ??= 0;
    [x, z] = (this.grids.get(lv) || this.grid).nearestFree(x, z, h.r + 0.05);
    h.goal = [x, z, lv]; h.path = this.pathFor(h, x, z, lv, h.r + 0.05); h.pi = 0; h.goalVer++; h.arrived = false;
  }

  // Per-step task logic of a moving person: picks goals and sets h.desired, the speed they want to walk at.
  // The actual motion comes from the social forces in _stepHumans.
  _humanTask(h, dt) {
    const g = h.G.spec, rng = this.rng;
    if (this.t < h.start) { h.desired = 0; return; }
    // followers in a walking subgroup mirror their leader
    // Followers aim for the leader's goal shifted sideways by their place in the row, and stop when the leader stops.
    if (h.sg && !h.leader && h.sg.members[0].active && ['wander', 'goto', 'flow', 'patrol'].includes(g.task)) {
      const L = h.sg.members[0];
      if (L.goal && L.goalVer !== h.lver) {
        h.lver = L.goalVer;
        const lg = L.goal[2] ?? L.lv, [fx, fz] = (this.grids.get(lg) || this.grid).nearestFree(L.goal[0] + h.off * Math.cos(L.yaw), L.goal[1] - h.off * Math.sin(L.yaw), h.r + 0.05);
        this._setGoal(h, fx, fz, lg);
      }
      h.desired = L.wait > 0 || L.desired === 0 ? 0 : h.v0;
      if (h.goal && goalDist(h) < 0.6) h.desired = 0;
      return;
    }
    const near = () => goalDist(h);
    switch (g.task) {
      // Walk to a random point (in `area` if given), pause there for a random time in `pause`, repeat.
      case 'wander': {
        if (!h.goal) { this._setGoal(h, ...sampleRegion(this, g.area || null, 0.3)); }
        if (h.wait > 0) { h.wait -= dt; h.desired = 0; if (h.wait <= 0) this._setGoal(h, ...sampleRegion(this, g.area || null, 0.3)); return; }
        if (near() < 0.5) { const p = g.pause || [0, 4]; h.wait = rand(rng, p[0], p[1]); h.desired = 0; if (h.wait <= 0) this._setGoal(h, ...sampleRegion(this, g.area || null, 0.3)); return; }
        h.desired = h.v0; return;
      }
      // Walk to `goal`. On arrival: flow and then:'loop' teleport the subgroup back to `spawn`; 'return' alternates
      // between home and goal; 'despawn' removes the person; 'stand' (default) stays.
      case 'goto': case 'flow': {
        if (!h.goal && !h.arrivedFinal) this._setGoal(h, ...sampleRegion(this, g.goal || null, 0.3));
        if (h.arrivedFinal) { h.desired = 0; return; }
        if (near() < 0.5) {
          const then = g.task === 'flow' ? 'loop' : (g.then || 'stand');
          if (then === 'loop') {
            const [x, z, lv] = sampleRegion(this, g.spawn, 0.3);
            for (const m of (h.sg?.members || [h])) { m.x = x + (m.off || 0); m.z = z; m.vx = m.vz = 0; m.teleported = true; m.lv = lv; m.y = m.py = this.levelY(lv); }
            this._setGoal(h, ...sampleRegion(this, g.goal || null, 0.3));
          } else if (then === 'return') {
            h.back = !h.back;
            this._setGoal(h, ...(h.back ? h.home : sampleRegion(this, g.goal || null, 0.3)));
          } else if (then === 'despawn') { h.active = false; h.desired = 0; return; }
          else { h.arrivedFinal = true; h.desired = 0; return; }
        }
        h.desired = h.v0; return;
      }
      // Walk the waypoint loop, starting at a random waypoint (set in addGroup).
      case 'patrol': {
        const wp = g.waypoints || [];
        if (!wp.length) { h.desired = 0; return; }
        if (!h.goal || near() < 0.6) { const p = wp[h.wpi % wp.length]; h.wpi++; this._setGoal(h, p[0], p[1], p[2] ?? 0); }
        h.desired = h.v0; return;
      }
      // Keep followDist behind the robot (being guided): aim behind it, slow down when close, catch up when far.
      case 'followRobot': {
        const R = this.robots.find(r => r.id === g.robot) || this.robots[0];
        if (!R) { h.desired = 0; return; }
        const d = hyp(R.x - h.x, R.z - h.z), fd = g.followDist ?? 1.4;
        h.replan -= dt;
        const tx = R.x - Math.sin(R.yaw) * fd, tz = R.z - Math.cos(R.yaw) * fd;
        if (h.replan <= 0 || !h.goal) { h.replan = 0.8; this._setGoal(h, tx, tz, R.lv); }
        h.desired = d < fd + 0.15 ? 0 : clamp((d - fd) * 1.2, 0, h.v0 * 1.15); return;
      }
      default: h.desired = 0;
    }
  }

  // Serve the queue: once the head has reached the front, count down a randomised service time, then send them to
  // the exit. Everyone else is re-targeted to the slot matching their place in line.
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

  // A person in or leaving a queue. Leaving: walk to the exit, then rejoin at the back of the line.
  // Queuing: shuffle to the slot at a speed that fades out on arrival, facing the head of the queue.
  _humanQueueTask(h) {
    if (h.state === 'leave') {
      if (goalDist(h) < 0.6) { h.state = 'queue'; h.queue.order.push(h); h.goal = null; }
      h.desired = h.v0; return;
    }
    const d = h.goal ? hyp(h.goal[0] - h.x, h.goal[1] - h.z) : 0;
    h.desired = d < 0.15 ? 0 : Math.min(h.v0, 0.3 + d);
    h.faceYaw = wrap(h.queue.dir + Math.PI);
  }

  // People in a conversation circle nod ('agree') or shake their head every few seconds; render.js animates it.
  _gestures(h, dt) {
    if (!h.chat) return;
    h.gestT -= dt;
    if (h.gestT <= 0) {
      const r = this.rng();
      h.gesture = r < 0.35 ? 'agree' : r < 0.55 ? 'shake' : null;
      h.gestT = 2 + this.rng() * 4;
    }
  }

  // Advance every person by dt, in four passes:
  //   1. tasks: decide desired speed and goal (seated people and people talking to a robot are handled separately)
  //   2. forces: social force model (Helbing & Molnar 1995). Each person feels
  //        - a driving force relaxing their velocity towards desired speed along the path (relaxation time 0.5 s)
  //        - an exponential repulsion A * exp((rr - d) / B) from each nearby person, weighted towards what is in
  //          front (anisotropy); members of the same walking group or circle repel less
  //        - a stronger repulsion from robots, which grows with the person's awareness of robots
  //        - a sidestep (_evade) for people and robots ahead, so they pass on one side instead of bouncing
  //        - cohesion towards the centre of their walking group
  //        - repulsion from walls via the distance field gradient
  //   3. integration: semi-implicit Euler with a speed limit, then turning towards the walking direction
  //   4. constraints: push overlapping bodies apart so nobody walks through anyone or anything, then gaze
  _stepHumans(dt) {
    const H = this.humans, R = this.robots;
    for (const Q of this.queues) this._queueTick(Q, dt);
    for (const h of H) {
      if (!h.active) continue;
      h.faceYaw = null;
      if (h.seat) { h.desired = 0; h.faceYaw = h.seat.yaw; continue; }
      if (h.holdDoor && this._holdDoorStep(h, dt)) continue;  // holding a door for a robot (also while talking with it)
      if (h.talk && this.talk.controlHuman(h, dt)) continue;  // in a conversation with a robot
      if (h.helpLift && this._helpLift(h, dt)) continue;      // operating an elevator for a robot
      if (h.follow && this._followStep(h, dt)) continue;      // following a robot it was asked to follow
      // 'hold': stay at (or walk back to) a fixed slot, e.g. in a circle or standing still; face the circle centre.
      if (h.state === 'hold') {
        const d = hyp(h.slot[0] - h.x, h.slot[1] - h.z);
        // back from helping a robot: a planned path there first, around walls and furniture (and over floors)
        if (h.toSlot) {
          if (h.toSlot === true) { h.toSlot = 1; this._setGoal(h, h.slot[0], h.slot[1], h.slotLv ?? h.lv); }
          if ((d > 0.6 || (h.slotLv ?? h.lv) !== h.lv) && goalDist(h) > 0.3) { h.desired = h.v0; continue; }
          h.toSlot = null; h.slotLv = null;
        }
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
      const grid = this.gridOf(h);
      if (h.track) {
        // A point to keep up with (a door holder walking with the leaf they move): its own velocity, plus a pull
        // towards it.
        const T = h.track; let vx = T.vx + (T.x - h.x) * 4, vz = T.vz + (T.z - h.z) * 4; const v = hyp(vx, vz);
        if (v > 0.9) { vx *= 0.9 / v; vz *= 0.9 / v; }
        fx = (vx - h.vx) / 0.2; fz = (vz - h.vz) / 0.2;
      } else if (h.desired > 0 && h.path && h.path.length) {
        // Advance along the path: skip waypoints we are close to, or when the next one is already in sight.
        // (Only on one floor: a waypoint on another floor is reached by walking to it, over the stairs.)
        while (h.pi < h.path.length - 1 && (hyp(h.path[h.pi][0] - h.x, h.path[h.pi][1] - h.z) < 0.6 ||
               wpHere(h, h.path[h.pi]) && wpHere(h, h.path[h.pi + 1]) && grid.los(h.x, h.z, h.path[h.pi + 1][0], h.path[h.pi + 1][1], h.r))) h.pi++;
        const p = h.path[h.pi], dx = p[0] - h.x, dz = p[1] - h.z, d = hyp(dx, dz) || 1;
        ex = dx / d; ez = dz / d;
        const fin = h.goal ? goalDist(h) : d;
        // Slow down over the last metre before the goal. (The else branch: no speed wanted, so brake to a stop.)
        let sp = h.desired * Math.min(1, 0.35 + fin / 1.2);
        // On stairs: one step per tread (see _stairCap).
        if (this.env.stairs.length) { const c = this._stairCap(h, ex, ez, h.v0); if (c != null) sp = Math.min(sp, c); }
        fx = (ex * sp - h.vx) / 0.5; fz = (ez * sp - h.vz) / 0.5;
      } else { fx = -h.vx / 0.3; fz = -h.vz / 0.3; }
      // (hx, hz): unit heading, from the velocity when walking, else from the body yaw.
      const hs = hyp(h.vx, h.vz), hx = hs > 0.1 ? h.vx / hs : Math.sin(h.yaw), hz = hs > 0.1 ? h.vz / hs : Math.cos(h.yaw);
      // other humans
      for (const o of H) {
        if (o === h || !o.active || !sameFloor(h, o)) continue;
        const dx = h.x - o.x, dz = h.z - o.z, d = hyp(dx, dz);
        if (d > 5 || d < 1e-6) continue;
        const nx = dx / d, nz = dz / d, rr = h.r + o.r;
        // Anisotropy: w is 1 for someone straight ahead and 0.35 for someone right behind.
        const cosPhi = -(nx * hx + nz * hz), w = 0.35 + 0.65 * (1 + cosPhi) / 2;
        const same = h.sg && h.sg === o.sg || h.chat && h.chat === o.chat;
        // A: strength (m/s^2), B: range (m) of the repulsion. Group members tolerate each other closer.
        const A = same ? 0.8 : 2.0, B = same ? 0.2 : 0.32;
        const f = A * Math.exp((rr - d) / B) * w;
        fx += nx * f; fz += nz * f;
        if (!same && d < 2.5 && h.desired > 0 && !h.track) this._evade(h, hx, hz, -nx, -nz, d, rr, 0.5);
      }

      // robots: people keep a larger, awareness-dependent distance (not from the one they are talking with)
      const partner = this.talk.partnerOf(h);
      for (const r of R) {
        if (r === partner || !sameFloor(h, r)) continue;
        const dx = h.x - r.x, dz = h.z - r.z, d = hyp(dx, dz);
        if (d > 7 || d < 1e-6) continue;
        const nx = dx / d, nz = dz / d, rr = h.r + r.r;
        const cosPhi = -(nx * hx + nz * hz);
        // People on their phone barely notice a robot until it is within 1.6 m. Higher awareness means both a stronger
        // and a longer-range repulsion from robots, and an earlier sidestep.
        let aw = h.awareness;
        if (h.distracted && d > 1.6) aw *= 0.2;
        const w = 0.3 + 0.7 * (1 + cosPhi) / 2;
        const f = (1.0 + 3.0 * aw) * Math.exp((rr - d) / (0.25 + 0.45 * aw)) * w;
        fx += nx * f; fz += nz * f;
        if (d < 3.5 && aw > 0.15 && h.desired > 0 && !h.track) this._evade(h, hx, hz, -nx, -nz, d, rr, 1.4 * aw);
      }
      fx += h.ex || 0; fz += h.ez || 0; h.ex = h.ez = 0;
      // walking-group cohesion
      // Pull back towards the group's centre once further away than lim, so walking groups stay together.
      if (h.sg && h.sg.members.length > 1 && h.desired > 0) {
        let cx = 0, cz = 0, c = 0; for (const m of h.sg.members) if (m.active) { cx += m.x; cz += m.z; c++; }
        cx /= c; cz /= c; const d = hyp(cx - h.x, cz - h.z), lim = 0.35 * (c - 1) + 0.2;
        if (d > lim) { fx += (cx - h.x) / d * (d - lim) * 2.0; fz += (cz - h.z) / d * (d - lim) * 2.0; }
      }
      // static obstacles
      const clr = grid.clear(h.x, h.z);
      // Walls push within 1.2 m, very steeply once closer than the body radius.
      // A door holder at their spot by the leaf stands there: only the body itself is kept out of the leaf and walls.
      if (clr < (this._holdSettled(h) ? h.r : 1.2)) { const [gx, gz] = grid.grad(h.x, h.z); const f = 3.0 * Math.exp((h.r - clr) / 0.18); fx += gx * f; fz += gz * f; }
      h.fx = fx; h.fz = fz;
    }
    for (const h of H) {
      if (!h.active) continue;
      h.px = h.x; h.pz = h.z; h.pyaw = h.yaw; h.py = h.y;
      if (h.seat) { h.vx = h.vz = 0; h.x = h.seat.x; h.z = h.seat.z; h.yaw = h.seat.yaw; continue; }
      if (h.teleported) { h.teleported = false; h.px = h.x; h.pz = h.z; h.py = h.y; }
      // Integrate: velocity, a speed limit of 1.3x the preferred speed, a damping when standing, then position.
      h.vx += h.fx * dt; h.vz += h.fz * dt;
      const vmax = Math.max(0.6, h.v0 * 1.3), s = hyp(h.vx, h.vz);
      if (s > vmax) { h.vx *= vmax / s; h.vz *= vmax / s; }
      if (h.desired === 0 && s < 0.08) { h.vx *= 0.5; h.vz *= 0.5; }
      h.x += h.vx * dt; h.z += h.vz * dt;
      const sp = hyp(h.vx, h.vz);
      let tgt = null;
      if (sp > 0.25 && !h.faceLock) tgt = Math.atan2(h.vx, h.vz);
      else if (h.faceYaw != null) tgt = h.faceYaw;
      // Turn smoothly towards the walking direction, or towards faceYaw (circle centre, queue head) when standing.
      // faceLock: towards faceYaw while walking too (a door holder faces the handle as they step back with it).
      if (tgt != null) h.yaw = wrap(h.yaw + wrap(tgt - h.yaw) * Math.min(1, dt * (sp > 0.25 || h.faceLock ? 6 : 3)));
    }
    // positional constraints: no interpenetration
    // Positional constraints: forces alone can let bodies overlap in a dense crowd, so overlapping pairs are pushed
    // apart directly. People also give way to robots completely (robots are not pushed), and walls push them out.
    for (let i = 0; i < H.length; i++) {
      const a = H[i]; if (!a.active) continue;
      for (let j = i + 1; j < H.length; j++) {
        const b = H[j]; if (!b.active || a.seat && b.seat || !sameFloor(a, b)) continue;
        const dx = b.x - a.x, dz = b.z - a.z, d = hyp(dx, dz), rr = a.r + b.r;
        if (d < rr && d > 1e-6) {  // a seated person does not get pushed: the other moves the whole way
          const pa = b.seat ? rr - d : a.seat ? 0 : (rr - d) / 2, pb = rr - d - pa;
          a.x -= dx / d * pa; a.z -= dz / d * pa; b.x += dx / d * pb; b.z += dz / d * pb;
        }
      }
      if (a.seat) continue;
      for (const r of R) {
        if (!sameFloor(a, r)) continue;
        const dx = a.x - r.x, dz = a.z - r.z, d = hyp(dx, dz), rr = a.r + r.r;
        if (d < rr && d > 1e-6) { a.x += dx / d * (rr - d); a.z += dz / d * (rr - d); }
      }
      const grid = this.gridOf(a), c = grid.clear(a.x, a.z);
      if (c < a.r) { const [gx, gz] = grid.grad(a.x, a.z); a.x += gx * (a.r - c); a.z += gz * (a.r - c); }
    }
    for (const a of H) if (a.active) this._placeLevel(a);
    // Gaze: the head turns towards the robot they are talking to, or the nearest robot within 4.5 m in their field of
    // view (not when distracted). render.js turns the head bone by h.gaze radians.
    // gaze toward nearby robots, or the one they are talking with
    for (const h of H) {
      if (!h.active) continue;
      const p = this.talk.partnerOf(h);
      if (p) { h.gaze = clamp(wrap(Math.atan2(p.x - h.x, p.z - h.z) - h.yaw), -1.5, 1.5); continue; }
      let best = 0, bd = 4.5;
      if (!h.distracted && h.awareness > 0.15) for (const r of R) {
        if (!sameFloor(h, r)) continue;
        const d = hyp(r.x - h.x, r.z - h.z); if (d > bd) continue;
        const rel = wrap(Math.atan2(r.x - h.x, r.z - h.z) - h.yaw);
        if (Math.abs(rel) < 1.9) { bd = d; best = clamp(rel, -1.1, 1.1); }
      }
      h.gaze = best;
    }
  }

  // ----- robots -----
  // Create a robot from its scenario spec. Main fields: r = radius, vmax / amax = top speed and acceleration,
  // wmax / walpha = top turn rate and angular acceleration, comfort = personal space scale (m), sw = social weight
  // of the planner, goal / path / pi = target, A* waypoints and index of the next one, m = metrics accumulators
  // (see _metrics and summary), contacts = people currently touching it (each touch counts once).
  addRobot(spec) {
    spec = normalizeScenario({ robots: [spec] }).robots[0];
    if (this.robots.find(o => o.id === spec.id)) spec.id += '_' + this.robots.length;
    const T = typeDef(spec.type, spec);
    const st = spec.start || {}, lv = this.grids.has(st.level) ? st.level : 0;
    const wheels = !(spec.stairs ?? (spec.type === 'humanoid' || !!T.legs));
    const [x, z] = (wheels ? this.wgrids : this.grids).get(lv).nearestFree(st.x ?? 0, st.z ?? 0, T.r);
    const r = {
      kind: 'robot', id: spec.id, spec, type: spec.type, x, z, px: x, pz: z, yaw: (st.yaw ?? 0) * Math.PI / 180, v: 0, w: 0,
      r: spec.radius ?? T.r, vmax: spec.maxSpeed, amax: spec.maxAccel ?? 0.8, wmax: spec.maxTurn ?? 1.6, walpha: 3.0,
      planner: spec.planner, comfort: spec.comfort, sw: spec.socialWeight,
      task: spec.task, goal: null, path: null, pi: 0, done: false, wpi: 0, home: [x, z, lv], stuck: 0, look: null, back: false,
      lv, y: this.levelY(lv), py: this.levelY(lv),
      // climbs: can take stairs (legs): the humanoid, or any robot whose spec says stairs: true
      climbs: spec.stairs ?? (spec.type === 'humanoid' || !!T.legs),
      m: { time: 0, path: 0, goals: 0, ttg: [], minGap: Infinity, intimate: 0, personal: 0, collisions: 0, group: 0, freeze: 0, active: 0, speedSum: 0,
        talks: 0, talk: 0, asked: 0, declined: 0 },
      contacts: new Set(), legT: 0,
    };
    r.pyaw = r.yaw;
    // Sensors (sensors.js): the scenario's list, else the body's (found in its URDF), else one 2D lidar. baseH: height
    // of the robot's base frame above the floor (the URDF model's lift); bodyH: how tall the robot is to other robots'
    // sensors. (r.lift is the elevator car the robot is riding in, set only while it rides.)
    r.sensors = resolveSensors(spec.sensors, T.sensors);
    r.scanFrame = T.scanFrame || null;
    r.baseH = T.lift || 0;
    r.bodyH = T.h ?? BODY_HEIGHT[spec.type] ?? 0.6;
    this.robots.push(r);
    this._robotPickGoal(r, true);
    return r;
  }
  // Remove a robot from the running simulation (the scenario spec is not changed).
  removeRobot(id) { this.robots = this.robots.filter(r => r.id !== id); }

  // Standing people, conversation groups, queues and parked robots become temporary obstacles for the global planner.
  _blockers(r) {
    const b = [];
    for (const h of this.humans) if (h.active && !h.chat && sameFloor(h, r) && hyp(h.vx, h.vz) < 0.25 && hyp(h.x - r.x, h.z - r.z) < 15) b.push([h.x, h.z, h.r + r.r + 0.25]);
    for (const c of this.chats) if (sameFloor(c, r)) b.push([c.x, c.z, c.ro + 0.3 + r.r + 0.2]);
    for (const Q of this.queues) if ((Q.lv ?? 0) === (r.lv ?? 0)) for (let i = 0; i + 1 < Q.order.length; i++) {
      const [ax, az] = this._queueSlot(Q, i), [bx, bz] = this._queueSlot(Q, i + 1);
      b.push([(ax + bx) / 2, (az + bz) / 2, 0.45 + r.r]);
    }
    for (const o of this.robots) if (o !== r && sameFloor(o, r) && Math.abs(o.v) < 0.1) b.push([o.x, o.z, o.r + r.r + 0.15]);
    return b;
  }
  // Set a robot goal (snapped to free space) and plan to it. During a conversation the goal is remembered and
  // taken up when the conversation ends.
  // lv: the goal's floor (the robot's own when not given).
  // yaw: the way the robot should face at the goal (radians, as r.yaw), when whoever set the goal said so. It is kept
  // for ROS (ros.js sends it on with the goal, for Nav2); the built-in planners stop as they arrive.
  _robotSetGoal(r, x, z, lv = r.lv, yaw = null) {
    lv = this.grids.has(lv) ? lv : r.lv ?? 0;
    [x, z] = (r.climbs ? this.grids : this.wgrids).get(lv).nearestFree(x, z, r.r + 0.1);
    if (r.talkNav) { Object.assign(r.talkNav, { goal: [x, z, lv], path: null, pi: 0, done: false }); r.goalT = this.t; return; }  // after the conversation
    r.goal = [x, z, lv]; r.goalYaw = Number.isFinite(yaw) ? yaw : null; r.done = false; r.goalT = this.t; this._robotReplan(r);
  }
  // Plan a new A* path. Planners other than naive route around standing people, groups, queues and parked robots.
  // External robots never plan here; they only show the path received from ROS (extPath), if any.
  // replanT: the path is refreshed every 2.5 s, since people move.
  _robotReplan(r) {
    if (r.planner === 'external') { r.path = r.extPath || null; r.pi = 0; r.replanT = 1e9; return; }
    r.blk = r.planner === 'naive' ? null : this._blockers(r);
    if (!r.climbs && (r.goal[2] ?? r.lv) !== r.lv) { r.path = null; r.liftSub = null; r.replanT = 2.5; return; }   // by elevator (_liftStep)
    r.path = (r.goal[2] ?? r.lv) === r.lv ? this._robotPath(r, r.goal[0], r.goal[1], r.r + 0.08, r.blk).map(q => [q[0], q[1], r.lv])
      : this.pathFor(r, r.goal[0], r.goal[1], r.goal[2], r.r + 0.08, r.blk);
    r.pi = 0; r.replanT = 2.5;
  }
  // A robot's path to (x, z) on its own floor. When shut doors (or doors too little open for it) leave no way, it
  // plans as if every door were open, and the path stops short of the first door that still blocks it: the robot
  // waits there (r.doorWait: the door's id) until the door opens enough, when everyone on the floor replans.
  _robotPath(r, x, z, rad, blk) {
    const G = this.gridOf(r), p = G.path(r.x, r.z, x, z, rad, blk), lv = r.lv ?? 0;
    r.doorWait = null;
    const doors = this.doors.filter(d => onLevel(d, lv) && d.open < 1 || d.fixed && onLevel(d, lv));
    if (!doors.length || !p.failed) return p;
    const key = lv + (G === this.grids.get(lv) ? '' : 'w');
    const O = this._openGrids.get(key) || this._openGrids.set(key, new Grid(this.env, lv, G !== this.grids.get(lv), true)).get(key);
    const q = O.path(r.x, r.z, x, z, rad), rr = rad * 0.9;
    // walk the path in 10 cm steps up to the first place a door leaves too little room (tighter than with every door
    // open), and stop over a metre before it (room for someone to come and open it); the door to wait for is the nearest
    // one there
    let [px, pz] = [r.x, r.z]; const out = [], back = [];
    for (const [qx, qz] of q) {
      const n = Math.max(1, Math.ceil(hyp(qx - px, qz - pz) / 0.1));
      for (let i = 1; i <= n; i++) {
        const sx = px + (qx - px) * i / n, sz = pz + (qz - pz) * i / n, c = G.clear(sx, sz);
        const d = c < rr && c < O.clear(sx, sz) - 0.05 && hyp(sx - r.x, sz - r.z) > rad
          && doors.reduce((a, b) => hyp(b.x - sx, b.z - sz) < hyp(a.x - sx, a.z - sz) ? b : a);
        if (d && hyp(d.x - sx, d.z - sz) < rad + d.w / 2 + 0.3) {
          const k = back.length - Math.ceil((rad + 1.2) / 0.1), stop = k > 0 ? back[k] : [r.x, r.z];   // (closer already: stay)
          r.doorWait = d.id; return [...out.filter(w => w[2] < k).map(w => [w[0], w[1]]), stop];
        }
        back.push([sx, sz]);
      }
      out.push([qx, qz, back.length]); px = qx; pz = qz;
    }
    return p;
  }
  // Choose the next goal for the robot's task. `first` is true at spawn; later calls come after a goal is reached.
  // goto / guide then: 'stop' (default) ends the task, 'return' alternates home and goal, 'random' roams.
  _robotPickGoal(r, first) {
    const s = r.spec;
    if (r.task === 'goto' || r.task === 'guide') {
      // (a goal in the scenario without a level is on level 0, like every region)
      if (first) { const g = s.goal || { x: 0, z: 0 }; this._robotSetGoal(r, g.x, g.z, g.level ?? 0); return; }
      const then = s.then || 'stop';
      if (then === 'return') { r.back = !r.back; const g = r.back ? { x: r.home[0], z: r.home[1], level: r.home[2] } : s.goal; this._robotSetGoal(r, g.x, g.z, g.level ?? r.home[2]); }
      else if (then === 'random') this._robotSetGoal(r, ...sampleRegion(this, null, r.r + 0.3));
      else { r.done = true; r.path = null; }
    } else if (r.task === 'patrol') {
      const wp = s.waypoints || []; if (!wp.length) { r.done = true; return; }
      const p = wp[r.wpi++ % wp.length]; this._robotSetGoal(r, p[0], p[1], p[2] ?? 0);
    } else if (r.task === 'random') this._robotSetGoal(r, ...sampleRegion(this, s.area || null, r.r + 0.3));
    else if (r.task === 'idle') { r.done = true; r.path = null; }
  }

  // Robot driven by velocity commands from outside (ROS 2 /cmd_vel). Commands older than 0.5 s of sim time stop the robot.
  // The command (r.ext = {v, w, t}) is written by ros.js. It is clamped to the robot's limits (reverse to 30% of
  // vmax) and goes through the same acceleration limits and wall check as built-in planners (see _drive).
  _external(r, dt) {
    const e = r.ext, fresh = e && this.t - e.t < 0.5;
    const v = fresh ? clamp(e.v, -0.3 * r.vmax, r.vmax) : 0, w = fresh ? clamp(e.w, -r.wmax, r.wmax) : 0;
    if (!r.done && r.goal && goalDist(r) < 0.35) {
      r.m.goals++; r.m.ttg.push(+(this.t - r.goalT).toFixed(2)); r.done = true;
    }
    r.v += clamp(v - r.v, -r.amax * 2 * dt, r.amax * 1.5 * dt);
    r.w += clamp(w - r.w, -r.walpha * 1.5 * dt, r.walpha * 1.5 * dt);
    r.yaw = wrap(r.yaw + r.w * dt);
    const nx = r.x + Math.sin(r.yaw) * r.v * dt, nz = r.z + Math.cos(r.yaw) * r.v * dt;
    const g = this.gridOf(r), cn = g.clear(nx, nz);
    if (cn > r.r * 0.6 || cn > g.clear(r.x, r.z) + 1e-4) { r.x = nx; r.z = nz; } else r.v = 0;
    r.cmd = [v, w]; r.look = null; r.legT += r.v * dt;
  }

  // A robot on wheels whose goal is on another floor takes an elevator that serves both: it drives to the landing in
  // front of the doors and waits there until the car stands at its floor with its doors open, drives in, and waits in
  // the car until it is sent to the goal's floor; on arrival _stepLifts puts it on the new floor and it plans on to
  // its goal. Calling the car and choosing the floor are left to someone else (a script event, /sim/control, the
  // page), so a scenario can have the robot ask for help or press the button itself; with autoLift: true in its spec
  // the robot presses them on its own. r.liftState: 'landing' (waiting outside), 'car' (waiting inside), or null.
  // Returns false when no elevator serves both floors (the robot then waits where it is).
  _liftStep(r, dt) {
    const to = r.goal[2], L = this.lifts.find(l => l.levels.includes(r.lv) && l.levels.includes(to));
    r.liftState = null;
    if (!L) { this._drive(r, 0, 0, dt); r.waitLift = null; return false; }
    r.waitLift = L.id;
    const auto = r.spec.autoLift === true;
    const [x0, z0, x1, z1] = L.cab, C = [(x0 + x1) / 2, (z0 + z1) / 2];
    const deep = r.x > x0 + r.r && r.x < x1 - r.r && r.z > z0 + r.r && r.z < z1 - r.r && (r.lv ?? 0) === L.at;
    // the landing: 1.2 m out from the doors
    const [fx, fz] = { '+x': [1, 0], '-x': [-1, 0], '+z': [0, 1], '-z': [0, -1] }[L.face];
    const P = [L.doorAt[0] + fx * (1.0 + r.r), L.doorAt[1] + fz * (1.0 + r.r)];
    let sub = null;
    if (r.lift) sub = null;                                                    // riding
    else if (deep) { if (L.phase === 'idle' && L.target !== to) { if (auto) this.callLift(L.id, to); else r.liftState = 'car'; } }   // in the car: go
    else if (L.at === r.lv && L.phase === 'idle' && L.open) sub = C;          // doors open here: drive in
    else {                                                                     // wait outside (calling it with autoLift)
      if (auto && L.phase === 'idle' && L.target === L.at) this.callLift(L.id, r.lv);
      sub = P; if (hyp(P[0] - r.x, P[1] - r.z) < 0.5) r.liftState = 'landing';
    }
    if (r.spec.autoLift === 'ask') this._askLift(r, L, to, dt);
    let v = 0, w = 0, target = null;
    if (sub) {
      r.replanT -= dt;
      if (!r.liftSub || hyp(r.liftSub[0] - sub[0], r.liftSub[1] - sub[1]) > 0.1 || r.replanT <= 0 || !r.path) {
        r.liftSub = sub; r.blk = this._blockers(r); r.path = this._robotPath(r, sub[0], sub[1], r.r + 0.08, r.blk).map(q => [q[0], q[1], r.lv]); r.pi = 0; r.replanT = 2.5;
      }
      const d = hyp(sub[0] - r.x, sub[1] - r.z);
      if (d > 0.25) { target = this._lookahead(r); [v, w] = this._plan(r, target, Math.min(r.vmax, 0.15 + d * 0.8), dt); }
    }
    this._drive(r, v, w, dt, target);
    return true;
  }

  // autoLift: 'ask'. A robot that cannot press the buttons asks the people around it: waiting at the landing it asks
  // someone to call the car, waiting in the car to send it to its floor. The nearest free person within range answers
  // and does it (_helpLift). With nobody to help, it asks again every `every` seconds, and as soon as someone comes
  // within range. spec.liftHelp: { range: 6 m, every: 15 s, ask, send, reply, thanks } (the lines it says).
  _askLift(r, L, to, dt) {
    const o = { range: 6, every: 15, ...r.spec.liftHelp };
    if (r.liftHelper && r.liftHelper.helpLift?.r !== r) r.liftHelper = null;
    r.liftAskT = (r.liftAskT ?? 0) - dt;
    // nothing to ask: not waiting, someone is already helping, the car is on its way, or the robot is speaking
    if (!r.liftState || r.liftHelper || this.speaking(r) || (r.liftState === 'landing' && L.target === r.lv && L.phase !== 'idle')) return;
    const h = this._liftHelperFor(r, o.range);
    // ask when it is time, or when someone has just come within range (a few seconds after the last time)
    if (r.liftAskT > 0 && !(h && r.liftAskT < o.every - 4)) return;
    const floor = this.env.floors.find(f => f.level === to)?.label || `level ${to}`;
    this.say(r, r.liftState === 'car' ? o.send ?? `Could you press the button for the ${floor.toLowerCase()} for me, please?` : o.ask ?? 'Excuse me, could you call the elevator for me? I cannot press the button.');
    r.liftAskT = o.every;
    if (!h) return;
    h.helpLift = { r, L, to, lv: r.lv ?? 0, phase: 'reply', t: 0, wait: 1.2, saved: h.goal ? [...h.goal] : null,
      reply: o.reply ?? 'Sure, I will get it for you.', thanks: o.thanks ?? 'Thank you!' };
    r.liftHelper = h;
  }
  // The nearest person within range on the robot's floor who is free to help: walking about (not seated, standing in
  // a circle or queue, talking, on their phone, a child, in a walking group, on the stairs or in an elevator).
  _liftHelperFor(r, range) {
    let best = null, bd = range;
    const room = this.helpRoom(r), lv = r.lv ?? 0;
    for (const h of this.humans) {
      if (!this._canHelp(h) || (h.lv ?? 0) !== lv || room && this.roomAt(h.x, h.z, lv) !== room) continue;
      const d = hyp(h.x - r.x, h.z - r.z) - h.r - r.r;
      if (d < bd) { bd = d; best = h; }
    }
    return best;
  }
  // ----- rooms -----
  // The rooms of floor lv: its walkable area cut at every door, as if all were shut, labelled by connected area
  // (lab: a label per cell of the 0.1 m grid, 0 where blocked; area: each label's area in m²). Made once per floor.
  _rooms(lv) {
    this._roomMaps ??= new Map();
    let R = this._roomMaps.get(lv); if (R) return R;
    const env = { ...this.env, obstacles: this.env.obstacles.map(o => o.type === 'door' ? { ...o, open: 0 } : o) };
    const g = new Grid(env, lv), { nx, nz, mask } = g, lab = new Int32Array(nx * nz), area = [0], q = new Int32Array(nx * nz);
    for (let c0 = 0; c0 < nx * nz; c0++) {
      if (mask[c0] || lab[c0]) continue;
      const L = area.length; let n = 0, head = 0; lab[c0] = L; q[n++] = c0;
      while (head < n) {
        const c = q[head++], i = c % nx;
        for (const e of [i > 0 ? c - 1 : -1, i < nx - 1 ? c + 1 : -1, c - nx, c + nx])
          if (e >= 0 && e < nx * nz && !mask[e] && !lab[e]) { lab[e] = L; q[n++] = e; }
      }
      area.push(n * RES * RES);
    }
    R = { g, lab, area }; this._roomMaps.set(lv, R);
    return R;
  }
  // The room at a point on floor lv: the label of its cell, or of the nearest walkable cell within 1 m (someone
  // seated at a desk). 0 when there is none.
  roomAt(x, z, lv = 0) {
    const { g, lab } = this._rooms(lv), i0 = Math.round((x - g.ox) / RES), j0 = Math.round((z - g.oz) / RES);
    for (let k = 0; k <= 10; k++) {
      let best = 0, bd = Infinity;
      for (let j = j0 - k; j <= j0 + k; j++) for (let i = i0 - k; i <= i0 + k; i++) {
        if (Math.max(Math.abs(i - i0), Math.abs(j - j0)) !== k || i < 0 || j < 0 || i >= g.nx || j >= g.nz) continue;
        const L = lab[j * g.nx + i], d = (i - i0) ** 2 + (j - j0) ** 2; if (L && d < bd) { bd = d; best = L; }
      }
      if (best) return best;
    }
    return 0;
  }
  // The room whose people a robot's request for help is for: the room it is in, or, when it stands at a door (within
  // 1 m of it, or within 2.5 m and facing it), the smaller of the two spaces that door joins: the room off the
  // corridor, whichever side of the door the robot is on. 0 when it cannot tell (then anyone may answer).
  helpRoom(r) {
    const lv = r.lv ?? 0, fx = Math.sin(r.yaw), fz = Math.cos(r.yaw);
    let door = null, bd = Infinity;
    for (const d of this.doors) {
      if ((d.level || 0) !== lv) continue;
      const dx = d.x - r.x, dz = d.z - r.z, dist = hyp(dx, dz);
      if (dist < bd && (dist < 1 || dist < 2.5 && (dx * fx + dz * fz) / dist > 0.5)) { bd = dist; door = d; }
    }
    const own = this.roomAt(r.x, r.z, lv);
    if (!door) return own;
    const { area } = this._rooms(lv), [ax, az] = this._doorWorld(door, 0, 0.6), [bx, bz] = this._doorWorld(door, 0, -0.6);
    const a = this.roomAt(ax, az, lv), b = this.roomAt(bx, bz, lv);
    if (!a || !b || a === b) return own;
    return area[a] <= area[b] ? a : b;
  }
  // True while robot r is still at room `room` of its floor: inside it, or within 2.5 m of one of its doors (either side).
  atRoom(r, room) {
    const lv = r.lv ?? 0;
    if (this.roomAt(r.x, r.z, lv) === room) return true;
    for (const d of this.doors) {
      if ((d.level || 0) !== lv || hyp(d.x - r.x, d.z - r.z) > 2.5) continue;
      for (const s of [0.6, -0.6]) { const [x, z] = this._doorWorld(d, 0, s); if (this.roomAt(x, z, lv) === room) return true; }
    }
    return false;
  }

  // Free to help a robot: walking about (not seated, standing in a circle or queue, talking, on their phone, a child,
  // in a walking group, on the stairs, in an elevator, or already helping).
  _canHelp(h) {
    return h.active && !h.seat && !h.talk && !h.helpLift && !h.holdDoor && !h.follow && !h.lift && h.state === 'move' && !h.queue && !h.chat && !h.phone
      && h.model !== 'child' && this.t >= h.start && (h.sg?.members.length || 1) <= 1 && !this._onStairs(h.x, h.z, 0.2);
  }
  // Where someone stands to press an elevator's buttons: on the landing, beside the doors, on the side with more room.
  _liftButton(L, lv) {
    const [fx, fz] = { '+x': [1, 0], '-x': [-1, 0], '+z': [0, 1], '-z': [0, -1] }[L.face], g = this.grids.get(lv) || this.grid;
    const out = 0.45, side = L.door / 2 + 0.35;
    const spots = [1, -1].map(k => [L.doorAt[0] + fx * out - fz * side * k, L.doorAt[1] + fz * out + fx * side * k]);
    const best = spots.sort((a, b) => g.clear(b[0], b[1]) - g.clear(a[0], a[1]))[0];
    return g.nearestFree(best[0], best[1], 0.3);
  }
  // A person helping a robot at an elevator (see _askLift): answer, walk to the buttons, call the car to the robot's
  // floor, and once the robot is in the car send it to the robot's goal floor. Then back to what they were doing.
  // Gives up after 60 s, or when the robot no longer needs the elevator.
  _helpLift(h, dt) {
    const H = h.helpLift, r = H.r, L = H.L;
    H.t += dt; H.wait -= dt;
    const asked = !H.manual && (r.liftHelper !== h || !r.waitLift);   // (asked by the robot: it no longer needs it)
    if (!this.robots.includes(r) || asked || H.t > (H.phase === 'follow' ? 600 : H.timeout ?? 60) || (h.lv ?? 0) !== H.lv) { this._endHelp(h); return false; }
    h.faceYaw = Math.atan2(r.x - h.x, r.z - h.z);
    if (H.phase === 'follow') {            // (humanTask lift with follow) walk behind the robot until it is near the elevator
      const d = hyp(r.x - h.x, r.z - h.z);
      if (hyp(r.x - L.doorAt[0], r.z - L.doorAt[1]) < 3) { H.phase = 'reply'; H.t = 0; return true; }
      H.replan = (H.replan ?? 0) - dt;
      if (H.replan <= 0 || !h.goal) { H.replan = 0.8; this._setGoal(h, r.x - Math.sin(r.yaw) * 1.4, r.z - Math.cos(r.yaw) * 1.4, H.lv); }
      h.desired = d < 1.55 ? 0 : clamp((d - 1.4) * 1.2, 0, h.v0 * 1.15);
      if (d > 2) h.faceYaw = null;
      return true;
    }
    if (H.phase === 'reply') {             // stop, turn to the robot and answer
      h.desired = 0;
      if (H.wait <= 0) { if (H.reply) this.say(h, H.reply); H.phase = 'go'; H.btn = this._liftButton(L, H.lv); this._setGoal(h, H.btn[0], H.btn[1], H.lv); }
      return true;
    }
    if (H.phase === 'go') {                // to the buttons
      const d = hyp(H.btn[0] - h.x, H.btn[1] - h.z);
      h.desired = d < 0.2 ? 0 : Math.min(h.v0, 0.3 + d);
      if (d > 2) h.faceYaw = null;
      if (d < 0.45) { H.phase = 'press'; H.wait = 0.8; }
      return true;
    }
    h.desired = 0;
    if (H.wait > 0) return true;
    if (H.phase === 'press' && H.manual) { // asked from ROS (humanTask): call the car here, send it on once the robot is in
      if (!H.called) { this.callLift(L.id, H.lv); H.called = true; return true; }
      const here = L.phase === 'idle' && L.at === H.lv && L.open, [x0, z0, x1, z1] = L.cab;
      const inside = r.x > x0 + r.r && r.x < x1 - r.r && r.z > z0 + r.r && r.z < z1 - r.r && (r.lv ?? 0) === L.at && Math.abs(r.v || 0) < 0.1;
      if (here && (H.to == null || inside)) { if (H.to != null) this.callLift(L.id, H.to); H.phase = 'leave'; H.wait = 1.5; }
      return true;
    }
    if (H.phase === 'press') {             // call the car (opens its doors if it is already here), then wait for the robot
      if (r.liftState === 'car' && L.phase === 'idle') { this.callLift(L.id, H.to); this.say(r, H.thanks); H.phase = 'leave'; H.wait = 1.5; }
      else if (!H.called && L.phase === 'idle' && !(L.at === r.lv && L.open)) { this.callLift(L.id, r.lv); H.called = true; }
      return true;
    }
    this._endHelp(h);                      // leave: done
    return false;
  }
  _endHelp(h) {
    const H = h.helpLift; h.helpLift = null;
    if (H.r.liftHelper === h) H.r.liftHelper = null;
    if (H.back?.state === 'hold' && H.back.slot) { h.state = 'hold'; h.slot = H.back.slot; h.toSlot = true; }
    if (H.saved) this._setGoal(h, H.saved[0], H.saved[1], H.saved[2]); else { h.goal = null; h.path = null; }
  }

  // ----- a person doing something for a robot, on request (/humans/task) -----
  // humanTask({ human, task, robot, ... }): one person (an id) does something for a robot, as if the robot had asked
  // them and they said yes. robot: the robot it is for (default: the robot nearest the person on their floor).
  //   follow  walks behind the robot, `dist` (1.4 m) back, across floors too, until `stop` or `timeout` (600 s; 0: no
  //           limit), or until the robot is removed
  //   lift    walks to the buttons of the elevator nearest the robot (or `lift`), calls the car to the floor, and once
  //           the robot is in the car, sends it to `to` (default: the floor of the robot's goal when that is another
  //           floor; none: they leave once the car is there with its doors open). Gives up after `timeout` (90 s).
  //           With `follow`, they first walk behind the robot until it is within 3 m of that elevator.
  //   stop    stops following, helping with an elevator, or holding a door (lets go of it)
  // Following ends when the person is given another of these, or holds a door. Returns { human } or { error }.
  humanTask(spec = {}) {
    const hid = spec.human ?? spec.person ?? '', h = hid === '' ? null : this.findHuman(String(hid));
    if (!h) return { error: hid === '' ? 'no person given' : `no person "${hid}"` };
    const task = String(spec.task || '').toLowerCase();
    if (task === 'stop') {
      if (!h.follow && !h.helpLift && !h.holdDoor) return { error: `${h.id} is not doing anything for a robot` };
      if (h.follow) this._endFollow(h);
      if (h.helpLift) this._endHelp(h);
      if (h.holdDoor) this.holdDoor({ door: h.holdDoor.d.id, open: 'release' });
      return { human: h };
    }
    if (task !== 'follow' && task !== 'lift') return { error: `unknown task "${spec.task ?? ''}" (follow, lift or stop)` };
    if (!h.active || this.t < h.start) return { error: `${h.id} is not in the scene` };
    if (h.talk || h.lift || h.helpLift || h.holdDoor || h.queue) return { error: `${h.id} is busy` };
    const lv = h.lv ?? 0, dist = (a, x, z) => hyp(a.x - x, a.z - z);
    const r = spec.robot ? this.findRobot(String(spec.robot)) : this.robots.filter(q => (q.lv ?? 0) === lv).sort((a, b) => dist(a, h.x, h.z) - dist(b, h.x, h.z))[0];
    if (!r) return { error: spec.robot ? `no robot "${spec.robot}"` : `no robot on ${h.id}'s floor` };
    let L = null, to = null;
    if (task === 'lift') {
      if ((r.lv ?? 0) !== lv) return { error: `${r.id} is on another floor than ${h.id}` };
      const want = spec.lift == null || spec.lift === '' ? null : String(spec.lift);
      L = this.lifts.filter(q => q.levels.includes(lv) && (!want || q.id === want || rosId(q.id) === rosId(want)))
        .sort((a, b) => dist(r, a.doorAt[0], a.doorAt[1]) - dist(r, b.doorAt[0], b.doorAt[1]))[0];
      if (!L) return { error: want ? `no elevator "${want}" stops at ${h.id}'s floor` : `no elevator stops at ${h.id}'s floor` };
      const t0 = spec.to ?? spec.level;
      to = t0 == null || t0 === '' ? (r.goal && (r.goal[2] ?? lv) !== lv ? r.goal[2] : null) : +t0;
      if (to != null && !L.levels.includes(to)) return { error: `${L.id} does not stop at level ${to}` };
    }
    if (h.follow) this._endFollow(h);
    this._standUp(h);   // someone seated gets up (and goes back to where they sat once done, standing)
    const back = { state: h.state, slot: h.slot, lv }, saved = h.goal ? [...h.goal] : null;
    if (task === 'follow') h.follow = { r, dist: +spec.dist > 0 ? +spec.dist : 1.4, t: 0, timeout: spec.timeout ?? 600, replan: 0, back, saved };
    else h.helpLift = { r, L, to, lv, phase: spec.follow ? 'follow' : 'reply', t: 0, wait: 0.6, saved, back, manual: true, timeout: spec.timeout ?? 90, reply: spec.say ?? '', thanks: '' };
    if (h.state === 'hold') h.state = 'move';
    return { human: h };
  }
  // Following a robot (humanTask follow): aim followDist behind it, slow down when close, catch up when far.
  _followStep(h, dt) {
    const F = h.follow, R = F.r;
    F.t += dt;
    if (!this.robots.includes(R) || (F.timeout > 0 && F.t > F.timeout)) { this._endFollow(h); return false; }
    if (h.lift) { h.desired = 0; return true; }   // riding an elevator
    const d = hyp(R.x - h.x, R.z - h.z), fd = F.dist, other = (R.lv ?? 0) !== (h.lv ?? 0);
    F.replan -= dt;
    if (F.replan <= 0 || !h.goal) { F.replan = 0.8; this._setGoal(h, R.x - Math.sin(R.yaw) * fd, R.z - Math.cos(R.yaw) * fd, R.lv ?? 0); }
    h.desired = other ? h.v0 : d < fd + 0.15 ? 0 : clamp((d - fd) * 1.2, 0, h.v0 * 1.15);
    return true;
  }
  _endFollow(h) {
    const F = h.follow; h.follow = null;
    if (F.back.state === 'hold' && F.back.slot) { h.state = 'hold'; h.slot = F.back.slot; h.slotLv = F.back.lv; h.toSlot = true; }
    if (F.saved) this._setGoal(h, F.saved[0], F.saved[1], F.saved[2]); else { h.goal = null; h.path = null; }
  }

  // ----- holding a door for a robot -----
  // A person opens a door and holds it for a robot: walks to the door on their side of it, opens it to `open`
  // ('full', 'partial' or a number from 0 to 1), stands beside the leaf they hold (on the side it swings to, out of
  // the way) facing the robot, and once the robot is through, or after `timeout` seconds, lets go: closes the door
  // (release 'close', the default; once nobody is in its way) or leaves it as it is ('leave'). Then back to what they
  // were doing. spec: { door, open, robot (default: the robot nearest the door on its floor), human (an id) or group
  // (its member nearest the door) (default: the nearest person free to help, within `range`, 15 m), release, timeout
  // (90 s), say (the holder's line once holding, default "After you."; "" for none), thanks (the robot's once
  // through, default "Thank you!"), follow (first come to the robot and walk behind it until it is within 3 m of the
  // door; someone on the far side of a shut door goes straight to it) }. For a door someone already holds it changes
  // how far it is held open, or lets go with open: 'release'. Returns { holder } or { error }.
  holdDoor(spec = {}) {
    const d = this.findDoor(spec.door); if (!d) return { error: `no door "${spec.door}"` };
    const held = this.humans.find(h => h.holdDoor?.d === d)?.holdDoor;
    if (spec.open === 'release' || spec.open === 'close' || spec.open === false) {
      if (!held) return { error: `nobody holds ${d.id}` };
      held.want = null; if (held.move) this._endDoorMove(held, true);
      if (held.phase === 'hold' || held.phase === 'place') { held.phase = 'release'; held.wait = 0.5; } else this._endHold(held.h);
      return { holder: held.h };
    }
    const k = doorOpening(d, spec.open ?? 'full'); if (!k) return { error: 'a door held open needs an opening above 0' };
    if (held) { if (held.phase === 'hold' || held.phase === 'place') this._holdDoorChange(held, k); else held.k = k; return { holder: held.h }; }
    const lv = d.level || 0, dist = a => hyp(a.x - d.x, a.z - d.z);
    const robots = this.robots.filter(r => (r.lv ?? 0) === lv).sort((a, b) => dist(a) - dist(b));
    const r = spec.robot ? this.findRobot(spec.robot) : robots[0] || this.robots[0]; if (!r) return { error: spec.robot ? `no robot "${spec.robot}"` : 'no robot' };
    let h = null;
    if (spec.human) {
      h = this.findHuman(spec.human); if (!h) return { error: `no person "${spec.human}"` };
      if (!h.active || h.talk && !spec.talking || h.lift || h.helpLift || h.holdDoor) return { error: `${h.id} is busy` };
      if (h.follow && (h.lv ?? 0) === lv) this._endFollow(h);   // a follower asked to hold a door stops following
    } else {
      const G = spec.group && this.groups.find(g => g.spec.id === spec.group); if (spec.group && !G) return { error: `no group "${spec.group}"` };
      const ok = G ? x => x.active && !x.seat && !x.talk && !x.lift && !x.helpLift && !x.holdDoor : x => this._canHelp(x) && dist(x) < (spec.range ?? 15);
      h = (G ? G.members : this.humans).filter(x => ok(x) && (x.lv ?? 0) === lv).sort((a, b) => dist(a) - dist(b))[0];
      if (!h) return { error: `nobody free near ${d.id}` };
    }
    if ((h.lv ?? 0) !== lv) return { error: `${h.id} is on another floor` };
    if (!doorLeaves(d).some(L => !L.fixed)) return { error: `${d.id} has no leaf that opens` };
    this._standUp(h);   // a person named here gets up if seated (and goes back to where they sat once done, standing)
    const H = h.holdDoor = { h, d, r, k, lv, phase: spec.follow ? 'follow' : 'go', t: 0, wait: 0, release: spec.release === 'leave' ? 'leave' : 'close',
      timeout: spec.timeout ?? 90, say: spec.say ?? 'After you.', thanks: spec.thanks ?? 'Thank you!',
      saved: { goal: h.goal ? [...h.goal] : null, state: h.state, slot: h.slot } };
    if (h.state === 'hold') h.state = 'move';
    if (H.phase === 'go') this._holdDoorGo(H);
    return { holder: h };
  }
  // A door holder sets off for the door: the leaf to hold (the working one nearest them), the side the robot is on,
  // and where to stand to open it: at the handle on their side, outside the leaf's sweep on the side it swings to.
  _holdDoorGo(H) {
    const { d, h, r } = H, [hx, hz] = this._doorLocal(d, h.x, h.z);
    H.leaf = doorLeaves(d).filter(L => !L.fixed).sort((a, b) => Math.abs(a.side * d.w / 2 - hx) - Math.abs(b.side * d.w / 2 - hx))[0];
    H.rside = Math.sign(this._doorLocal(d, r.x, r.z)[1]) || 1;
    const zs = d.swing === 'front' ? 1 : -1, hs = Math.sign(hz) || -zs, L = H.leaf;
    H.hand = L.side * zs > 0 ? 1 : -1;   // the hand they hold it with (see _doorSwingSpot)
    H.at = this._doorWorld(d, L.side * d.w / 2 - L.side * L.w * 0.75, hs === zs ? hs * (L.w + h.r + 0.15) : hs * (0.45 + h.r));
    H.phase = 'go'; H.t = 0;
    this._setGoal(h, H.at[0], H.at[1], H.lv);
  }
  // A world point in a door's frame [x across the doorway, z out of its front], and back.
  _doorLocal(d, x, z) { const a = (d.rot || 0) * Math.PI / 180, c = Math.cos(a), s = Math.sin(a), dx = x - d.x, dz = z - d.z; return [dx * c - dz * s, dx * s + dz * c]; }
  _doorWorld(d, lx, lz) { const a = (d.rot || 0) * Math.PI / 180, c = Math.cos(a), s = Math.sin(a); return [d.x + lx * c + lz * s, d.z - lx * s + lz * c]; }
  // Where the holder stands with the door open at k: beside their leaf near its handle, on the side away from the
  // way through; where that is too tight (against a wall), just past the leaf's edge, as far out of the way as fits.
  // When they cannot get round to that side on this floor (the gap is too narrow for them), they hold it from their
  // own side, by the hinge (or where they opened it), until the door is opened further.
  _doorHoldSpot(H) {
    const g = this.grids.get(H.lv) || this.grid, h = H.h;
    if (!H.own) { const c = this._doorSwingSpot(H); if (!g.path(h.x, h.z, c[0], c[1], h.r + 0.05).failed) return c; H.own = true; H.face = null; }
    const hs = Math.sign(this._doorLocal(H.d, H.at[0], H.at[1])[1]) || 1, hx = H.leaf.side * H.d.w / 2;
    for (const lx of [hx + H.leaf.side * (h.r + 0.1), hx - H.leaf.side * (h.r + 0.05)]) {
      const b = this._doorWorld(H.d, lx, hs * (h.r + 0.2)); if (g.clear(b[0], b[1]) >= h.r + 0.02) return b;
    }
    return H.at;
  }
  // The holder's stance on the side the leaf swings to, by the handle (props.js door: 13 cm from the free edge, 5 cm off
  // the leaf), so that render.js can put a hand on it. They hold it with H.hand (1 right, -1 left), the hand that is
  // on the leaf's side as they stand beside it: the right one for a leaf hinged on the right (as seen from the side it
  // swings to), the left one for a door the other way round. Where there is room beside the leaf, they stand side-on
  // to it, 30 cm behind the handle and 15 cm to its side, facing between the edge and the robot (H.face, a world yaw).
  // Otherwise (a wide-open leaf near a wall) they stand just past the leaf's edge, as far out of the way as fits,
  // facing the robot.
  _doorSwingSpot(H) {
    const { d, leaf: L, k, h, r } = H, zs = d.swing === 'front' ? 1 : -1, phi = k * DOOR_SWING, g = this.grids.get(H.lv) || this.grid;
    const hx = L.side * d.w / 2, ux = -L.side * Math.cos(phi), uz = zs * Math.sin(phi), tip = [hx + ux * L.w, uz * L.w];
    // the outward normal: away from the jamb the leaf shuts against (the way through is on that side)
    let nx = uz, nz = -ux; if (nx * -L.side > 0) { nx = -nx; nz = -nz; }
    const unit = (x, z) => { const l = hyp(x, z) || 1; return [x / l, z / l]; };
    const e = L.w - 0.13, bar = [hx + ux * e + nx * 0.05, uz * e + nz * 0.05], [rx, rz] = this._doorLocal(d, r.x, r.z), rd = unit(rx - bar[0], rz - bar[1]);
    // room at a point (door frame): to walls and to the leaf, drawn or not (a wide-open leaf blocks nothing on the grid)
    const room = (px, pz) => {
      const w = this._doorWorld(d, px, pz), t = clamp((px - hx) * ux + (pz) * uz, 0, L.w);
      return Math.min(g.clear(w[0], w[1]), hyp(px - hx - ux * t, pz - uz * t) - 0.04);
    };
    const stance = (f, sd) => { const R = [-f[1], f[0]]; return [bar[0] - f[0] * 0.3 - sd * R[0] * 0.15, bar[1] - f[1] * 0.3 - sd * R[1] * 0.15]; };
    const face = f => { const w0 = this._doorWorld(d, 0, 0), w1 = this._doorWorld(d, f[0], f[1]); H.face = Math.atan2(w1[0] - w0[0], w1[1] - w0[1]); };
    // beside the leaf, side-on, the leaf on the side of the hand that holds it
    const f = unit(ux + rd[0], uz + rd[1]), c = stance(f, H.hand);
    if (room(c[0], c[1]) >= h.r - 0.02) { face(f); return this._doorWorld(d, c[0], c[1]); }
    H.face = null;
    const at = (a, b) => this._doorWorld(d, tip[0] + ux * a + nx * b, tip[1] + uz * a + nz * b);
    for (const c of [at(h.r - 0.02, h.r * 0.5), at(h.r + 0.04, h.r * 0.5), at(h.r + 0.04, h.r * 0.25), at(h.r + 0.2, h.r * 0.8), at(h.r + 0.2, h.r * 0.4)]) if (g.clear(c[0], c[1]) >= h.r + 0.02) return c;
    const c2 = at(h.r + 0.2, 0); return g.nearestFree(c2[0], c2[1], h.r + 0.05);
  }
  // The holder of a door asked to hold it open to k instead. When they have the handle in hand (at their spot, or
  // already moving the door), they move the door to k themselves (see _doorMoveStep). Otherwise the door is set to k
  // and they go to where they will stand at k. In that case, when the leaf would swing through them on its way there,
  // they first walk to that spot, out of its way, and move the door once they are clear of its sweep (or after 8 s).
  _holdDoorChange(H, k) {
    const { d, h } = H, k0 = H.move ? H.move.kv : d.open; if (k === k0 && H.want == null && !H.move) return;
    if (H.move) this._endDoorMove(H);
    H.k = k; H.own = false; H.want = null;
    if (k !== k0 && this._startDoorMove(H, k0, k)) return;
    if (this._inSweep(H, k0, k, h.x, h.z)) { H.want = k; H.wantT = 0; this._holdGoTo(H, this._doorHoldSpot(H)); }
    else { this.setDoor(d.id, k, true); H.spot = null; }
  }
  // The held leaf at opening k, in the door's frame: its hinge (hx, 0), its direction u from the hinge, and n, the
  // normal on the side the holder stands (the way it swings as it opens). A point's leaf coordinates (a, b) are its
  // distance along u from the hinge and its distance along n from the leaf's line.
  _leafAt(H, k) {
    const { d, leaf: L } = H, zs = d.swing === 'front' ? 1 : -1, phi = k * DOOR_SWING;
    const ux = -L.side * Math.cos(phi), uz = zs * Math.sin(phi); let nx = uz, nz = -ux; if (nx * -L.side > 0) { nx = -nx; nz = -nz; }
    return { hx: L.side * d.w / 2, ux, uz, nx, nz };
  }
  _toLeaf(H, k, x, z) { const F = this._leafAt(H, k), [lx, lz] = this._doorLocal(H.d, x, z); return [(lx - F.hx) * F.ux + lz * F.uz, (lx - F.hx) * F.nx + lz * F.nz]; }
  _fromLeaf(H, k, a, b) { const F = this._leafAt(H, k); return this._doorWorld(H.d, F.hx + F.ux * a + F.nx * b, F.uz * a + F.nz * b); }
  // A holder with the handle in hand moves the door from k0 to k1 by hand. They keep hold of it and walk with it: back
  // as they pull it open, forward as they push it shut, facing the handle. Their place on the leaf (in its own frame)
  // goes from where they stand now to their stance at k1, past the free edge first when that stance is beyond it,
  // so that the leaf never comes into them. The door's opening follows them (see _doorMoveStep). On the grid it
  // changes when the move ends (opening) or when it starts (closing), so that the robot never plans through a leaf
  // that is not yet out of its way. Returns false when they do not have the handle in hand.
  _startDoorMove(H, k0, k1) {
    const { d, leaf: L, h } = H, [a0, b0] = this._toLeaf(H, k0, h.x, h.z);
    const near = hyp(a0 - (L.w - 0.13), b0 - 0.05) < 0.7 && b0 > 0;   // within reach of the handle, on its side
    if (H.own || !H.spot || !near || hyp(H.spot[0] - h.x, H.spot[1] - h.z) > 0.3) return false;
    const c = this._doorHoldSpot(H); if (H.own) { H.own = false; return false; }   // their stance at k1 (H.k)
    const [a1, b1] = this._toLeaf(H, k1, c[0], c[1]);
    H.move = { k0, k1, kv: k0, a0, b0, a1, b1, stall: 0, last: [h.x, h.z] }; H.spot = c; d.drawK = k0;
    if (k1 < k0) this.setDoor(d.id, k1, true);
    h.faceLock = true; return true;
  }
  // Each step of moving a door by hand: the holder's place on the leaf at the progress s so far, where the leaf is now
  // (kv). The door goes on as far as they have kept up with it, at a walking pace (at most 0.45 m/s at the holder,
  // slower as it starts and stops). When they cannot keep up for 3 s (someone in the way), the door is set where it is
  // and the change is made as when they do not have it in hand.
  _doorMoveStep(H, dt) {
    const M = H.move, h = H.h, L = H.leaf, span = M.k1 - M.k0, s = span ? (M.kv - M.k0) / span : 1;
    const ease = t => t * t * (3 - 2 * t), early = t => ease(Math.min(1, t / 0.6)), late = t => ease(Math.max(0, (t - 0.4) / 0.6));
    const place = t => { const out = M.a1 > M.a0; return [M.a0 + (M.a1 - M.a0) * (out ? early(t) : late(t)), M.b0 + (M.b1 - M.b0) * (out ? late(t) : early(t))]; };
    const [a, b] = place(s), p0 = this._fromLeaf(H, M.kv, a, b);
    if (hyp(p0[0] - h.x, p0[1] - h.z) < 0.12) {
      M.stall = 0;
      // (how far the holder goes per unit of opening: the leaf's turn and their change of place on it together)
      const e = Math.sign(span) * 0.01, q = this._fromLeaf(H, M.kv + e, ...place(clamp(s + e / span, 0, 1))), per = Math.max(0.5, hyp(q[0] - p0[0], q[1] - p0[1]) / 0.01);
      const rate = 0.45 / per * (0.3 + 0.7 * Math.sin(Math.PI * clamp(s, 0, 1)));
      M.kv = span > 0 ? Math.min(M.k1, M.kv + rate * dt) : Math.max(M.k1, M.kv - rate * dt);
    } else if ((M.stall += dt) > 3) { const k = M.k1; this._endDoorMove(H, true); H.k = k; H.spot = null; H.want = k; H.wantT = 0; this._holdGoTo(H, this._doorHoldSpot(H)); return; }
    const s1 = span ? (M.kv - M.k0) / span : 1, [a1, b1] = place(s1), p = this._fromLeaf(H, M.kv, a1, b1);
    const bar = this._fromLeaf(H, M.kv, L.w - 0.13, 0.05);
    h.track = { x: p[0], z: p[1], vx: (p[0] - M.last[0]) / dt, vz: (p[1] - M.last[1]) / dt }; M.last = p;
    h.desired = 0.3; h.goal = [H.spot[0], H.spot[1], H.lv]; h.path = null;
    h.faceYaw = Math.atan2(bar[0] - h.x, bar[1] - h.z);   // towards the handle
    H.d.drawK = M.kv;
    if (M.kv === M.k1) { const k = M.k1; this._endDoorMove(H); this.setDoor(H.d.id, k, true); this._holdGoTo(H, H.spot); }
  }
  // Ends a move by hand. stop: where the door has got to is where it stays (let go of, or someone else set it).
  _endDoorMove(H, stop = false) {
    const M = H.move; if (!M) return; H.move = null; H.h.track = null; H.h.faceLock = false; H.d.drawK = undefined;
    if (stop && M.kv !== H.d.open) this.setDoor(H.d.id, M.kv, true);
  }
  // Sends a door holder to their spot: the last step to the spot itself, which may be nearer the leaf than a walking
  // goal is put.
  _holdGoTo(H, spot) {
    const h = H.h; H.spot = spot; this._setGoal(h, spot[0], spot[1], H.lv);
    h.goal = [spot[0], spot[1], H.lv]; if (h.path?.length) h.path[h.path.length - 1] = [spot[0], spot[1], H.lv];
  }
  // Whether a person at (x, z) is in the way of the held leaf swinging from opening k0 to k1: the leaf, at some angle
  // it passes (every 3 degrees), comes into their body (4 cm inside the radius they walk with).
  _inSweep(H, k0, k1, x, z) {
    const { d, leaf: L, h } = H, zs = d.swing === 'front' ? 1 : -1, [lx, lz] = this._doorLocal(d, x, z), hx = L.side * d.w / 2;
    if (hyp(lx - hx, lz) > L.w + h.r) return false;
    const a0 = Math.min(k0, k1) * DOOR_SWING, a1 = Math.max(k0, k1) * DOOR_SWING, n = Math.max(1, Math.ceil((a1 - a0) / 0.05));
    for (let i = 0; i <= n; i++) {
      const a = a0 + (a1 - a0) * i / n, ux = -L.side * Math.cos(a), uz = zs * Math.sin(a);
      if (segDist(hx, 0, hx + ux * L.w, uz * L.w, lx, lz) < h.r - 0.04) return true;
    }
    return false;
  }
  // A door holder at (or nearly at) their spot by the leaf, holding it, or moving it by hand.
  _holdSettled(h) {
    const HD = h.holdDoor;
    return !!HD?.spot && (HD.phase === 'place' || HD.phase === 'hold') && (!!HD.move || hyp(HD.spot[0] - h.x, HD.spot[1] - h.z) < 0.6);
  }
  // A person holding a door (see holdDoor), each step.
  _holdDoorStep(h, dt) {
    const H = h.holdDoor, d = H.d, r = H.r;
    H.t += dt; H.wait -= dt;
    const timedOut = H.t > (H.phase === 'follow' ? 600 : H.timeout);
    if (!this.robots.includes(r) || (h.lv ?? 0) !== H.lv && H.phase !== 'go' || timedOut && (H.phase === 'follow' || H.phase === 'go' || H.phase === 'open')) { this._endHold(h); return false; }
    const toward = (x, z) => { h.faceYaw = Math.atan2(x - h.x, z - h.z); };
    if (H.phase === 'follow') {            // (follow) come to the robot and walk behind it until it is at the door
      const dr = hyp(r.x - h.x, r.z - h.z), atDoor = hyp(r.x - d.x, r.z - d.z) < 3 && (r.lv ?? 0) === H.lv;
      // on the robot's side of the door once they have reached it; from the other side (in the room the robot asked
      // into) straight to the door
      const sameSide = Math.sign(this._doorLocal(d, h.x, h.z)[1]) === Math.sign(this._doorLocal(d, r.x, r.z)[1]);
      if (atDoor && (dr < 2.2 || !sameSide && !d.open)) { this._holdDoorGo(H); return true; }
      H.replan = (H.replan ?? 0) - dt;
      if (H.replan <= 0 || !h.goal) { H.replan = 0.8; this._setGoal(h, r.x - Math.sin(r.yaw) * 1.4, r.z - Math.cos(r.yaw) * 1.4, r.lv ?? 0); }
      h.desired = dr < 1.55 ? 0 : clamp((dr - 1.4) * 1.2, 0, h.v0 * 1.15);
      if (dr < 2) toward(r.x, r.z);
      return true;
    }
    if (H.phase === 'go') {                // to the handle (or as near as they get: someone may stand in the way)
      const dd = hyp(H.at[0] - h.x, H.at[1] - h.z);
      h.desired = dd < 0.15 ? 0 : Math.min(h.v0, 0.3 + dd);
      H.stall = dd < 1.0 && hyp(h.vx, h.vz) < 0.15 ? (H.stall || 0) + dt : 0;
      if (dd < 0.4 || H.stall > 1.5) { H.phase = 'open'; H.wait = 0.7; }
      return true;
    }
    if (H.phase === 'open') {              // reach for it and open it
      h.desired = 0; toward(d.x, d.z);
      if (H.wait <= 0) { this.setDoor(d.id, H.k, true); H.phase = 'place'; H.spot = null; }
      return true;
    }
    if (H.phase === 'release') {           // let go: close it once nobody is in its way (or leave it)
      h.desired = 0; toward(d.x, d.z);
      if (H.wait > 0) return true;
      const hinge = this._doorWorld(d, H.leaf.side * d.w / 2, 0);
      const inWay = [...this.humans, ...this.robots].some(a => a !== h && a.active !== false && (a.lv ?? 0) === H.lv && hyp(a.x - hinge[0], a.z - hinge[1]) < H.leaf.w + a.r + 0.1);
      if (H.release === 'close' && d.open > 0 && !inWay) this.setDoor(d.id, 0, true);
      if (H.release === 'leave' || !inWay || H.t > H.timeout + 20) this._endHold(h);
      return true;
    }
    // place / hold: someone else changed the door (or shut it), stand beside the leaf, watch the robot go through
    if (H.move) { this._doorMoveStep(H, dt); return true; }
    if (H.want != null) {   // stepping out of the way of the leaf before they move it (see _holdDoorChange)
      H.wantT += dt;
      if (!this._inSweep(H, d.open, H.want, h.x, h.z) || hyp(H.spot[0] - h.x, H.spot[1] - h.z) < 0.12 || H.wantT > 8) { const k = H.want; H.want = null; this.setDoor(d.id, k, true); }
    } else if (d.open !== H.k) { if (!d.open) { this._endHold(h); return false; } H.k = d.open; H.spot = null; H.own = false; }
    if (!H.spot) this._holdGoTo(H, this._doorHoldSpot(H));
    const dd = hyp(H.spot[0] - h.x, H.spot[1] - h.z);
    h.desired = dd > 0.06 ? Math.min(h.v0, 0.3 + dd) : 0;
    if (dd < 0.5) { if (H.face != null && !H.own) h.faceYaw = H.face; else toward(r.x, r.z); }
    if (H.phase === 'place' && dd < 0.4) { H.phase = 'hold'; if (H.say) this.say(h, H.say); }
    const [, rz] = this._doorLocal(d, r.x, r.z);
    if (Math.sign(rz) === -H.rside && Math.abs(rz) > r.r + 0.35 && (r.lv ?? 0) === H.lv) {   // through
      if (H.thanks) this.say(r, H.thanks);
      H.phase = 'release'; H.wait = 1.0;
    } else if (timedOut) { H.phase = 'release'; H.wait = 0.3; }
    return true;
  }
  // A robot asking about a door in its own words (doorRequest), from any source: the Talk window, ROS speech or a
  // script. Heard by the person holding a door for it (or holding one within 6 m of it), else by the person it is
  // talking with (a conversation past the asking, so a request made while asking is left to the answer). They answer
  // once the line is over, and then open the door to what was asked, change how far it is held open, or let go. Someone
  // in a conversation who is asked to open a door holds it while the conversation goes on.
  _doorAsk(u) {
    const R = u.speaker; if (R?.kind !== 'robot' || !u.text) return;
    const req = doorRequest(u.text); if (!req) return;
    const dist = a => hyp(a.x - R.x, a.z - R.z), lv = R.lv ?? 0;
    let h = this.humans.filter(x => x.holdDoor && x.holdDoor.phase !== 'release' && (x.lv ?? 0) === lv && (x.holdDoor.r === R || dist(x) < 6)).sort((a, b) => dist(a) - dist(b))[0];
    if (!h && R.talk?.phase === 'talking') h = R.talk.human;
    if (h) this._doorAsks.push({ u, h, R, req, at: null });
  }
  _stepDoorAsks() {
    for (const A of [...this._doorAsks]) {
      if (!this.uttDone(A.u)) continue;
      A.at ??= this.t + 0.5; if (this.t < A.at) continue;   // a moment to take it in
      this._doorAsks.splice(this._doorAsks.indexOf(A), 1);
      const { h, R, req } = A, H = h.holdDoor; if (!h.active || !this.robots.includes(R)) continue;
      let d = H?.d;
      if (!d) {   // the door nearest the robot, within 4 m, on its floor, with a leaf that opens
        const lv = R.lv ?? 0, ok = o => o.type === 'door' && (o.level || 0) === lv && doorLeaves(o).some(L => !L.fixed);
        d = this.doors.filter(o => ok(o) && hyp(o.x - R.x, o.z - R.z) < 4).sort((a, b) => hyp(a.x - R.x, a.z - R.z) - hyp(b.x - R.x, b.z - R.z))[0];
        if (!d) { this.say(h, "Sorry, which door?"); continue; }
      }
      if (req.open === 'release' && !H) continue;   // nobody holds it: nothing to let go of
      const open = req.more ? clamp((H ? H.k : d.open || 0) + req.more, 0.15, 1) : req.open;
      const res = H ? this.holdDoor({ door: d.id, open }) : this.holdDoor({ door: d.id, open, human: h.id, robot: R.id, talking: true });
      if (res.error) { this.notes.push({ t: this.t, text: `Door not held: ${res.error}` }); continue; }
      this.say(h, open === 'release' ? 'Okay.' : 'Sure.');
    }
  }
  _endHold(h) {
    const H = h.holdDoor; if (H.move) this._endDoorMove(H, true); h.holdDoor = null;
    if (H.saved.state === 'hold' && H.saved.slot) { h.state = 'hold'; h.slot = H.saved.slot; h.toSlot = true; }
    if (H.saved.goal) this._setGoal(h, H.saved.goal[0], H.saved.goal[1], H.saved.goal[2]); else { h.goal = null; h.path = null; }
  }

  // Goal from outside (RViz 2D Goal Pose, a script). Position only, in sim coordinates; level: its floor (the
  // robot's own when not given).
  setRobotGoal(id, x, z, level, yaw = null) {
    const r = this.robots.find(o => o.id === id); if (!r) return;
    level ??= r.lv ?? 0;
    r.spec.goal = level ? { x, z, level } : { x, z };
    if (!['goto', 'guide'].includes(r.task)) { r.task = 'goto'; r.spec.then = 'stop'; }
    this._robotSetGoal(r, x, z, level, yaw);
  }

  // Simulated planar lidar at the robot centre. Returns ranges counter-clockwise from -pi (behind) in the ROS
  // convention (angle 0 = robot forward). Infinity means no return within rmax.
  // Walls are found by sphere tracing the distance field (steps of the current clearance), people and robots by an
  // exact ray-circle intersection. Gaussian-like noise (sum of three uniforms) is added to every hit.
  // Math.random is fine here: the scan does not feed back into the simulation.
  scan(r, n = 360, rmax = 12, noise = 0.01) {
    const out = new Array(n), g = this.gridOf(r), base = r.yaw - Math.PI / 2;
    const bodies = [];
    for (const h of this.humans) if (h.active && sameFloor(h, r) && hyp(h.x - r.x, h.z - r.z) < rmax + 1) bodies.push([h.x, h.z, h.r * 0.85]);
    for (const o of this.robots) if (o !== r && sameFloor(o, r) && hyp(o.x - r.x, o.z - r.z) < rmax + 1) bodies.push([o.x, o.z, o.r]);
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

  // The point the local planner steers to: the next path waypoint (skipping ones already reached or bypassed by
  // line of sight), but at most L metres away along the line towards it.
  _lookahead(r, L = 3) {
    if (!r.path || !r.path.length) return null;
    const g = this.gridOf(r);
    // Move on to the next waypoint when it is in clear sight, or when this one is within 0.5 m and the next is at
    // least in sight. (Skipping on distance alone could aim a robot pushed against a door frame straight through the
    // wall at the next waypoint, where it would turn on the spot for ever.)
    while (r.pi < r.path.length - 1) {
      const p = r.path[r.pi], q = r.path[r.pi + 1], here = wpHere(r, p) && wpHere(r, q);
      if (here && g.los(r.x, r.z, q[0], q[1], r.r, r.blk)) { r.pi++; continue; }
      if (hyp(p[0] - r.x, p[1] - r.z) < 0.5 && (!here || g.los(r.x, r.z, q[0], q[1], r.r * 0.6))) { r.pi++; continue; }
      break;
    }
    const p = r.path[r.pi], d = hyp(p[0] - r.x, p[1] - r.z);
    if (d <= L || r.pi === r.path.length - 1) return p;
    return [r.x + (p[0] - r.x) / d * L, r.z + (p[1] - r.z) / d * L];
  }

  // Pure pursuit towards target t: turn rate proportional to heading error, forward speed scaled by cos^2 of the
  // error and zero while facing more than about 57 degrees away (turn on the spot first).
  _pursuit(r, t, vcap) {
    const e = wrap(Math.atan2(t[0] - r.x, t[1] - r.z) - r.yaw);
    const w = clamp(2.2 * e, -r.wmax, r.wmax);
    const v = Math.abs(e) > 1.0 ? 0 : vcap * Math.pow(Math.max(0, Math.cos(e)), 2);
    return [v, w];
  }

  // Local planner: turn the lookahead target t into a velocity command [v, w] (m/s, rad/s) for robot r, with
  // speed limited to vcap. H: nearby people (not the conversation partner), others: nearby robots.
  _plan(r, t, vcap, dt) {
    const partner = r.talk?.human;  // walking up to someone to talk is not an intrusion on them
    const H = this.humans.filter(h => h.active && h !== partner && sameFloor(h, r) && hyp(h.x - r.x, h.z - r.z) < 9);
    const others = this.robots.filter(o => o !== r && sameFloor(o, r) && hyp(o.x - r.x, o.z - r.z) < 6);
    const grid = this.gridOf(r), chats = this.chats.filter(c => sameFloor(c, r));
    if (r.planner === 'naive') return this._pursuit(r, t, vcap);
    // Stop and wait: follow the path, but stop while anyone is closer than `comfort` (gap between bodies) within
    // about 60 degrees either side of the heading.
    if (r.planner === 'stop_wait') {
      const [v, w] = this._pursuit(r, t, vcap);
      for (const h of [...H, ...others]) {
        const d = hyp(h.x - r.x, h.z - r.z) - r.r - h.r;
        const rel = Math.abs(wrap(Math.atan2(h.x - r.x, h.z - r.z) - r.yaw));
        if (d < r.comfort && rel < 1.05) return [0, 0];
      }
      return [v, w];
    }
    // Social force for the robot: a driving force towards the target (relaxation time 0.6 s), plus exponential
    // repulsion from each person and robot at its current position and at its position predicted 0.8 s ahead,
    // scaled by socialWeight and comfort, plus wall repulsion. The resulting velocity is turned into (v, w):
    // no forward motion while it points more than ~70 degrees away from the heading.
    if (r.planner === 'social_force') {
      const cvx = Math.sin(r.yaw) * r.v, cvz = Math.cos(r.yaw) * r.v;
      const dx = t[0] - r.x, dz = t[1] - r.z, d = hyp(dx, dz) || 1;
      let fx = (dx / d * vcap - cvx) / 0.6, fz = (dz / d * vcap - cvz) / 0.6;
      // The pushes below are tuned for robots of about 1 m/s. The pull above scales with the robot's speed, so for a
      // slower robot they are scaled down with it; otherwise walls alone would turn a 0.2 m/s robot away from a doorway.
      const ks = Math.min(1, r.vmax);
      for (const h of [...H, ...others]) {
        for (const k of [0, 0.8]) {
          const hx = h.x + (h.vx ?? Math.sin(h.yaw) * h.v) * k, hz = h.z + (h.vz ?? Math.cos(h.yaw) * h.v) * k;
          const ax = r.x - hx, az = r.z - hz, e = hyp(ax, az) || 1e-3;
          const f = ks * (k ? 0.6 : 1) * 2.2 * r.sw * Math.exp((r.r + h.r + 0.2 * r.comfort - e) / (0.45 * r.comfort));
          fx += ax / e * f; fz += az / e * f;
        }
      }
      const clr = grid.clear(r.x, r.z);
      if (clr < 1.0) { const [gx, gz] = grid.grad(r.x, r.z); const f = ks * 2 * Math.exp((r.r - clr) / 0.2); fx += gx * f; fz += gz * f; }
      const vx = cvx + fx * 0.5, vz = cvz + fz * 0.5, sp = Math.min(vcap, hyp(vx, vz));
      const e = wrap(Math.atan2(vx, vz) - r.yaw);
      return [sp * Math.max(0, Math.cos(e)) * (Math.abs(e) > 1.2 ? 0 : 1), clamp(2.4 * e, -r.wmax, r.wmax)];
    }
    // social DWA
    // Social Dynamic Window Approach. T: horizon (s), sdt: rollout step (s), steps: rollout length, win: the window
    // (s) of reachable velocities given the robot's acceleration limits. 7 speeds x 11 turn rates are each rolled
    // out as a constant-velocity arc and given a cost; the cheapest admissible pair wins.
    const T = 2.4, sdt = 0.3, steps = 8, win = 0.5;
    const vlo = Math.max(0, r.v - r.amax * win), vhi = Math.min(vcap, r.v + r.amax * win);
    const wlo = Math.max(-r.wmax, r.w - r.walpha * win), whi = Math.min(r.wmax, r.w + r.walpha * win);
    let best = null, bc = Infinity;
    // tgDist normalises the goal-progress term. clr0 is the current clearance: a rollout may approach a wall only if
    // it does not get any closer than we already are (lets the robot leave tight spots).
    const tgDist = hyp(t[0] - r.x, t[1] - r.z) || 1, clr0 = grid.clear(r.x, r.z) - r.r;
    // For each person: speed s and facing direction (hx, hz), from their velocity when walking, else their body yaw.
    const hv = H.map(h => { const s = hyp(h.vx, h.vz); return { h, s, hx: s > 0.15 ? h.vx / s : Math.sin(h.yaw), hz: s > 0.15 ? h.vz / s : Math.cos(h.yaw) }; });
    const ov = others.map(o => ({ o, vx: Math.sin(o.yaw) * o.v, vz: Math.cos(o.yaw) * o.v }));
    const vs = [], ws = [];
    for (let i = 0; i < 6; i++) vs.push(vlo + (vhi - vlo) * i / 5);
    vs.push(0);
    for (let i = 0; i < 11; i++) ws.push(wlo + (whi - wlo) * i / 10);
    // Rollout of one (v, w) pair. People and robots are predicted at constant velocity. ok = false rejects the pair
    // (collision with a wall, person or robot within 1.6 s). soc sums the social cost, discounted with time.
    for (const v of vs) for (const w of ws) {
      let x = r.x, z = r.z, th = r.yaw, ok = true, soc = 0, minClr = 9;
      for (let k = 1; k <= steps && ok; k++) {
        th += w * sdt; x += Math.sin(th) * v * sdt; z += Math.cos(th) * v * sdt;
        const tk = k * sdt, disc = 1 - 0.5 * tk / T;
        const clr = grid.clear(x, z) - r.r;
        if (clr < 0.03 && v > 0 && clr < clr0 - 0.005) { ok = false; break; }
        minClr = Math.min(minClr, clr);
        for (const q of hv) {
          const h = q.h, hx = h.x + h.vx * tk, hz = h.z + h.vz * tk;
          const dx = x - hx, dz = z - hz, d = hyp(dx, dz);
          if (v > 0 && d - r.r - h.r < 0.08 && tk < 1.6) { ok = false; break; }
          // Personal space: an asymmetric Gaussian around each person, in their own frame (f = ahead of them, s = to their
          // side). It reaches further ahead (more so the faster they walk) than behind, and a little further on one side.
          // comfort scales the whole shape.
          const f = dx * q.hx + dz * q.hz, s = dx * q.hz - dz * q.hx;
          const sf = r.comfort * (f > 0 ? 1.0 + 0.8 * q.s : 0.65), ss = r.comfort * (s > 0 ? 0.95 : 0.6);
          soc += Math.exp(-(f * f / (2 * sf * sf) + s * s / (2 * ss * ss))) * disc;
        }
        for (const q of ov) {
          const d = hyp(x - (q.o.x + q.vx * tk), z - (q.o.z + q.vz * tk));
          if (v > 0 && d - r.r - q.o.r < 0.15 && tk < 1.6) { ok = false; break; }
          soc += 0.3 * Math.exp(-((d - r.r - q.o.r) ** 2) / 0.5) * disc;
        }
        // Cutting through a conversation circle (its O-space) costs extra.
        for (const c of chats) { const d = hyp(x - c.x, z - c.z); if (d < c.ro + r.r + 0.25) soc += 1.5 * disc; }
      }
      if (!ok) continue;
      const dEnd = hyp(t[0] - x, t[1] - z);
      const head = Math.abs(wrap(Math.atan2(t[0] - x, t[1] - z) - th)) / Math.PI;
      // Cost = goal distance left + heading error at the end + social cost (scaled by socialWeight) + closeness to
      // walls + a small penalty for going slow.
      const cost = 1.6 * dEnd / tgDist + 0.35 * head + r.sw * 1.1 * soc / steps + 0.04 / (minClr + 0.05) + 0.25 * (1 - v / Math.max(0.05, vcap));
      if (cost < bc) { bc = cost; best = [v, w]; }
    }
    // Every pair rejected: stop and turn slowly towards the target.
    if (!best) { const e = wrap(Math.atan2(t[0] - r.x, t[1] - r.z) - r.yaw); best = [0, clamp(e, -0.6, 0.6)]; }
    return best;
  }

  // Acceleration limits + unicycle integration towards the commanded (v, w).
  // Shared by every built-in planner, so their comparison is fair. Braking is allowed 1.5x faster than speeding up.
  // The move is rejected (and the robot stopped) if it would bring the robot centre within 0.6 r of a wall.
  // cmd and look are shown by the renderer; legT drives the walking animation of humanoid robots.
  _drive(r, v, w, dt, target = null) {
    r.v += clamp(v - r.v, -r.amax * 1.5 * dt, r.amax * dt);
    r.w += clamp(w - r.w, -r.walpha * dt, r.walpha * dt);
    r.yaw = wrap(r.yaw + r.w * dt);
    const nx = r.x + Math.sin(r.yaw) * r.v * dt, nz = r.z + Math.cos(r.yaw) * r.v * dt;
    // (a move that gains clearance is always allowed, so a robot that ended up too close can back out)
    const g = this.gridOf(r), cn = g.clear(nx, nz);
    if (cn > r.r * 0.6 || cn > g.clear(r.x, r.z) + 1e-4) { r.x = nx; r.z = nz; } else r.v = 0;
    r.cmd = [v, w]; r.look = target;
    r.legT += r.v * dt;
  }

  // Advance every robot by dt: external robots follow ROS, robots in a conversation are driven by interact.js,
  // the rest run their task (follow, guide, goals), replan on a timer or when stuck, and call the local planner.
  _stepRobots(dt) {
    for (const r of this.robots) {
      r.px = r.x; r.pz = r.z; r.pyaw = r.yaw; r.py = r.y;
      if (r.planner === 'external') { this._external(r, dt); this._placeLevel(r); continue; }
      if (r.talk) { this.talk.driveRobot(r, dt); this._placeLevel(r); continue; }  // approaching someone, or talking
      const s = r.spec;
      let target = null, vcap = r.vmax;
      if (r.task === 'follow' || r.task === 'guide') r.person = this.humans.find(h => h.id === s.target && h.active) || null;
      // Follow: aim for the point followDist short of the person (replanned every 0.7 s) and match their speed;
      // stop and keep facing them when close enough.
      if (r.task === 'follow') {
        const h = r.person;
        if (h) {
          const fd = s.followDist ?? 1.3, d = hyp(h.x - r.x, h.z - r.z);
          r.replan = (r.replan ?? 0) - dt;
          if (r.replan <= 0) { r.replan = 0.7; const k = Math.max(0, d - fd) / (d || 1); this._robotSetGoal(r, r.x + (h.x - r.x) * k, r.z + (h.z - r.z) * k, h.lv); }
          if (d < fd + 0.1) { r.path = null; vcap = 0; }
          else vcap = Math.min(r.vmax, (d - fd) * 1.0 + hyp(h.vx, h.vz));
          r.facePerson = h;
        }
      // Goal reached (within 0.3 m): count it, record the time to goal, pick the next one.
      } else if (!r.done && r.goal && goalDist(r) < 0.3) {
        r.m.goals++; r.m.ttg.push(+(this.t - r.goalT).toFixed(2));
        this._robotPickGoal(r, false);
      }
      // Guide: wait for the person when more than 4 m behind, slow down beyond 2.6 m.
      if (r.task === 'guide' && r.person && !r.done) {
        const d = hyp(r.person.x - r.x, r.person.z - r.z);
        if (d > 4) vcap = 0; else if (d > 2.6) vcap = r.vmax * 0.35;
      }
      // a goal on another floor, without legs: by elevator
      if (!r.climbs && r.goal && !r.done && (r.goal[2] ?? r.lv) !== r.lv) { this._liftStep(r, dt); this._placeLevel(r); continue; }
      r.waitLift = null; r.liftState = null;
      if (r.path && !r.done && r.task !== 'follow') { r.replanT -= dt; if (r.replanT <= 0) this._robotReplan(r); }
      if (r.path && !r.done) {
        target = this._lookahead(r);
        // Slow down near the goal so the robot does not overshoot.
        const dg = goalDist(r);
        vcap = Math.min(vcap, 0.15 + dg * 0.8);
        // a robot with legs on stairs: one step per tread, like people
        if (r.climbs && this.env.stairs.length) { const c = this._stairCap(r, Math.sin(r.yaw), Math.cos(r.yaw), r.vmax); if (c != null) vcap = Math.min(vcap, c); }
      }
      let v = 0, w = 0;
      if (target && vcap > 0) [v, w] = this._plan(r, target, vcap, dt);
      else if (r.facePerson) { const e = wrap(Math.atan2(r.facePerson.x - r.x, r.facePerson.z - r.z) - r.yaw); w = clamp(1.5 * e, -r.wmax, r.wmax); }
      r.facePerson = null;
      // replan if stuck
      if (!r.done && r.path && r.v < 0.05) {
        r.stuck += dt;
        if (r.stuck > 3) { r.stuck = 0; r.stuckN = (r.stuckN || 0) + 1; if (r.stuckN >= 2) { r.stuckN = 0; this._backOff(r); } this._robotReplan(r); }
      } else { r.stuck = 0; if (r.v > 0.15) r.stuckN = 0; }
      // Backing off (see _backOff): reverse slowly and straight.
      if (r.backOff > 0) { r.backOff -= dt; v = -Math.min(0.25, 0.5 * r.vmax); w = 0; target = null; }
      this._drive(r, v, w, dt, target);
      this._placeLevel(r);
    }
    // robot-robot separation
    // Robots never overlap each other: push overlapping pairs apart equally.
    for (let i = 0; i < this.robots.length; i++) for (let j = i + 1; j < this.robots.length; j++) {
      const a = this.robots[i], b = this.robots[j], dx = b.x - a.x, dz = b.z - a.z, d = hyp(dx, dz), rr = a.r + b.r;
      if (!sameFloor(a, b)) continue;
      if (d < rr && d > 1e-6) { const p = (rr - d) / 2; a.x -= dx / d * p; a.z -= dz / d * p; b.x += dx / d * p; b.z += dz / d * p; }
    }
  }

  // Stuck through two replans (about 6 s), the social planners back off: 1.5 s in reverse, unless someone is right
  // behind. That breaks a stand-off, such as a robot and a person face to face in a doorway each waiting for the
  // other, or a robot pressed into a corner where every move forward would bring it closer to the wall: social DWA
  // never reverses by itself.
  _backOff(r) {
    if (r.planner !== 'dwa_social' && r.planner !== 'social_force') return;
    const bx = -Math.sin(r.yaw), bz = -Math.cos(r.yaw);
    for (const a of [...this.humans, ...this.robots]) {
      if (a === r || a.active === false || !sameFloor(a, r)) continue;
      const dx = a.x - r.x, dz = a.z - r.z, d = hyp(dx, dz);
      if (d < r.r + a.r + 0.7 && dx * bx + dz * bz > 0) return;
    }
    r.backOff = 1.5;
  }

  // Social navigation metrics, accumulated per robot every step and reported by summary():
  //   minGap       smallest gap between the robot's body and any person's body (m)
  //   intimate     time with someone within 0.45 m, personal: within 1.2 m (Hall's proxemic zones)
  //   collisions   number of distinct body contacts with people
  //   group        time spent inside a conversation circle
  //   freeze       time standing still while it still has a task (the "freezing robot" problem)
  _metrics(dt) {
    for (const r of this.robots) {
      const m = r.m, busy = !r.done;
      // talking: standing still is not freezing, and the person it talks with is not intruded on
      const partner = this.talk.partnerOf(r);
      m.time += dt; m.path += hyp(r.x - r.px, r.z - r.pz); m.speedSum += Math.abs(r.v) * dt;
      if (partner) m.talk += dt;
      if (busy) { m.active += dt; if (Math.abs(r.v) < 0.05 && r.task !== 'follow' && !r.talk && !r.waitLift && !r.doorWait) m.freeze += dt; }   // (waiting for an elevator or at a closed door is not freezing)
      let minGap = Infinity;
      for (const h of this.humans) {
        if (!h.active || !sameFloor(h, r)) continue;
        const gap = hyp(h.x - r.x, h.z - r.z) - h.r - r.r;
        // gap after positional correction is >= 0; count contact when bodies touch
        if (gap < 0.02) { if (!r.contacts.has(h.id)) { r.contacts.add(h.id); m.collisions++; } }
        else if (gap > 0.15) r.contacts.delete(h.id);
        if (h !== partner && gap < minGap) minGap = gap;
      }
      if (minGap < m.minGap) m.minGap = minGap;
      if (minGap < 0.45) m.intimate += dt;
      if (minGap < 1.2) m.personal += dt;
      for (const c of this.chats) if (sameFloor(c, r) && hyp(r.x - c.x, r.z - c.z) < c.ro) { m.group += dt; break; }
    }
  }

  // Fire scenario script events whose trigger is met. Each fires once. Triggers: t (time), or when: { time },
  // { near: {x, z, r} } (robot within r of a point), { humanWithin: d } (anyone within d of the robot),
  // { reached: n } (robot has reached n goals), { waitingLift: true | 'landing' | 'car' } (robot waiting for an
  // elevator, outside or in the car). delay: seconds between the trigger and the action.
  _events() {
    for (const e of this.events) {
      if (e.fired) continue;
      if (e.due == null) {
        let go = false;
        if (e.t != null) go = this.t >= e.t;
        else if (e.when) {
          const w = e.when, R = this.robots.find(r => r.id === w.robot) || this.robots[0];
          if (w.time != null) go = this.t >= w.time;
          else if (R && w.near) go = hyp(R.x - w.near.x, R.z - w.near.z) < (w.near.r ?? 2);
          else if (R && w.humanWithin != null) go = this.humans.some(h => h.active && sameFloor(h, R) && hyp(h.x - R.x, h.z - R.z) < w.humanWithin);
          else if (R && w.reached) go = R.m.goals >= (w.reached === true ? 1 : w.reached);
          else if (R && w.waitingLift) go = w.waitingLift === true ? !!R.liftState : R.liftState === w.waitingLift;
          else if (R && w.waitingDoor && R.doorWait) {   // (once it has got there: within 2 m of the door)
            const D = this.findDoor(R.doorWait); go = (w.waitingDoor === true || D === this.findDoor(w.waitingDoor)) && hyp(R.x - D.x, R.z - D.z) < 2 + D.w / 2;
          }
          else if (R && w.nearDoor) { const D = this.findDoor(w.nearDoor); go = !!D && (R.lv ?? 0) === (D.level || 0) && hyp(R.x - D.x, R.z - D.z) < (w.r ?? 2.5); }
        }
        if (!go) continue;
        e.due = this.t + (e.delay || 0);
      }
      if (this.t < e.due) continue;
      e.fired = true; this._apply(e);
    }
  }

  // Apply one script event. `robot` and `group` select its target. Actions: note, pause, end, setGoal, setSpeed,
  // setTask (rebuilds the group with the new task, keeping positions), spawn, remove, interact, say.
  _apply(e) {
    const tgtR = e.robot && this.robots.find(r => r.id === e.robot);
    const tgtG = e.group && this.groups.find(g => g.spec.id === e.group);
    switch (e.do) {
      case 'note': this.notes.push({ t: this.t, text: e.text || '' }); break;
      case 'pause': this.wantPause = true; break;
      case 'end': if (!this.keepRunning) this.ended = true; break;
      case 'setGoal':
        if (tgtR) { tgtR.spec.goal = e.goal; tgtR.task = tgtR.task === 'idle' ? 'goto' : tgtR.task; tgtR.done = false; this._robotSetGoal(tgtR, e.goal.x, e.goal.z, e.goal.level ?? 0); }
        if (tgtG) for (const h of tgtG.members) { this._standUp(h); h.arrivedFinal = false; h.state = 'move'; delete h.slot; const [x, z, lv] = sampleRegion(this, e.goal, 0.3); h.G.spec.goal = e.goal; h.G.spec.task = ['stand', 'sit'].includes(h.G.spec.task) ? 'goto' : h.G.spec.task; h.start = 0; this._setGoal(h, x, z, lv); }
        break;
      case 'setSpeed':
        if (tgtR) tgtR.vmax = e.speed;
        if (tgtG) for (const h of tgtG.members) h.v0 = Array.isArray(e.speed) ? rand(this.rng, e.speed[0], e.speed[1]) : e.speed;
        break;
      case 'setTask':
        if (tgtR) { tgtR.task = e.task; Object.assign(tgtR.spec, e); tgtR.done = false; this._robotPickGoal(tgtR, true); }
        if (tgtG) { const spec = { ...tgtG.spec, ...e, id: tgtG.spec.id, count: tgtG.members.length }; delete spec.do; delete spec.t; delete spec.when; delete spec.group; delete spec.fired; delete spec.delay; delete spec.due;
          const pos = tgtG.members.map(h => [h.x, h.z]); this.removeGroup(tgtG.spec.id); const G = this.addGroup(spec); G.members.forEach((h, i) => { if (pos[i] && spec.task !== 'chat' && spec.task !== 'queue') { h.x = pos[i][0]; h.z = pos[i][1]; h.home = pos[i]; h.start = 0; } }); }
        break;
      // doors and elevators: { do: 'door', door: id, open: true | false | 'toggle' | 'partial' | 0 to 1 },
      // { do: 'holdDoor', door: id, open: 'full' | 'partial' | 0 to 1 | 'release', robot, human | group, ... } (see holdDoor),
      // { do: 'lift', lift: id, to: level | 'robot' (the robot's floor) | 'goal' (its goal's floor) } and
      // { do: 'lift', lift: id, open: true | false | 'toggle' }
      case 'door': if (!this.setDoor(e.door ?? e.id, e.open ?? 'toggle')) this.notes.push({ t: this.t, text: `No door "${e.door ?? e.id}"` }); break;
      case 'holdDoor': { const res = this.holdDoor(e); if (res.error) this.notes.push({ t: this.t, text: 'Door not held: ' + res.error }); break; }
      case 'lift': {
        const id = e.lift ?? e.id ?? this.lifts[0]?.id, R = tgtR || this.robots[0];
        const to = e.to === 'robot' ? R?.lv : e.to === 'goal' ? R?.goal?.[2] : e.to;
        if (to != null) this.callLift(id, to); if (e.open != null) this.liftDoors(id, e.open); break;
      }
      case 'spawn': if (e.humans) this.addGroup(e.humans); if (e.robotSpec) this.addRobot(e.robotSpec); break;
      case 'remove': if (e.group) this.removeGroup(e.group); if (e.robot) this.removeRobot(e.robot); break;
      case 'interact': {  // start a conversation: robot, human (id or "nearest") or group (its nearest free member)
        const { do: _d, t: _t, when: _w, fired: _f, delay: _dl, due: _du, ...spec } = e;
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
    this._doorAsk(u);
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

  // Advance the whole world by dt seconds. Does nothing once the trial has ended.
  step(dt = DT) {
    if (this.ended) return;
    this.t += dt;
    this._events();
    this._stepLifts(dt);
    this.talk.step(dt);
    this._stepDoorAsks();
    this._stepHumans(dt);
    this._stepRobots(dt);
    this._metrics(dt);
    if (this.record && this.t - this._trajT >= 0.1 - 1e-6 && this.traj.length < 400000) {
      this._trajT = this.t; const t = +this.t.toFixed(2);
      for (const r of this.robots) this.traj.push([t, 'robot', r.id, +r.x.toFixed(3), +r.z.toFixed(3), +r.yaw.toFixed(3), +r.v.toFixed(3), r.lv ?? 0]);
      for (const h of this.humans) if (h.active) this.traj.push([t, 'human', h.id, +h.x.toFixed(3), +h.z.toFixed(3), +h.yaw.toFixed(3), +hyp(h.vx, h.vz).toFixed(3), h.lv ?? 0]);
    }
    if (this.keepRunning) return;  // past the end of the trial, running on (ROS connected)
    const dur = this.sc.duration;
    if (dur && this.t >= dur) this.ended = true;
    // End when done: every robot is a goto robot that stops at its goal, all have arrived and nobody is talking.
    const gotos = this.robots.filter(r => r.task === 'goto' && (r.spec.then || 'stop') === 'stop');
    if (this.sc.endWhenDone !== false && gotos.length && gotos.length === this.robots.length && gotos.every(r => r.done) && !this.talk.list.length) this.ended = true;
  }

  // One metrics row per robot, as shown in the Results window and published on /sim/metrics.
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

  // The recorded trajectories as CSV (time, kind, id, x, z, yaw, speed, level), for the Results window's download.
  trajectoryCSV() {
    return 't,kind,id,x,z,yaw,speed,level\n' + this.traj.map(r => r.join(',')).join('\n');
  }
}

// Run a scenario without rendering (for batch trials).
export function runHeadless(scenario, seed, maxT = 120) {
  const sim = new Sim(scenario, { seed, record: false });
  const lim = scenario.duration || maxT;
  while (!sim.ended && sim.t < lim) sim.step(DT);
  return sim.summary();
}
