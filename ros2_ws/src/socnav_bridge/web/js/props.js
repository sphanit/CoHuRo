// Procedural props and robot models with PBR materials.
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { surfaceMaterial, boxUV } from './materials.js';
import { seatSpots } from './env.js';

// Shorthand for a plain PBR material.
const M = (color, roughness = 0.6, metalness = 0, extra = {}) => new THREE.MeshStandardMaterial({ color, roughness, metalness, ...extra });
// Shared materials for every prop, filled once by initMaterials (some need the textures in the assets folder).
export const MAT = {};
export function initMaterials(assets) {
  Object.assign(MAT, {
    steel: M(0x9aa3ab, 0.35, 0.9), darkMetal: M(0x2b2f33, 0.45, 0.8), black: M(0x151617, 0.6, 0.2), rubber: M(0x111111, 0.9, 0),
    white: M(0xf2f2f0, 0.35, 0), offwhite: M(0xdedbd4, 0.5, 0), concrete: surfaceMaterial('slab', assets, { color: 0xd8d6d0 }),
    stone: M(0xb9b2a6, 0.75, 0), granite: M(0x8d8c88, 0.7, 0),
    wood: surfaceMaterial('wood', assets, { color: 0xc89a6a, roughness: 0.6 }), woodDark: M(0x5a3d26, 0.55, 0),
    bark: surfaceMaterial('bark', assets, { color: 0x8a7a68 }), leaves: surfaceMaterial('foliage', assets, { color: 0xffffff, roughness: 0.85 }),
    soil: M(0x3a2c20, 1, 0), terracotta: M(0xa65b3a, 0.8, 0), ceramic: M(0xe8e4dc, 0.3, 0), cardboard: M(0xb48a5a, 0.9, 0),
    orange: M(0xe06a1b, 0.45, 0.4), blue: M(0x1f4f8f, 0.45, 0.5), yellow: M(0xe8b923, 0.6, 0),
    glass: new THREE.MeshPhysicalMaterial({ color: 0xcfe3ea, roughness: 0.05, metalness: 0, transmission: 0.0, transparent: true, opacity: 0.25 }),
    screen: M(0x0a0d12, 0.25, 0.3, { emissive: 0x4a8ad8, emissiveIntensity: 0.6 }),
    lampGlow: M(0xffffff, 0.3, 0, { emissive: 0xfff1d6, emissiveIntensity: 0 }),
    fabric: M(0x3d4a5c, 0.95, 0), fabricRed: M(0x8c2f2f, 0.95, 0), belt: M(0x1d3c7a, 0.7, 0),
  });
}

// A mesh at (x, y, z) that casts and receives shadows.
const mesh = (geo, mat, x = 0, y = 0, z = 0) => { const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); m.castShadow = true; m.receiveShadow = true; return m; };
// Seeded generator, so trees, plants and shelf contents look the same on every load.
const rnd = (() => { let s = 99; return () => { s = (s * 16807) % 2147483647; return (s - 1) / 2147483646; }; })();

// A lumpy sphere (icosphere with its vertices pushed in and out by a sine pattern): foliage clumps.
function blob(r, detail, amp) {
  const g = new THREE.IcosahedronGeometry(r, detail), p = g.attributes.position, v = new THREE.Vector3();
  const k1 = rnd() * 10, k2 = rnd() * 10;
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i);
    const n = Math.sin(v.x * 3.1 + k1) * Math.cos(v.y * 2.7 + k2) * Math.sin(v.z * 3.7) + 0.5 * Math.sin(v.x * 7 + v.z * 5 + k2);
    v.multiplyScalar(1 + amp * n); p.setXYZ(i, v.x, v.y, v.z);
  }
  g.computeVertexNormals(); return g;
}

// Trunk, three branches, nine foliage clumps and a grate at its foot. About 5 m tall.
function tree() {
  const g = new THREE.Group();
  const trunk = mesh(new THREE.CylinderGeometry(0.13, 0.22, 3.2, 12), MAT.bark, 0, 1.6, 0); g.add(trunk);
  for (let i = 0; i < 3; i++) { const b = mesh(new THREE.CylinderGeometry(0.05, 0.09, 1.4, 6), MAT.bark); b.position.set(0, 2.8, 0); b.rotation.set(0.7, i * 2.1, 0); b.translateY(0.5); g.add(b); }
  for (let i = 0; i < 9; i++) {
    const r = 0.8 + rnd() * 0.7, a = rnd() * Math.PI * 2, d = i === 0 ? 0 : 0.6 + rnd() * 0.9;
    const c = mesh(blob(r, 3, 0.12), MAT.leaves, Math.cos(a) * d, 3.6 + rnd() * 1.4 - (d > 1 ? 0.3 : 0), Math.sin(a) * d);
    c.scale.y = 0.8; g.add(c);
  }
  const grate = mesh(new THREE.CylinderGeometry(0.6, 0.6, 0.03, 24), MAT.darkMetal, 0, 0.015, 0); g.add(grate);
  return g;
}
// Potted plant: a pot of radius ~r with a few foliage clumps.
function plant(r) {
  const g = new THREE.Group();
  g.add(mesh(new THREE.CylinderGeometry(r * 0.85, r * 0.65, 0.55, 20), MAT.ceramic, 0, 0.275, 0));
  g.add(mesh(new THREE.CylinderGeometry(r * 0.8, r * 0.8, 0.04, 20), MAT.soil, 0, 0.53, 0));
  for (let i = 0; i < 5; i++) { const a = i * 1.3, c = mesh(blob(0.22 + rnd() * 0.12, 2, 0.2), MAT.leaves, Math.cos(a) * 0.12, 0.85 + rnd() * 0.45, Math.sin(a) * 0.12); g.add(c); }
  return g;
}
// Slatted wooden bench with a backrest on its -z side (sitters face +z) and metal legs.
function bench(w, d) {
  const g = new THREE.Group();
  for (let i = 0; i < 4; i++) g.add(mesh(new THREE.BoxGeometry(w, 0.04, d / 4 - 0.03), MAT.wood, 0, 0.45, -d / 2 + d / 8 + i * d / 4));
  for (let i = 0; i < 3; i++) g.add(mesh(new THREE.BoxGeometry(w * 0.98, 0.09, 0.035), MAT.wood, 0, 0.62 + i * 0.12, -d / 2 + 0.03));
  for (const x of [-w / 2 + 0.15, w / 2 - 0.15]) { g.add(mesh(new THREE.BoxGeometry(0.06, 0.45, d * 0.9), MAT.darkMetal, x, 0.22, 0)); g.add(mesh(new THREE.BoxGeometry(0.05, 0.45, 0.05), MAT.darkMetal, x, 0.7, -d / 2 + 0.03)); }
  return g;
}
function planter(w, d) {
  const g = new THREE.Group();
  g.add(mesh(boxUV(w, 0.6, d, 2), MAT.concrete, 0, 0.3, 0));
  g.add(mesh(new THREE.BoxGeometry(w - 0.12, 0.05, d - 0.12), MAT.soil, 0, 0.58, 0));
  const n = Math.round(w / 0.5);
  for (let i = 0; i < n; i++) g.add(mesh(blob(0.32, 2, 0.18), MAT.leaves, -w / 2 + 0.3 + i * (w - 0.6) / Math.max(1, n - 1), 0.85, (rnd() - 0.5) * d * 0.4));
  return g;
}
function table(r) {
  const g = new THREE.Group();
  g.add(mesh(new THREE.CylinderGeometry(r * 0.9, r * 0.9, 0.04, 32), MAT.white, 0, 0.74, 0));
  g.add(mesh(new THREE.CylinderGeometry(0.04, 0.04, 0.72, 10), MAT.steel, 0, 0.36, 0));
  g.add(mesh(new THREE.CylinderGeometry(0.28, 0.3, 0.02, 24), MAT.steel, 0, 0.01, 0));
  return g;
}
export function makeChair() { return chair(0, 0, 0); }  // for someone sitting where there is no furniture
// Office chair at (x, z), facing rot; the seat top is at SEAT_Y.chair (env.js).
function chair(x, z, rot) {
  const g = new THREE.Group(); g.position.set(x, 0, z); g.rotation.y = rot;
  g.add(mesh(new THREE.BoxGeometry(0.46, 0.08, 0.46), MAT.fabric, 0, 0.46, 0));
  g.add(mesh(new THREE.BoxGeometry(0.44, 0.5, 0.06), MAT.fabric, 0, 0.78, -0.21));
  g.add(mesh(new THREE.CylinderGeometry(0.03, 0.03, 0.4, 8), MAT.steel, 0, 0.22, 0));
  g.add(mesh(new THREE.CylinderGeometry(0.26, 0.26, 0.03, 5), MAT.black, 0, 0.03, 0));
  return g;
}
function deskPod(w) {
  // two rows of desks back to back (the chairs, inside the footprint so people walk around them, are added from seatSpots)
  const g = new THREE.Group(), dd = 0.75;
  for (const s of [-1, 1]) {
    g.add(mesh(new THREE.BoxGeometry(w, 0.035, dd - 0.02), MAT.offwhite, 0, 0.74, s * dd / 2));
    for (const x of [-w / 2 + 0.05, w / 2 - 0.05]) g.add(mesh(new THREE.BoxGeometry(0.05, 0.72, dd - 0.1), MAT.steel, x, 0.36, s * dd / 2));
    for (const x of [-w / 4, w / 4]) {
      const mon = mesh(new THREE.BoxGeometry(0.62, 0.38, 0.03), MAT.black, x, 1.08, s * 0.12); g.add(mon);
      const scr = mesh(new THREE.PlaneGeometry(0.58, 0.34), MAT.screen, x, 1.08, s * 0.12 + s * 0.017); scr.rotation.y = s > 0 ? 0 : Math.PI; g.add(scr);
      g.add(mesh(new THREE.BoxGeometry(0.05, 0.3, 0.05), MAT.black, x, 0.88, s * 0.1));
    }
  }
  g.add(mesh(new THREE.BoxGeometry(w * 0.95, 0.35, 0.02), MAT.fabric, 0, 0.92, 0));
  return g;
}
// Warehouse pallet racking: blue uprights, orange beams, four levels with randomly placed boxes.
function shelf(w, d) {
  const g = new THREE.Group(), H = 3.6, levels = [0.15, 1.3, 2.45, 3.5];
  const n = Math.max(2, Math.round(w / 2.7) + 1);
  for (let i = 0; i < n; i++) for (const z of [-d / 2 + 0.05, d / 2 - 0.05]) g.add(mesh(new THREE.BoxGeometry(0.08, H, 0.08), MAT.blue, -w / 2 + 0.04 + i * (w - 0.08) / (n - 1), H / 2, z));
  for (const y of levels) {
    for (const z of [-d / 2 + 0.05, d / 2 - 0.05]) g.add(mesh(new THREE.BoxGeometry(w, 0.12, 0.06), MAT.orange, 0, y, z));
    g.add(mesh(new THREE.BoxGeometry(w - 0.1, 0.03, d - 0.1), MAT.darkMetal, 0, y + 0.06, 0));
    if (y < 3) for (let x = -w / 2 + 0.6; x < w / 2 - 0.5; x += 1.2 + rnd() * 0.3) {
      if (rnd() < 0.2) continue;
      const bw = 0.8 + rnd() * 0.3, bh = 0.5 + rnd() * 0.45;
      g.add(mesh(new THREE.BoxGeometry(bw, bh, d - 0.3), rnd() < 0.8 ? MAT.cardboard : MAT.white, x, y + 0.08 + bh / 2, 0));
    }
  }
  return g;
}
// A pallet with a wrapped load.
function crate(w, d) {
  const g = new THREE.Group();
  g.add(mesh(new THREE.BoxGeometry(w, 0.14, d), MAT.woodDark, 0, 0.07, 0));
  const h = 0.6 + rnd() * 0.6;
  g.add(mesh(new THREE.BoxGeometry(w * 0.95, h, d * 0.95), MAT.cardboard, 0, 0.14 + h / 2, 0));
  g.add(mesh(new THREE.BoxGeometry(w * 0.96, 0.05, d * 0.96), MAT.glass, 0, 0.14 + h * 0.5, 0));
  return g;
}
// Ticket counter with a stone top, a glass screen and three tilted displays.
function counter(w, d) {
  const g = new THREE.Group();
  g.add(mesh(boxUV(w, 1.05, d, 1.5), MAT.woodDark, 0, 0.525, 0));
  g.add(mesh(new THREE.BoxGeometry(w + 0.06, 0.04, d + 0.08), MAT.stone, 0, 1.07, 0));
  g.add(mesh(new THREE.BoxGeometry(w, 0.9, 0.012), MAT.glass, 0, 1.55, 0.1));
  for (const x of [-w / 3, 0, w / 3]) { const s = mesh(new THREE.BoxGeometry(0.4, 0.3, 0.03), MAT.screen, x, 1.25, -0.1); s.rotation.x = -0.3; g.add(s); }
  return g;
}
// Information kiosk: a pillar with a screen on each side.
function kiosk(r) {
  const g = new THREE.Group();
  g.add(mesh(new THREE.CylinderGeometry(r, r, 0.1, 24), MAT.darkMetal, 0, 0.05, 0));
  g.add(mesh(new RoundedBoxGeometry(0.7, 1.9, 0.25, 4, 0.05), MAT.darkMetal, 0, 1.05, 0));
  for (const s of [-1, 1]) { const sc = mesh(new THREE.PlaneGeometry(0.58, 1.1), MAT.screen, 0, 1.25, s * 0.128); if (s < 0) sc.rotation.y = Math.PI; g.add(sc); }
  return g;
}
// Street lamp. userData.lightAt: where the renderer adds a point light at night.
export function lamp(night) {
  const g = new THREE.Group();
  g.add(mesh(new THREE.CylinderGeometry(0.07, 0.1, 4.2, 12), MAT.darkMetal, 0, 2.1, 0));
  g.add(mesh(new THREE.CylinderGeometry(0.16, 0.16, 0.5, 12), MAT.darkMetal, 0, 0.25, 0));
  const head = mesh(new THREE.CylinderGeometry(0.32, 0.18, 0.18, 20), MAT.darkMetal, 0, 4.25, 0); g.add(head);
  const glow = new THREE.Mesh(new THREE.CylinderGeometry(0.25, 0.25, 0.02, 20), MAT.lampGlow); glow.position.y = 4.15; g.add(glow);
  g.userData.lightAt = new THREE.Vector3(0, 4.0, 0);
  return g;
}
function bin() {
  const g = new THREE.Group();
  g.add(mesh(new THREE.CylinderGeometry(0.24, 0.22, 0.9, 20, 1, true), MAT.darkMetal, 0, 0.45, 0));
  g.add(mesh(new THREE.CylinderGeometry(0.26, 0.26, 0.06, 20), MAT.steel, 0, 0.92, 0));
  return g;
}
// Fabric office partition (obstacle type 'wall').
function partition(w, d) {
  const g = new THREE.Group();
  g.add(mesh(new THREE.BoxGeometry(w, 1.6, d), MAT.fabric, 0, 0.8, 0));
  g.add(mesh(new THREE.BoxGeometry(w + 0.02, 0.04, d + 0.02), MAT.steel, 0, 1.62, 0));
  return g;
}
// Two posts with a belt between them (queue barrier).
function barrier(w) {
  const g = new THREE.Group();
  for (const x of [-w / 2, w / 2]) { g.add(mesh(new THREE.CylinderGeometry(0.03, 0.03, 0.95, 10), MAT.steel, x, 0.475, 0)); g.add(mesh(new THREE.CylinderGeometry(0.17, 0.17, 0.03, 20), MAT.steel, x, 0.015, 0)); }
  g.add(mesh(new THREE.BoxGeometry(w, 0.05, 0.01), MAT.belt, 0, 0.9, 0));
  return g;
}

// The 3D model of a normalised obstacle (env.js normObstacle), placed and rotated like its footprint. Tables and desk
// pods get their chairs at the same spots people sit on (seatSpots). userData.obstacle lets clicks find the obstacle.
export function makeObstacle(o, night) {
  let g;
  switch (o.type) {
    case 'pillar': g = new THREE.Group(); g.add(mesh(new THREE.CylinderGeometry(o.r, o.r, 9, 32), MAT.stone, 0, 4.5, 0)); g.add(mesh(new THREE.CylinderGeometry(o.r + 0.06, o.r + 0.08, 0.25, 32), MAT.granite, 0, 0.125, 0)); break;
    case 'column': g = new THREE.Group(); g.add(mesh(boxUV(o.w, 9, o.d, 2), MAT.stone, 0, 4.5, 0)); g.add(mesh(new THREE.BoxGeometry(o.w + 0.1, 0.25, o.d + 0.1), MAT.granite, 0, 0.125, 0)); break;
    case 'tree': g = tree(); break;
    case 'plant': g = plant(o.r); break;
    case 'bench': g = bench(o.w, o.d); break;
    case 'planter': g = planter(o.w, o.d); break;
    case 'table': g = table(o.r); for (const [x, z, yaw] of seatSpots(o)) g.add(chair(x, z, yaw)); break;
    case 'desk': g = deskPod(o.w); for (const [x, z, yaw] of seatSpots(o)) g.add(chair(x, z, yaw)); break;
    case 'shelf': g = shelf(o.w, o.d); break;
    case 'crate': g = crate(o.w, o.d); break;
    case 'counter': g = counter(o.w, o.d); break;
    case 'kiosk': g = kiosk(o.r); break;
    case 'lamp': g = lamp(night); break;
    case 'bin': g = bin(); break;
    case 'wall': g = partition(o.w, o.d); break;
    case 'barrier': g = barrier(o.w); break;
    default: g = new THREE.Group(); g.add(mesh(new THREE.CylinderGeometry(0.3, 0.3, 1, 16), MAT.stone, 0, 0.5, 0));
  }
  g.position.set(o.x, 0, o.z);
  g.rotation.y = (o.rot || 0) * Math.PI / 180;
  g.userData.obstacle = o;
  return g;
}

// ---------------- robots ----------------
// The service robot's screen face: two eyes and a smile, glowing cyan.
function faceTexture() {
  const c = document.createElement('canvas'); c.width = 256; c.height = 160; const g = c.getContext('2d');
  g.fillStyle = '#05080c'; g.fillRect(0, 0, 256, 160);
  g.fillStyle = '#7fe0ff'; g.shadowColor = '#7fe0ff'; g.shadowBlur = 14;
  for (const x of [88, 168]) { g.beginPath(); g.ellipse(x, 72, 16, 22, 0, 0, Math.PI * 2); g.fill(); }
  g.lineWidth = 6; g.strokeStyle = '#7fe0ff'; g.beginPath(); g.arc(128, 98, 26, 0.2 * Math.PI, 0.8 * Math.PI); g.stroke();
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}
let FACE = null;

// The procedural models of the built-in robot types (the humanoid is a character avatar instead, see render.js).
// userData exposes the parts the renderer animates: led (status light: cyan moving, amber waiting, red someone too
// close, green done, violet talking; it pulses with the robot's voice), wheels (spun with the distance driven),
// flag (delivery), head (service: turns towards nearby people) and lidar (base: spins).
export function makeRobot(type, color = 0xf3f3f1) {
  const g = new THREE.Group(), body = M(color, 0.32, 0.05), trim = M(0x2a2e33, 0.5, 0.6);
  const led = M(0x00d0ff, 0.3, 0, { emissive: 0x00d0ff, emissiveIntensity: 2.5 });
  g.userData.led = led; g.userData.wheels = [];
  if (type === 'delivery') {
    g.add(mesh(new RoundedBoxGeometry(0.62, 0.42, 0.72, 5, 0.08), body, 0, 0.42, 0));
    g.add(mesh(new RoundedBoxGeometry(0.6, 0.08, 0.7, 4, 0.04), trim, 0, 0.66, 0));
    g.add(mesh(new THREE.BoxGeometry(0.5, 0.025, 0.02), led, 0, 0.5, 0.362));
    g.add(mesh(new THREE.SphereGeometry(0.035, 12, 8), M(0x050505, 0.1, 0.5), 0, 0.42, 0.365));
    for (const x of [-0.33, 0.33]) for (const z of [-0.25, 0, 0.25]) {
      const w = mesh(new THREE.CylinderGeometry(0.12, 0.12, 0.08, 20), MAT.rubber, x, 0.12, z); w.rotation.z = Math.PI / 2; g.add(w); g.userData.wheels.push(w);
      const hub = mesh(new THREE.CylinderGeometry(0.06, 0.06, 0.085, 12), MAT.steel, x, 0.12, z); hub.rotation.z = Math.PI / 2; g.add(hub);
    }
    g.add(mesh(new THREE.CylinderGeometry(0.008, 0.008, 1.1, 6), MAT.steel, -0.22, 1.2, -0.3));
    const flag = new THREE.Mesh(new THREE.PlaneGeometry(0.22, 0.14), M(0xff6a13, 0.6, 0, { side: THREE.DoubleSide, emissive: 0x661a00, emissiveIntensity: 0.3 }));
    flag.position.set(-0.11, 1.68, -0.3); g.add(flag); g.userData.flag = flag;
  } else if (type === 'service') {
    const prof = [];
    for (let i = 0; i <= 12; i++) { const t = i / 12; prof.push(new THREE.Vector2(0.3 - 0.1 * t * t, 0.12 + t * 0.95)); }
    prof.push(new THREE.Vector2(0, 1.07));
    g.add(mesh(new THREE.CylinderGeometry(0.33, 0.33, 0.14, 40), trim, 0, 0.07, 0));
    g.add(mesh(new THREE.LatheGeometry(prof, 48), body, 0, 0, 0));
    const ring = mesh(new THREE.TorusGeometry(0.31, 0.012, 8, 48), led, 0, 0.16, 0); ring.rotation.x = Math.PI / 2; g.add(ring);
    g.add(mesh(new THREE.CylinderGeometry(0.25, 0.25, 0.03, 32), trim, 0, 0.75, 0.03));
    const head = new THREE.Group(); head.position.y = 1.22; g.add(head);
    head.add(mesh(new RoundedBoxGeometry(0.42, 0.3, 0.24, 5, 0.07), body, 0, 0, 0));
    FACE ??= faceTexture();
    const face = new THREE.Mesh(new THREE.PlaneGeometry(0.34, 0.21), M(0x000000, 0.2, 0, { emissive: 0xffffff, emissiveMap: FACE, emissiveIntensity: 1.4 }));
    face.position.z = 0.121; head.add(face);
    g.add(mesh(new THREE.CylinderGeometry(0.05, 0.06, 0.12, 12), trim, 0, 1.06, 0));
    g.userData.head = head;
  } else if (type === 'base') {
    for (const [y, r] of [[0.1, 0.22], [0.22, 0.21], [0.33, 0.21]]) g.add(mesh(new THREE.CylinderGeometry(r, r, 0.015, 36), M(0x1b1d20, 0.5, 0.3), 0, y, 0));
    for (let i = 0; i < 6; i++) { const a = i / 6 * Math.PI * 2; g.add(mesh(new THREE.CylinderGeometry(0.008, 0.008, 0.23, 6), MAT.steel, Math.cos(a) * 0.17, 0.22, Math.sin(a) * 0.17)); }
    g.add(mesh(new THREE.CylinderGeometry(0.215, 0.215, 0.07, 36), body, 0, 0.06, 0));
    g.add(mesh(new THREE.BoxGeometry(0.16, 0.12, 0.14), M(0x222222, 0.4, 0.5), 0, 0.17, 0));
    const lid = mesh(new THREE.CylinderGeometry(0.05, 0.055, 0.05, 20), M(0x111, 0.3, 0.6), 0, 0.37, -0.05); g.add(lid); g.userData.lidar = lid;
    g.add(mesh(new THREE.BoxGeometry(0.1, 0.03, 0.03), led, 0, 0.11, 0.21));
    for (const x of [-0.2, 0.2]) { const w = mesh(new THREE.CylinderGeometry(0.035, 0.035, 0.025, 16), MAT.rubber, x, 0.035, 0); w.rotation.z = Math.PI / 2; g.add(w); g.userData.wheels.push(w); }
  }
  return g;
}
