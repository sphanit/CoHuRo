// Environment presets: pure data used by both the simulator and the renderer.
// Coordinates are metres on the ground plane (x, z). Walkable space is the union
// of `walk` rectangles minus obstacle footprints; everything else is wall.

// The built-in places. outdoor: sky and sun instead of a ceiling and room lights; floor: the floor material
// (materials.js); lighting: the lighting moods offered for the place, the first being the default.
// The geometry of each place is built in buildEnv below; its decoration (buildings, doors, signs) in render.js (_dressing).
export const ENV_PRESETS = {
  plaza:     { label: 'City plaza',        outdoor: true,  floor: 'paving',   lighting: ['day', 'sunset', 'overcast', 'night'] },
  corridor:  { label: 'Hallways',          outdoor: false, floor: 'vinyl',    lighting: ['bright', 'warm', 'dim'] },
  doorway:   { label: 'Rooms with doorway',outdoor: false, floor: 'wood',     lighting: ['bright', 'warm', 'dim'] },
  station:   { label: 'Train station hall',outdoor: false, floor: 'tiles',    lighting: ['bright', 'warm', 'dim'] },
  office:    { label: 'Open-plan office',  outdoor: false, floor: 'carpet',   lighting: ['bright', 'warm', 'dim'] },
  warehouse: { label: 'Warehouse',         outdoor: false, floor: 'concrete', lighting: ['bright', 'warm', 'dim'] },
  custom:    { label: 'Custom layout / mesh', outdoor: false, floor: 'concrete', lighting: ['bright', 'warm', 'dim', 'day', 'sunset', 'overcast', 'night'] },
};

// Extra worlds from worlds/index.json, and occupancy grids of imported world meshes (filled at runtime).
export const WORLDS = [];            // [{ key, label, env }]
export const WORLD_MESHES = new Map(); // url -> { occ: {ox, oz, res, nx, nz, data}, bounds: [x0, z0, x1, z1] }
export const INDOOR_LIGHTS = ['bright', 'warm', 'dim'], OUTDOOR_LIGHTS = ['day', 'sunset', 'overcast', 'night'];

// Obstacle footprints used for collisions and planning. A circle has radius r; a box is w wide (along x) and
// d deep (along z) before its rotation `rot` (degrees). The 3D models are in props.js.
export const OBSTACLE_TYPES = {
  pillar:  { label: 'Pillar',      shape: 'circle', r: 0.4 },
  column:  { label: 'Square column', shape: 'box', w: 0.8, d: 0.8 },
  tree:    { label: 'Tree',        shape: 'circle', r: 0.55 },
  plant:   { label: 'Potted plant',shape: 'circle', r: 0.35 },
  bench:   { label: 'Bench',       shape: 'box', w: 1.8, d: 0.6 },
  planter: { label: 'Planter',     shape: 'box', w: 2.4, d: 1.0 },
  table:   { label: 'Table',       shape: 'circle', r: 0.6 },
  desk:    { label: 'Desk pod',    shape: 'box', w: 3.2, d: 2.4 },
  shelf:   { label: 'Shelving',    shape: 'box', w: 8.0, d: 1.1 },
  crate:   { label: 'Pallet',      shape: 'box', w: 1.2, d: 1.0 },
  counter: { label: 'Counter',     shape: 'box', w: 4.0, d: 0.8 },
  kiosk:   { label: 'Info kiosk',  shape: 'circle', r: 0.5 },
  lamp:    { label: 'Lamp post',   shape: 'circle', r: 0.15 },
  bin:     { label: 'Bin',         shape: 'circle', r: 0.25 },
  wall:    { label: 'Partition',   shape: 'box', w: 3.0, d: 0.2 },
  barrier: { label: 'Barrier',     shape: 'box', w: 2.0, d: 0.15 },
  glass:   { label: 'Glass wall',  shape: 'box', w: 2.0, d: 0.1 },
  board:   { label: 'Whiteboard',  shape: 'box', w: 1.8, d: 0.6 },
  stairs:  { label: 'Stairs',      shape: 'box', w: 1.4, d: 4.0 },
  elevator:{ label: 'Elevator',    shape: 'box', w: 2.2, d: 2.0 },
  kitchen: { label: 'Kitchenette', shape: 'box', w: 3.0, d: 0.65 },
  workdesk:{ label: 'Work desk',   shape: 'box', w: 1.4, d: 1.3 },
  cabinet: { label: 'Cabinet',     shape: 'box', w: 0.9, d: 0.45 },
  sofa:    { label: 'Sofa',        shape: 'box', w: 2.0, d: 0.85 },
  door:    { label: 'Closed door', shape: 'box', w: 1.0, d: 0.12 },
  sign:    { label: 'Room sign',   shape: 'none' },
  // Made by buildEnv, not placed by hand: an elevator's landing doors and the invisible rails along stairs.
  liftdoor:{ label: 'Elevator landing door', shape: 'box', w: 1.4, d: 0.2, internal: true },
  rail:    { label: 'Stair rail',  shape: 'box', w: 1.0, d: 0.08, internal: true },
};
// Full-height types (glass walls, elevators) are drawn up to the ceiling, which props.js does not know: 2.8 m.
// glass takes h, its height (a 1.1 m glass balustrade around a void, say). stairs: a flight rising along its depth
// (+z before rotation), or with down: true a stairwell going down behind a balustrade; for stairs people can walk,
// see env.stairs below. door: a hinged door that can be opened, part-opened and closed while the simulation runs
// (id, open, double: two leaves, style: 'glass', and the leaf options of doorLeaves below); it blocks its doorway
// while closed, and its leaves block where they stand while it is part open.
// door, sign: label is the text on the door's or the wall's sign. A sign (shape 'none') blocks nothing,
// so it can mark an open doorway or name a room from its wall. workdesk: one desk with one chair (a seat).

// Floors. A custom layout can have several: level 0 is the layout's own walk / voids / obstacles at height 0, and
// spec.levels adds more, `storey` metres apart (level -1 is the floor below). SLAB: thickness of the floor between
// two levels; a lower level's walls and ceiling stop under it.
export const SLAB = 0.25;
// Thickness of the indoor walls render.js draws outside the boundary of the walkable area.
export const WALL_T = 0.25;

// Shorthand for an obstacle placed at (x, z).
const ob = (type, x, z, extra = {}) => ({ type, x, z, ...extra });

// Walkable rectangles [x0, z0, x1, z1] of a corridor of length L and width w: straight, L-shaped, T or a cross.
function corridorRects(layout, L, w) {
  const h = w / 2, l = L / 2;
  switch (layout) {
    case 'L':     return [[-l, -h, h, h], [-h, -h, h, l]];
    case 'T':     return [[-l, -h, l, h], [-h, -h, h, l]];
    case 'cross': return [[-l, -h, l, h], [-h, -l, h, l]];
    default:      return [[-l, -h, l, h]];
  }
}

// Build a concrete environment from a spec { preset, layout, width, length, doorWidth, lighting, props, obstacles }
// The result: { preset, label, outdoor, floor, lighting, ceiling (m, 0 = open sky), walk (walkable rectangles),
// obstacles (normalised, see normObstacle), dressing (decoration flags for world.js), bounds [x0, z0, x1, z1]
// (the box around every walk rectangle), occ (occupancy grid of an imported mesh, or null) }.
// props: false leaves out the preset's own furniture; spec.obstacles are always added on top.
export function buildEnv(spec = {}) {
  const preset = ENV_PRESETS[spec.preset] ? spec.preset : 'plaza';
  const P = ENV_PRESETS[preset];
  const props = spec.props !== false;
  let walk = [], obstacles = [], dressing = {}, ceiling = 3.0;

  if (preset === 'plaza') {
    const W = spec.size?.[0] ?? 30, D = spec.size?.[1] ?? 20;
    walk = [[-W / 2, -D / 2, W / 2, D / 2]];
    if (props) obstacles = [
      ob('tree', -9, -5), ob('tree', 9, 5), ob('tree', -9, 5), ob('tree', 9, -5),
      ob('bench', -6, -7.5), ob('bench', 6, 7.5), ob('bench', 0, -8.4),
      ob('lamp', -4, 3.5), ob('lamp', 4, -3.5), ob('lamp', 12, 0), ob('lamp', -12, 0),
      ob('planter', -12.5, -7.5), ob('planter', 12.5, 7.5), ob('bin', -5, -7.6), ob('kiosk', 11, -7),
    ];
    dressing = { buildings: true };
  } else if (preset === 'corridor') {
    const layout = spec.layout || 'straight', w = spec.width ?? 3, L = spec.length ?? 24;
    walk = corridorRects(layout, L, w);
    ceiling = 2.8;
    if (props) {
      const l = L / 2 - 1.5;
      obstacles = [ob('plant', -l, -w / 2 + 0.4), ob('plant', l, w / 2 - 0.4)].filter(o => inRects(walk, o.x, o.z));
    }
    dressing = { doors: true, layout };
  } else if (preset === 'doorway') {
    const dw = spec.doorWidth ?? 1.2, R = 9;
    // Two rooms either side of a 0.3 m wall at x = 0, joined by a door of width dw.
    walk = [[-R, -4, -0.15, 4], [0.15, -4, R, 4], [-0.2, -dw / 2, 0.2, dw / 2]];
    ceiling = 2.8;
    if (props) obstacles = [ob('table', -5, 1.5), ob('plant', -8.4, -3.4), ob('plant', 8.4, 3.4), ob('bench', 5, -3.4)];
    dressing = { doorFrame: { x: 0, w: dw } };
  } else if (preset === 'station') {
    walk = [[-20, -12, 20, 12]];
    ceiling = 9;
    if (props) {
      for (const x of [-14, -7, 0, 7, 14]) for (const z of [-5, 5]) obstacles.push(ob('column', x, z));
      obstacles.push(ob('counter', 3.5, -11.2), ob('kiosk', -10, 0), ob('bench', 10, 8.6), ob('bench', -10, 8.6),
        ob('bench', -3.5, 8.6), ob('bin', 17, 0), ob('barrier', 0.6, -9.4, { rot: 90 }), ob('barrier', 6.4, -9.4, { rot: 90 }));
    }
    dressing = { board: true, gates: true };
  } else if (preset === 'office') {
    walk = [[-12, -8, 12, 8]];
    ceiling = 3;
    if (props) obstacles = [
      ob('desk', -7, -4), ob('desk', -7, 3), ob('desk', 0, -4), ob('desk', 0, 3), ob('desk', 7, -4),
      ob('table', 7.5, 3.5), ob('plant', -11.4, 7.4), ob('plant', 11.4, -7.4), ob('plant', 11.4, 7.4), ob('wall', 3.6, 4.6, { rot: 90 }),
    ];
  } else if (preset === 'warehouse') {
    walk = [[-15, -10, 15, 10]];
    ceiling = 8;
    if (props) {
      for (const z of [-6, -2, 2, 6]) { obstacles.push(ob('shelf', -7, z), ob('shelf', 6, z)); }
      obstacles.push(ob('crate', 12.5, -8.5), ob('crate', 12.5, 8.5), ob('crate', -12.8, 8.6), ob('crate', 13.6, 8.6));
    }
  }

  // Custom layouts: walkable rectangles given in the scenario, or the bounds of an imported world mesh whose
  // occupancy grid (rasterised by world.js when the mesh is loaded) marks walls and furniture.
  let occ = null, outdoor = P.outdoor;
  if (preset === 'custom') {
    // { walk: [[x0, z0, x1, z1], ...], walls, outdoor, ceiling, floor, lighting, model: { url, scale, position: [x, y, z], rotation (deg) } }
    const M = spec.model?.url ? WORLD_MESHES.get(spec.model.url) : null;
    walk = Array.isArray(spec.walk) && spec.walk.length ? spec.walk.map(r => r.map(Number)) : M ? [M.bounds] : [[-10, -8, 10, 8]];
    occ = M?.occ || null;
    outdoor = !!spec.outdoor;
    ceiling = spec.ceiling ?? (outdoor ? 0 : 3);
    dressing = { walls: spec.walls ?? !spec.model, model: spec.model || null };
  }
  for (const o of spec.obstacles || []) obstacles.push({ ...o, custom: true });

  // Floors, stairs between them and elevators (custom layouts only; every other place is one floor, level 0).
  //   voids: rectangles of a floor with no floor in them (open to the floor below), blocked for walking.
  //   stairs: { x0, z0, x1, z1, down: '+x' | '-x' | '+z' | '-z' (the way the flight descends), top: 0, bottom: -1 }.
  //     The rectangle is walkable on both floors; people and robots change floor half way down.
  //   lifts: { id, cab: [x0, z0, x1, z1], face: '-x' (the side its doors are on), door: width, levels: [-1, 0], at }.
  //     The car serves every level in `levels`; each landing gets a door (liftdoor) that opens when the car is there.
  const custom = preset === 'custom', storey = custom ? spec.storey ?? 3.3 : 3.3;
  const rl = a => Array.isArray(a) ? a.map(r => r.map(Number)) : [];
  const floors = [{ level: 0, y: 0, label: spec.levelLabel || 'Level 0', walk, voids: custom ? rl(spec.voids) : [] }];
  if (custom) for (const L of spec.levels || []) {
    const lv = L.level | 0; if (!lv || floors.some(f => f.level === lv)) continue;
    floors.push({ level: lv, y: lv * storey, label: L.label || `Level ${lv}`, walk: rl(L.walk), voids: rl(L.voids) });
    for (const o of L.obstacles || []) obstacles.push({ ...o, level: lv, custom: true });
  }
  floors.sort((a, b) => a.level - b.level);
  const has = lv => floors.some(f => f.level === lv);
  const DIRS = { '+x': [1, 0], '-x': [-1, 0], '+z': [0, 1], '-z': [0, -1] };
  const stairs = custom ? (spec.stairs || []).map((s, i) => {
    const rect = [Math.min(s.x0, s.x1), Math.min(s.z0, s.z1), Math.max(s.x0, s.x1), Math.max(s.z0, s.z1)];
    const dir = DIRS[s.down] || DIRS['+x'], ax = dir[0] ? 0 : 1, top = s.top ?? 0, bottom = s.bottom ?? top - 1;
    const len = ax ? rect[3] - rect[1] : rect[2] - rect[0], wid = ax ? rect[2] - rect[0] : rect[3] - rect[1];
    return { id: s.id || `stairs${i + 1}`, rect, down: s.down || '+x', dir, len, wid, top, bottom, yTop: top * storey, yBot: bottom * storey };
  }).filter(s => has(s.top) && has(s.bottom)) : [];
  // Rails along both sides of a flight, on both floors (nobody steps on or off sideways), and a barrier across the
  // end that leads nowhere on each floor: the bottom end on the upper floor, the top end on the lower one.
  for (const s of stairs) {
    const [x0, z0, x1, z1] = s.rect, cx = (x0 + x1) / 2, cz = (z0 + z1) / 2, t = 0.2;   // (thicker than a grid cell)
    const along = s.dir[0] !== 0;
    for (const sd of [-1, 1]) obstacles.push(along
      ? { type: 'rail', x: cx, z: sd < 0 ? z0 - t / 2 : z1 + t / 2, w: x1 - x0, d: t, levels: [s.top, s.bottom], auto: true }
      : { type: 'rail', x: sd < 0 ? x0 - t / 2 : x1 + t / 2, z: cz, w: t, d: z1 - z0, levels: [s.top, s.bottom], auto: true });
    for (const [end, lv] of [[1, s.top], [-1, s.bottom]]) {   // end 1: the bottom end (along dir), -1: the top end
      const ex = s.dir[0] ? (s.dir[0] * end > 0 ? x1 + t / 2 : x0 - t / 2) : cx, ez = s.dir[1] ? (s.dir[1] * end > 0 ? z1 + t / 2 : z0 - t / 2) : cz;
      obstacles.push({ type: 'rail', x: ex, z: ez, w: along ? t : x1 - x0, d: along ? z1 - z0 : t, level: lv, auto: true });
    }
  }
  const ROT = { '+z': 0, '-z': 180, '+x': 90, '-x': -90 };
  const lifts = custom ? (spec.lifts || []).map((l, i) => {
    const cab = l.cab.map(Number), face = DIRS[l.face] ? l.face : '-x', [fx, fz] = DIRS[face], dw = l.door ?? 1.2, gap = l.gap ?? 0.2;
    const cx = (cab[0] + cab[2]) / 2, cz = (cab[1] + cab[3]) / 2;
    // the doorway between the car and the landing, `gap` deep (the wall), and the landing door in it
    const edge = fx > 0 ? cab[2] : fx < 0 ? cab[0] : fz > 0 ? cab[3] : cab[1];
    const dx = fx ? edge + fx * gap / 2 : cx, dz = fz ? edge + fz * gap / 2 : cz;
    const doorway = fx ? [Math.min(edge, edge + fx * (gap + 0.05)), cz - dw / 2, Math.max(edge, edge + fx * (gap + 0.05)), cz + dw / 2]
      : [cx - dw / 2, Math.min(edge, edge + fz * (gap + 0.05)), cx + dw / 2, Math.max(edge, edge + fz * (gap + 0.05))];
    const levels = (l.levels || [0]).map(v => v | 0).filter(has).sort((a, b) => a - b);
    const id = l.id || `lift${i + 1}`;
    for (const lv of levels) obstacles.push({ type: 'liftdoor', id: `${id}@${lv}`, lift: id, x: dx, z: dz, w: dw, d: gap, rot: ROT[face], level: lv, label: l.label, auto: true });
    return { id, label: l.label || 'Elevator', cab, face, rot: ROT[face], door: dw, doorway, doorAt: [dx, dz], levels, at: levels.includes(l.at) ? l.at : levels[levels.length - 1], speed: l.speed ?? 1.2 };
  }).filter(l => l.levels.length) : [];
  // What each floor's people can stand on: its walk rectangles, the stairs that start or end on it, and the cars and
  // doorways of the elevators that serve it.
  for (const f of floors) {
    f.area = [...f.walk, ...stairs.filter(s => s.top === f.level || s.bottom === f.level).map(s => s.rect),
      ...lifts.filter(l => l.levels.includes(f.level)).flatMap(l => [l.cab, l.doorway])];
  }
  // Each landing door's call panel goes on the wall beside it (see callPanelSpot).
  for (const o of obstacles) if (o.type === 'liftdoor') {
    const f = floors.find(f => f.level === (o.level || 0)), spot = f && callPanelSpot(o, [...f.area, ...f.voids]);
    if (spot) o.btn = spot;
  }
  obstacles = obstacles.map(normObstacle);

  let x0 = Infinity, z0 = Infinity, x1 = -Infinity, z1 = -Infinity;
  for (const f of floors) for (const r of [...f.area, ...f.voids]) { x0 = Math.min(x0, r[0]); z0 = Math.min(z0, r[1]); x1 = Math.max(x1, r[2]); z1 = Math.max(z1, r[3]); }
  const lights = preset === 'custom' ? (outdoor ? OUTDOOR_LIGHTS : INDOOR_LIGHTS) : P.lighting;
  const lighting = lights.includes(spec.lighting) ? spec.lighting : lights[0];
  return {
    preset, label: P.label, outdoor, floor: spec.floor || (preset === 'custom' && outdoor ? 'paving' : P.floor), lighting, ceiling,
    walk, obstacles, dressing, bounds: [x0, z0, x1, z1], occ, storey, floors, stairs, lifts,
  };
}

// Where an elevator landing door's call panel goes, in the door's own frame (front +z, towards the landing): on the
// wall beside the door, flush with the landing's wall face, on the side with more wall (outside the door's jambs).
// open: the rectangles of the door's floor that walls are drawn around (its area and voids).
// Returns [x, z], or null when there is no wall beside the door (props.js then keeps its default spot).
function callPanelSpot(o, open) {
  const a = (o.rot || 0) * Math.PI / 180, c = Math.cos(a), s = Math.sin(a);
  // the walls render.js draws round them (_walls: WALL_T thick outside each boundary segment, posts on convex corners)
  const T = WALL_T, boxes = [];
  for (const g of boundary(open)) {
    const lo = Math.min(g.c, g.c + g.side * T), hi = Math.max(g.c, g.c + g.side * T);
    boxes.push(g.o === 'h' ? [g.a, lo, g.b, hi] : [lo, g.a, hi, g.b]);
    for (const [end, dir] of [[g.a, -1], [g.b, 1]]) {
      const px = g.o === 'h' ? end + dir * 0.05 : g.c + g.side * 0.05, pz = g.o === 'h' ? g.c + g.side * 0.05 : end + dir * 0.05;
      if (inRects(open, px, pz)) continue;
      const ex = [Math.min(end, end + dir * T), Math.max(end, end + dir * T)];
      boxes.push(g.o === 'h' ? [ex[0], lo, ex[1], hi] : [lo, ex[0], hi, ex[1]]);
    }
  }
  const free = (lx, lz) => {   // (lx, lz) in the door's frame is neither wall nor beyond the walls (as three.js rotation.y)
    const x = o.x + lx * c + lz * s, z = o.z - lx * s + lz * c;
    return inRects(open, x, z) && !boxes.some(b => x >= b[0] && x <= b[2] && z >= b[1] && z <= b[3]);
  };
  let best = null;
  for (const side of [1, -1]) {
    let face = null;   // the landing's wall face: the first walkable point in front of the car, beside the door
    for (let lz = -o.d / 2 + 0.02; lz <= o.d / 2 + 0.6; lz += 0.01) if (free(side * (o.w / 2 + 0.15), lz)) { face = lz; break; }
    if (face == null) continue;
    let pier = 0;      // how much wall there is beside the jamb, just behind the face
    while (pier < 0.8 && !free(side * (o.w / 2 + 0.1 + pier), face - 0.03)) pier += 0.02;
    if (!best || pier > best.pier) best = { side, face, pier };
  }
  if (!best || best.pier < 0.14) return null;
  return [+(best.side * (o.w / 2 + 0.1 + Math.min(0.3, best.pier / 2))).toFixed(3), +(best.face - 0.005).toFixed(3)];   // (the face is within the last 1 cm step)
}

// Fill in an obstacle's shape and size from its type; unknown types become pillars. custom marks obstacles that come
// from the scenario rather than from the preset.
export function normObstacle(o) {
  const T = OBSTACLE_TYPES[o.type] || OBSTACLE_TYPES.pillar;
  const n = { type: o.type in OBSTACLE_TYPES ? o.type : 'pillar', x: +o.x || 0, z: +o.z || 0, shape: T.shape, custom: !!o.custom };
  if (T.shape === 'circle') n.r = o.r ?? T.r;
  else if (T.shape === 'box') { n.w = o.w ?? T.w; n.d = o.d ?? T.d; n.rot = o.rot ?? 0; }
  else { n.w = n.d = 0; n.rot = o.rot ?? 0; }
  if (o.label != null) n.label = String(o.label);
  if (o.down) n.down = true;
  // the floor it stands on (or floors, for stair rails), and the extras of doors, glass and elevator landing doors
  if (o.level) n.level = o.level | 0;
  if (o.levels) n.levels = o.levels;
  if (o.type === 'door' || o.type === 'liftdoor') n.id = String(o.id ?? o.label ?? `door_${n.x}_${n.z}`);
  for (const k of ['h', 'double', 'style', 'lift', 'auto', 'fixed', 'leaf', 'swing', 'hinge', 'partial', 'btn']) if (o[k] != null) n[k] = o[k];
  if (o.type === 'door') n.open = doorOpening(n, o.open ?? false);
  if (o.type === 'liftdoor') n.open = !!o.open;
  return n;
}

// Doors. o.open is how far a door is open: 0 shut, 1 wide open, in between part open (its leaves at that fraction of
// DOOR_SWING). doorOpening turns a requested state into that number: true / 'open' / 'full', false / 'close',
// 'partial' (the door's own `partial`, default 0.5), a number from 0 to 1, or a percentage ('60%', or a number above 1).
export const DOOR_SWING = Math.PI / 2 * 0.95;
export function doorOpening(o, v) {
  if (v === 'partial') return o.partial == null || o.partial === 'partial' ? 0.5 : doorOpening({}, o.partial);
  if (v === true || v === 'open' || v === 'full') return 1;
  if (v === false || v === 'close' || v === 'closed' || v == null) return 0;
  // a percentage: "60%" (or a number above 1, e.g. 60 from ROS, read as per cent)
  const pct = typeof v === 'string' && /%\s*$/.test(v), k = pct ? parseFloat(v) / 100 : +v;
  return Number.isFinite(k) ? Math.min(1, Math.max(0, k > 1 && !pct ? k / 100 : k)) : 0;
}
// The leaves of a door, in its own frame (front on +z, the doorway along x): { side: -1 hinged at the -x jamb, 1 at
// the +x jamb; w: width; fixed: it never opens }. Left and right are as seen from the front: -x is left.
//   single door: hinge 'left' (default) or 'right'.
//   double door: fixed 'left' or 'right' keeps that leaf shut (a door with one working leaf); leaf: the width of the
//   working leaf (default half the door), the fixed one filling the rest.
// swing 'back' (default) opens the leaves away from the front, 'front' towards it.
export function doorLeaves(o) {
  if (!o.double) return [{ side: o.hinge === 'right' ? 1 : -1, w: o.w, fixed: false }];
  const fx = o.fixed === 'left' || o.fixed === 'right' ? o.fixed : null;
  const work = fx && o.leaf ? Math.min(o.w - 0.2, Math.max(0.2, +o.leaf)) : o.w / 2, wl = fx === 'left' ? o.w - work : work;
  return [{ side: -1, w: wl, fixed: fx === 'left' }, { side: 1, w: o.w - wl, fixed: fx === 'right' }];
}
// What a door blocks at its opening, as boxes in the world: the whole door when shut; when part open, each working
// leaf as a board as thick as the door (at least 10 cm, for the 10 cm grids) turned about its hinge; fixed leaves always; nothing else when
// wide open (the leaves stand back against the wall). An elevator's landing door blocks while shut.
export function doorSolids(o) {
  if (o.type === 'liftdoor') return o.open ? [] : [o];
  const k = o.open; if (!k) return [o];
  const a = (o.rot || 0) * Math.PI / 180, c = Math.cos(a), s = Math.sin(a), zs = o.swing === 'front' ? 1 : -1, phi = k * DOOR_SWING;
  const box = (lx, lz, w, d, turn) => ({ type: 'door', shape: 'box', x: o.x + lx * c + lz * s, z: o.z - lx * s + lz * c, w, d, rot: (o.rot || 0) + turn * 180 / Math.PI, level: o.level, levels: o.levels });
  const out = [];
  for (const L of doorLeaves(o)) {
    const hx = L.side * o.w / 2;
    if (L.fixed) out.push(box(hx - L.side * L.w / 2, 0, L.w, o.d, 0));
    else if (k < 1) out.push(box(hx - L.side * Math.cos(phi) * L.w / 2, zs * Math.sin(phi) * L.w / 2, L.w, Math.max(0.1, o.d), L.side * zs * phi));
  }
  return out;
}

// True if obstacle o stands on floor `level` (level 0 when it gives none).
export const onLevel = (o, level) => o.levels ? o.levels.includes(level) : (o.level || 0) === level;
// The parts of an obstacle that block the way: the obstacle itself, or for doors what doorSolids gives at their
// opening (sim.js keeps door state in o.open).
export const solids = o => o.type === 'door' || o.type === 'liftdoor' ? doorSolids(o) : [o];
// The floor record of a level (env.floors), or the lowest when there is no such level.
export const floorOf = (env, level) => env.floors.find(f => f.level === level) || env.floors[0];

// Rectangles minus holes: the parts of each rectangle [x0, z0, x1, z1] outside every hole, as rectangles.
export function subtractRects(rects, holes) {
  let out = rects.map(r => [...r]);
  for (const h of holes) {
    const next = [];
    for (const r of out) {
      if (h[0] >= r[2] || h[2] <= r[0] || h[1] >= r[3] || h[3] <= r[1]) { next.push(r); continue; }
      if (h[1] > r[1]) next.push([r[0], r[1], r[2], h[1]]);
      if (h[3] < r[3]) next.push([r[0], h[3], r[2], r[3]]);
      const za = Math.max(r[1], h[1]), zb = Math.min(r[3], h[3]);
      if (h[0] > r[0]) next.push([r[0], za, h[0], zb]);
      if (h[2] < r[2]) next.push([h[2], za, r[2], zb]);
    }
    out = next.filter(r => r[2] - r[0] > 1e-3 && r[3] - r[1] > 1e-3);
  }
  return out;
}
// Where a point is on a flight of stairs s: t = 0 at the top end, 1 at the bottom end.
export function stairT(s, x, z) { return Math.min(1, Math.max(0, stairU(s, x, z) / s.len)); }
// Metres from the top end of flight s along its descent (negative before it, more than s.len past its bottom end).
export function stairU(s, x, z) {
  const [x0, z0, x1, z1] = s.rect, [dx, dz] = s.dir;
  return dx > 0 ? x - x0 : dx < 0 ? x1 - x : dz > 0 ? z - z0 : z1 - z;
}
// The steps of a flight: n steps of `rise` (about 17.5 cm) by `run` deep. Step i (0 at the top) spans
// [i * run, (i + 1) * run] along the descent, and its tread is (i + 1) * rise below the top floor; the last one is
// level with the bottom floor.
export function stairSteps(s) {
  const drop = s.yTop - s.yBot, n = Math.max(2, Math.round(drop / 0.175));
  return { n, rise: drop / n, run: s.len / n };
}
// Height of the tread of step i of flight s (the floors beyond its ends for i < 0 and i >= n).
export function stairTread(s, i) {
  const { n, rise } = stairSteps(s);
  return i < 0 ? s.yTop : i >= n - 1 ? s.yBot : s.yTop - (i + 1) * rise;
}

// True if (x, z) lies in any of the rectangles [x0, z0, x1, z1].
export function inRects(rects, x, z) {
  for (const r of rects) if (x >= r[0] && x <= r[2] && z >= r[1] && z <= r[3]) return true;
  return false;
}

// Boundary segments of a union of axis-aligned rectangles (coordinate compression), where render.js draws walls.
// Returns the wall segments around the walkable area: { o: 'h' (along x) | 'v' (along z), c: its fixed coordinate,
// a..b: its extent, side: which side is walkable }. The coordinates of all rectangle edges split the plane into
// cells; a wall runs wherever a walkable cell borders a non-walkable one, and runs on the same line are merged.
export function boundary(walk) {
  const xs = [...new Set(walk.flatMap(r => [r[0], r[2]]))].sort((a, b) => a - b);
  const zs = [...new Set(walk.flatMap(r => [r[1], r[3]]))].sort((a, b) => a - b);
  const W = (i, j) => i >= 0 && j >= 0 && i < xs.length - 1 && j < zs.length - 1 && inRects(walk, (xs[i] + xs[i + 1]) / 2, (zs[j] + zs[j + 1]) / 2);
  const segs = [];
  for (let j = 0; j < zs.length; j++) {
    let run = null;
    for (let i = 0; i < xs.length - 1; i++) {
      const a = W(i, j - 1), b = W(i, j), side = a && !b ? 1 : !a && b ? -1 : 0;
      if (side && run && run.side === side && run.b === xs[i]) run.b = xs[i + 1];
      else { if (run) segs.push(run); run = side ? { o: 'h', c: zs[j], a: xs[i], b: xs[i + 1], side } : null; }
    }
    if (run) segs.push(run);
  }
  for (let i = 0; i < xs.length; i++) {
    let run = null;
    for (let j = 0; j < zs.length - 1; j++) {
      const a = W(i - 1, j), b = W(i, j), side = a && !b ? 1 : !a && b ? -1 : 0;
      if (side && run && run.side === side && run.b === zs[j]) run.b = zs[j + 1];
      else { if (run) segs.push(run); run = side ? { o: 'v', c: xs[i], a: zs[j], b: zs[j + 1], side } : null; }
    }
    if (run) segs.push(run);
  }
  return segs;
}

// Signed distance-ish test: is point inside obstacle footprint (inflated by pad)?
export function inObstacle(o, x, z, pad = 0) {
  if (o.shape === 'none') return false;
  if (o.shape === 'circle') return Math.hypot(x - o.x, z - o.z) < o.r + pad;
  // inverse of three.js rotation.y = rot (degrees)
  const a = (o.rot || 0) * Math.PI / 180, c = Math.cos(a), s = Math.sin(a);
  const dx = x - o.x, dz = z - o.z, lx = dx * c - dz * s, lz = dx * s + dz * c;
  return Math.abs(lx) < o.w / 2 + pad && Math.abs(lz) < o.d / 2 + pad;
}

// Where people can sit on a piece of furniture: chairs at desk pods and tables, places along benches. props.js draws
// the chairs from the same spots, and the renderer fits each sitter onto the seat (seatY) and keeps their hands above
// the work surface in front of them (front: its height `top`, and the distance `edge` from the seat to its near edge;
// a round table also has its radius `round`).
export const SEAT_Y = { chair: 0.5, bench: 0.47 };   // seat top above the floor (m)
// Furniture dimensions (m). They match the desk and table models drawn in props.js, so seated hands rest on them.
const DESK_TOP = 0.7575, DESK_DEPTH = 0.75, TABLE_TOP = 0.76, TABLE_GAP = 0.21;  // gap: seat to the near edge
// [x, z, yaw, kind, front] in the furniture's own frame
export function seatSpots(o) {
  // A desk pod: two desks back to back with two chairs on each side, facing the desks.
  if (o.type === 'desk') {
    const out = [], off = Math.min(o.d / 2 - 0.25, DESK_DEPTH + 0.3);
    for (const s of [-1, 1]) for (const x of [-o.w / 4, o.w / 4]) out.push([x, s * off, s > 0 ? Math.PI : 0, 'desk', { top: DESK_TOP, edge: off - DESK_DEPTH + 0.01, depth: DESK_DEPTH - 0.02, w: o.w / 2 }]);
    return out;
  }
  // A work desk: the desk at the back (-z), one chair in front of it facing the desk.
  if (o.type === 'workdesk') {
    const z = -o.d / 2 + DESK_DEPTH - 0.05 + 0.31;
    return [[0, z, Math.PI, 'desk', { top: DESK_TOP, edge: 0.31, depth: DESK_DEPTH - 0.07, w: o.w }]];
  }
  // A sofa: places along it, facing +z.
  if (o.type === 'sofa') {
    const n = Math.max(1, Math.floor(o.w / 0.7)), out = [];
    for (let i = 0; i < n; i++) out.push([(i - (n - 1) / 2) * 0.7, 0.05, 0, 'bench', null]);
    return out;
  }
  // A round table: three chairs around it, about 120 degrees apart.
  if (o.type === 'table') {
    const top = (o.r ?? 0.6) * 0.9, d = top + TABLE_GAP, out = [];
    for (let i = 0; i < 3; i++) { const a = i * 2.1 + 0.4; out.push([Math.sin(a) * d, Math.cos(a) * d, a + Math.PI, 'table', { top: TABLE_TOP, edge: TABLE_GAP, round: top }]); }
    return out;
  }
  // A bench: one place every 0.6 m along its length.
  if (o.type === 'bench') {
    const n = Math.max(1, Math.floor(o.w / 0.6)), out = [];
    for (let i = 0; i < n; i++) out.push([(i - (n - 1) / 2) * 0.6, 0.02, 0, 'bench', null]);
    return out;
  }
  return [];
}
// Seats in world coordinates: [{ x, z, yaw (rad, the way the sitter faces), kind, seatY, front }].
export function seatsOf(o) {
  const t = (o.rot || 0) * Math.PI / 180, c = Math.cos(t), sn = Math.sin(t);
  return seatSpots(o).map(([lx, lz, yaw, kind, front]) => ({ x: o.x + lx * c + lz * sn, z: o.z - lx * sn + lz * c, yaw: yaw + t, kind,
    seatY: kind === 'bench' ? SEAT_Y.bench : SEAT_Y.chair, front, level: o.level || 0 }));
}
