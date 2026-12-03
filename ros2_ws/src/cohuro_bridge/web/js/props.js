// Procedural props and robot models with PBR materials.
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { surfaceMaterial, boxUV } from './materials.js';
import { seatSpots, stairSteps, doorLeaves, DOOR_SWING, WALL_T } from './env.js';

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
    glass: new THREE.MeshPhysicalMaterial({ color: 0xcfe3ea, roughness: 0.05, metalness: 0, transmission: 0.0, transparent: true, opacity: 0.25, depthWrite: false }),
    // Glass door leaves: smoked glass, darker than the glass walls, so a shut door reads as shut in camera images.
    doorGlass: new THREE.MeshPhysicalMaterial({ color: 0x2e3a42, roughness: 0.05, metalness: 0, transparent: true, opacity: 0.7, depthWrite: false }),
    doorBand: M(0x3d3d3d, 0.6, 0),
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
// Height of the full-height props (glass walls, elevator fronts, doors): the ceiling of the built-in indoor places.
const STOREY = 2.8;
// A text plate (room number, "WC", "Lab"): dark text on a light plate, or light on dark. Cached per text.
const PLATES = new Map();
function plateMaterial(text) {
  if (!PLATES.has(text)) {
    const c = document.createElement('canvas'); c.width = 512; c.height = 160; const g = c.getContext('2d');
    g.fillStyle = '#f4f2ec'; g.fillRect(0, 0, 512, 160); g.fillStyle = '#1f4f8f'; g.fillRect(0, 0, 18, 160);
    g.fillStyle = '#1d2228'; g.textAlign = 'center'; g.textBaseline = 'middle';
    let size = 96; g.font = `600 ${size}px system-ui, sans-serif`;
    while (g.measureText(text).width > 450 && size > 30) { size -= 6; g.font = `600 ${size}px system-ui, sans-serif`; }
    g.fillText(text, 265, 84);
    const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4;
    PLATES.set(text, new THREE.MeshStandardMaterial({ map: t, roughness: 0.5 }));
  }
  return PLATES.get(text);
}
// A sign plate facing +z, its width set by the text length, centred at height y.
function plate(text, y = 2.2) {
  const w = Math.min(1.2, 0.34 + 0.07 * text.length), p = mesh(new THREE.BoxGeometry(w, w * 160 / 512, 0.015), [MAT.offwhite, MAT.offwhite, MAT.offwhite, MAT.offwhite, plateMaterial(text), MAT.offwhite], 0, y, 0.01);
  p.castShadow = false; return p;
}
// Full-height glass partition: clear panes between aluminium tracks and mullions, with a frosted band at eye height
// (as on real glass walls, so people see them). h: a lower height, for a glass balustrade (a handrail on top, no band).
function glassWall(w, d, h) {
  const g = new THREE.Group(), H = h || STOREY, alu = MAT.steel;
  if (h && h < 2) {
    g.add(new THREE.Mesh(new THREE.BoxGeometry(w, H, Math.min(d, 0.02)), MAT.glass).translateY(H / 2));
    g.add(mesh(new THREE.BoxGeometry(w, 0.05, 0.06), alu, 0, H, 0));
    const n = Math.max(1, Math.round(w / 1.5));
    for (let i = 0; i <= n; i++) g.add(mesh(new THREE.BoxGeometry(0.04, H, 0.04), alu, -w / 2 + 0.02 + i * (w - 0.04) / n, H / 2, 0));
    return g;
  }
  const pane = new THREE.Mesh(new THREE.BoxGeometry(w, H - 0.1, Math.min(d, 0.02)), MAT.glass); pane.position.y = H / 2; g.add(pane);
  MAT.frost ??= new THREE.MeshStandardMaterial({ color: 0xf4f6f7, roughness: 0.6, transparent: true, opacity: 0.55, depthWrite: false });
  for (const y of [1.05, 1.5]) g.add(new THREE.Mesh(new THREE.BoxGeometry(w, 0.1, Math.min(d, 0.02) + 0.004), MAT.frost).translateY(y));
  for (const y of [0.025, H - 0.025]) g.add(mesh(new THREE.BoxGeometry(w, 0.05, d), alu, 0, y, 0));
  const n = Math.max(1, Math.round(w / 1.2));
  for (let i = 0; i <= n; i++) g.add(mesh(new THREE.BoxGeometry(0.04, H, d), alu, -w / 2 + 0.02 + i * (w - 0.04) / n, H / 2, 0));
  g.userData.tall = true;
  return g;
}
// Whiteboard on a wheeled stand, writing side facing +z.
function whiteboard(w, d) {
  const g = new THREE.Group(), bw = w - 0.1;
  g.add(mesh(new THREE.BoxGeometry(bw, 1.1, 0.03), MAT.white, 0, 1.35, 0));
  for (const [y, h] of [[1.91, 0.025], [0.79, 0.025]]) g.add(mesh(new THREE.BoxGeometry(bw + 0.04, h, 0.04), MAT.steel, 0, y, 0));
  g.add(mesh(new THREE.BoxGeometry(bw * 0.5, 0.025, 0.07), MAT.steel, 0, 0.79, 0.05));
  for (const x of [-w / 2 + 0.04, w / 2 - 0.04]) {
    g.add(mesh(new THREE.BoxGeometry(0.035, 1.85, 0.035), MAT.steel, x, 0.95, 0));
    g.add(mesh(new THREE.BoxGeometry(0.04, 0.04, d - 0.06), MAT.steel, x, 0.08, 0));
    for (const z of [-d / 2 + 0.05, d / 2 - 0.05]) g.add(mesh(new THREE.CylinderGeometry(0.035, 0.035, 0.04, 12).rotateZ(Math.PI / 2), MAT.black, x, 0.04, z));
  }
  return g;
}
// A flight of stairs rising along +z (to the floor above), with stringers and handrails; or, with down, a stairwell:
// treads that darken as they go down, behind a glass balustrade open at the +z end where the flight starts.
function stairs(w, d, down) {
  const g = new THREE.Group();
  if (down) {
    const n = Math.max(4, Math.round(d / 0.28));
    for (let i = 0; i < n; i++) {
      const k = i / (n - 1), c = new THREE.Color(0x8a8a86).lerp(new THREE.Color(0x0d0e10), Math.pow(k, 0.7));
      const t = new THREE.Mesh(new THREE.PlaneGeometry(w - 0.1, d / n - 0.02).rotateX(-Math.PI / 2), new THREE.MeshStandardMaterial({ color: c, roughness: 0.8 }));
      t.position.set(0, 0.004, d / 2 - (i + 0.5) * d / n); t.receiveShadow = true; g.add(t);
    }
    const H = 1.0;
    for (const [len, x, z, ry] of [[d, -w / 2, 0, Math.PI / 2], [d, w / 2, 0, Math.PI / 2], [w, 0, -d / 2, 0]]) {
      const p = new THREE.Group(); p.position.set(x, 0, z); p.rotation.y = ry;
      p.add(new THREE.Mesh(new THREE.BoxGeometry(len, H, 0.015), MAT.glass).translateY(H / 2));
      p.add(mesh(new THREE.CylinderGeometry(0.025, 0.025, len, 10).rotateZ(Math.PI / 2), MAT.steel, 0, H + 0.02, 0));
      g.add(p);
    }
    return g;
  }
  const H = STOREY, n = Math.round(H / 0.175), rise = H / n, run = d / n;
  for (let i = 0; i < n; i++) g.add(mesh(new THREE.BoxGeometry(w - 0.1, rise * (i + 1), run), MAT.concrete, 0, rise * (i + 1) / 2, -d / 2 + (i + 0.5) * run));
  const ang = Math.atan2(H, d), len = Math.hypot(H, d);
  for (const x of [-w / 2 + 0.03, w / 2 - 0.03]) {
    const rail = mesh(new THREE.CylinderGeometry(0.022, 0.022, len, 10), MAT.steel, x, H / 2 + 0.9, 0); rail.rotation.x = Math.PI / 2 - ang; g.add(rail);
    for (let k = 0.1; k < 1; k += 0.2) g.add(mesh(new THREE.CylinderGeometry(0.015, 0.015, 0.9, 8), MAT.steel, x, H * k + 0.45, -d / 2 + d * k));
  }
  return g;
}
// Elevator: a wall block with a steel portal, two sliding doors, a call panel and a floor display on its +z face.
function elevator(w, d, label) {
  const g = new THREE.Group(), H = STOREY, dw = Math.min(1.1, w - 0.6);
  g.add(mesh(boxUV(w, H, d, 3), MAT.offwhite, 0, H / 2, 0));
  const f = d / 2;
  g.add(mesh(new THREE.BoxGeometry(dw + 0.24, 2.32, 0.04), MAT.darkMetal, 0, 1.16, f + 0.02));
  for (const s of [-1, 1]) g.add(mesh(new THREE.BoxGeometry(dw / 2 - 0.01, 2.15, 0.03), MAT.steel, s * dw / 4, 1.075, f + 0.05));
  g.add(mesh(new THREE.BoxGeometry(0.004, 2.15, 0.035), MAT.black, 0, 1.075, f + 0.05));
  g.add(mesh(new THREE.BoxGeometry(0.12, 0.3, 0.02), MAT.darkMetal, dw / 2 + 0.3, 1.15, f + 0.01));
  for (const y of [1.08, 1.22]) g.add(mesh(new THREE.CylinderGeometry(0.025, 0.025, 0.02, 14).rotateX(Math.PI / 2), MAT.lampGlow, dw / 2 + 0.3, y, f + 0.025));
  g.add(mesh(new THREE.BoxGeometry(0.4, 0.12, 0.02), MAT.screen, 0, 2.45, f + 0.01));
  if (label) { const p = plate(label, 2.62); p.position.z = f + 0.01; p.scale.setScalar(0.7); g.add(p); }
  g.userData.tall = true;
  return g;
}
// Kitchenette against a wall (front on +z): base units with a worktop and sink, wall units above, a fridge at the +x end.
function kitchen(w, d) {
  const g = new THREE.Group(), fw = 0.65, bw = w - fw, bx = -fw / 2;
  g.add(mesh(new THREE.BoxGeometry(bw, 0.86, d - 0.05), MAT.offwhite, bx, 0.43, -0.025));
  g.add(mesh(new THREE.BoxGeometry(bw, 0.04, d), MAT.granite, bx, 0.88, 0));
  for (let x = -w / 2 + 0.3; x < w / 2 - fw; x += 0.6) g.add(mesh(new THREE.BoxGeometry(0.3, 0.02, 0.02), MAT.steel, x, 0.75, d / 2 - 0.03));
  g.add(mesh(new THREE.BoxGeometry(0.5, 0.012, 0.4), MAT.darkMetal, bx - bw / 4, 0.902, 0));
  g.add(mesh(new THREE.CylinderGeometry(0.015, 0.015, 0.3, 8), MAT.steel, bx - bw / 4, 1.05, -d / 2 + 0.08));
  g.add(mesh(new THREE.BoxGeometry(bw, 0.7, 0.35), MAT.offwhite, bx, 1.85, -d / 2 + 0.175));
  g.add(mesh(new THREE.BoxGeometry(0.4, 0.25, 0.3), MAT.black, bx + bw / 4, 1.05, -0.05));   // microwave
  g.add(mesh(new THREE.BoxGeometry(fw - 0.02, 1.9, d), MAT.steel, w / 2 - fw / 2, 0.95, 0));
  g.add(mesh(new THREE.BoxGeometry(0.02, 0.5, 0.03), MAT.darkMetal, w / 2 - fw + 0.06, 1.2, d / 2 + 0.015));
  return g;
}
// A door in a doorway (front on +z): frame, a lintel up to the ceiling, and its leaves (env.js doorLeaves: one, or two
// with double, one of which may be fixed), wooden or glass (style 'glass': smoked glass with a solid dark band at
// 1.1-1.4 m, so a camera, or a vision-language model reading its images, sees at once whether the doorway is shut
// or open), swinging away from the front or towards
// it (swing); a sign beside it when labelled. userData.pose(k) puts the leaves that open at k (0 shut, 1 wide open, as
// the simulation's o.open); render.js animates k from the simulation's door state.
function door(w, d, label, o = {}) {
  const g = new THREE.Group(), glass = o.style === 'glass', H = 2.15, leaves = [], zs = o.swing === 'front' ? 1 : -1;
  for (const sx of [-1, 1]) g.add(mesh(new THREE.BoxGeometry(0.075, H, 0.3), MAT.offwhite, sx * (w / 2 + 0.0225), H / 2, 0));   // (1.5 cm into the opening: not in the plane of the walls beside it)
  // (up to 3.05 m: under the slab of a floor above, hidden above a top floor's ceiling)
  const lintel = mesh(boxUV(w + 0.5, 3.05 - H, 0.6, 3), MAT.offwhite, 0, (H + 3.05) / 2, 0); lintel.userData.cutHide = true; g.add(lintel);
  for (const { side, w: lw0, fixed } of doorLeaves({ ...o, w })) {
    const lw = lw0 - 0.01;
    const pivot = new THREE.Group(); pivot.position.set(side * w / 2, 0, 0); pivot.userData.moving = true; g.add(pivot);
    const leaf = new THREE.Group(); leaf.position.x = -side * lw / 2; pivot.add(leaf);
    if (glass) {
      leaf.add(new THREE.Mesh(new THREE.BoxGeometry(lw - 0.08, H - 0.12, 0.012), MAT.doorGlass).translateY(H / 2));
      leaf.add(mesh(new THREE.BoxGeometry(lw - 0.08, 0.3, 0.016), MAT.doorBand, 0, 1.25, 0));
      for (const [bw, bh, x, y] of [[lw, 0.06, 0, 0.03], [lw, 0.06, 0, H - 0.03], [0.05, H, -lw / 2 + 0.025, H / 2], [0.05, H, lw / 2 - 0.025, H / 2]]) leaf.add(mesh(new THREE.BoxGeometry(bw, bh, 0.04), MAT.steel, x, y, 0));
      if (!fixed) for (const z of [-1, 1]) leaf.add(mesh(new THREE.BoxGeometry(0.03, 0.9, 0.03), MAT.steel, -side * (lw / 2 - 0.12), 1.05, z * 0.05));   // a bar on each face, by the free edge
    } else {
      leaf.add(mesh(new THREE.BoxGeometry(lw, H - 0.05, 0.045), MAT.woodDark, 0, (H - 0.05) / 2, 0));
      if (!fixed) for (const z of [-1, 1]) leaf.add(mesh(new THREE.BoxGeometry(0.14, 0.025, 0.05), MAT.steel, -side * (lw / 2 - 0.14), 1.0, z * 0.04));   // by the free edge
    }
    if (!fixed) leaves.push([pivot, side]);
  }
  // open: each working leaf turns about its hinge, by up to DOOR_SWING, to the side it swings to
  g.userData.pose = k => { for (const [pv, side] of leaves) pv.rotation.y = side * zs * k * DOOR_SWING; };
  if (label) { const p = plate(label, 1.6); p.position.set(w / 2 + 0.45, 1.6, 0.17); g.add(p); }
  g.userData.tall = true;
  return g;
}
// An elevator's landing door (front on +z, towards the landing): steel portal 2.4 m high, two leaves that slide apart
// into the wall, a call button and the elevator's name above. btn: where the call panel goes on the wall beside the
// door, [x, z] with z the wall's face (env.js callPanelSpot); without it, 0.4 m beside the jamb, 0.25 m out.
function liftDoor(w, d, label, btn) {
  const g = new THREE.Group(), H = 2.4;
  // The jambs stand 2 cm into the opening and 2 cm proud of the landing's wall (the walls render.js draws round the
  // doorway and the car, WALL_T thick), so no face of theirs lies in a wall's plane: coplanar faces flicker.
  const jb = -(d / 2 + 0.05), jf = Math.max(d / 2 + 0.05, WALL_T - d / 2) + 0.02;
  for (const sx of [-1, 1]) g.add(mesh(new THREE.BoxGeometry(0.12, H + 0.1, jf - jb), MAT.darkMetal, sx * (w / 2 + 0.04), (H + 0.1) / 2, (jf + jb) / 2));
  const lintel = mesh(boxUV(w + 0.5, 3.05 - H, d + 0.5, 3), MAT.offwhite, 0, (H + 3.05) / 2, 0); lintel.userData.cutHide = true; g.add(lintel);
  g.add(mesh(new THREE.BoxGeometry(w + 0.2, 0.1, d + 0.1), MAT.darkMetal, 0, H + 0.04, 0));   // (its underside 1 cm below the lintel's)
  const leaves = [];
  for (const sx of [-1, 1]) { const l = mesh(new THREE.BoxGeometry(w / 2, H, 0.04), MAT.steel, sx * w / 4, H / 2, d / 2 - 0.03); l.userData.moving = true; g.add(l); leaves.push([l, sx]); }
  const [bx, bz] = btn || [w / 2 + 0.4, d / 2 + 0.25];
  g.add(mesh(new THREE.BoxGeometry(0.12, 0.3, 0.02), MAT.darkMetal, bx, 1.15, bz + 0.01));
  for (const y of [1.08, 1.22]) g.add(mesh(new THREE.CylinderGeometry(0.025, 0.025, 0.02, 14).rotateX(Math.PI / 2), MAT.lampGlow, bx, y, bz + 0.025));
  if (label) { const p = plate(label, H + 0.25); p.position.z = d / 2 + 0.26; p.scale.setScalar(0.8); g.add(p); }
  g.userData.slide = true; g.userData.tall = true;
  g.userData.pose = k => { for (const [l, sx] of leaves) l.position.x = sx * (w / 4 + k * w / 2 * 0.96); };
  return g;
}
// An elevator car: floor, back and side walls, ceiling light and a handrail, open towards its doors (l.face). Built in
// world x/z; render.js moves it up and down with the simulation.
export function liftCar(l) {
  const g = new THREE.Group(), [x0, z0, x1, z1] = l.cab, H = 2.5, t = 0.04, cx = (x0 + x1) / 2, cz = (z0 + z1) / 2, w = x1 - x0, d = z1 - z0;
  const panel = M(0xb9bec2, 0.25, 0.85), floor = M(0x3a3d40, 0.8, 0.1);
  g.add(mesh(new THREE.BoxGeometry(w, 0.1, d), floor, cx, -0.05, cz));
  g.add(mesh(new THREE.BoxGeometry(w, 0.06, d), MAT.offwhite, cx, H + 0.03, cz));
  const lightM = new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0xfff6e8, emissiveIntensity: 1.6 });
  const lp = new THREE.Mesh(new THREE.PlaneGeometry(w * 0.6, d * 0.6).rotateX(Math.PI / 2), lightM); lp.position.set(cx, H - 0.005, cz); g.add(lp);
  const walls = { '-x': [[t, d, x1 - t / 2, cz], [w, t, cx, z0 + t / 2], [w, t, cx, z1 - t / 2]], '+x': [[t, d, x0 + t / 2, cz], [w, t, cx, z0 + t / 2], [w, t, cx, z1 - t / 2]],
    '-z': [[w, t, cx, z1 - t / 2], [t, d, x0 + t / 2, cz], [t, d, x1 - t / 2, cz]], '+z': [[w, t, cx, z0 + t / 2], [t, d, x0 + t / 2, cz], [t, d, x1 - t / 2, cz]] }[l.face];
  walls.forEach(([ww, dd, x, z], i) => {
    g.add(mesh(new THREE.BoxGeometry(ww, H, dd), panel, x, H / 2, z));
    if (i === 0) g.add(mesh(new THREE.BoxGeometry(ww > dd ? ww * 0.8 : 0.05, 0.04, ww > dd ? 0.05 : dd * 0.8), MAT.steel, x + (l.face === '-x' ? -0.06 : l.face === '+x' ? 0.06 : 0), 0.95, z + (l.face === '-z' ? -0.06 : l.face === '+z' ? 0.06 : 0)));
  });
  g.userData.lift = l.id;
  return g;
}
// A flight of stairs between two floors (env.stairs entry st): solid steps from the top floor down to the bottom one,
// a glass balustrade with a handrail on each side, and, where the flight is cut out of a floor (not in a void), a
// balustrade along its sides on the upper floor too.
export function stairFlight(st, inVoid = false) {
  const g = new THREE.Group(), drop = st.yTop - st.yBot, { n, rise, run } = stairSteps(st);
  // local frame: u along the descent (from the top end), v across, y up; rotated so u follows st.dir
  const [x0, z0, x1, z1] = st.rect, [dx, dz] = st.dir;
  const ox = dx > 0 ? x0 : dx < 0 ? x1 : (x0 + x1) / 2, oz = dz > 0 ? z0 : dz < 0 ? z1 : (z0 + z1) / 2;
  g.position.set(ox, 0, oz); g.rotation.y = Math.atan2(-dz, dx);
  const nose = M(0x55585c, 0.7, 0.1), stone = M(0xe4e1da, 0.7, 0);
  for (let i = 0; i < n; i++) {
    const topY = st.yTop - (i + 1) * rise, h = Math.max(0.05, topY - st.yBot + 0.02);
    g.add(mesh(new THREE.BoxGeometry(run, h, st.wid), stone, (i + 0.5) * run, st.yBot - 0.02 + h / 2, 0));
    if (i < n - 1) g.add(mesh(new THREE.BoxGeometry(0.04, 0.012, st.wid), nose, (i + 1) * run - 0.02, topY + 0.006, 0));   // on the edge stepped over
  }
  const len = Math.hypot(st.len, drop), ang = Math.atan2(drop, st.len);
  for (const sv of [-1, 1]) {
    const b = new THREE.Group(); b.position.set(st.len / 2, (st.yTop + st.yBot) / 2, sv * (st.wid / 2 - 0.03)); b.rotation.z = -ang; g.add(b);
    b.add(new THREE.Mesh(new THREE.BoxGeometry(len, 0.95, 0.015), MAT.glass).translateY(0.5));
    b.add(mesh(new THREE.CylinderGeometry(0.025, 0.025, len, 10).rotateZ(Math.PI / 2), MAT.steel, 0, 1.0, 0));
    b.add(mesh(new THREE.BoxGeometry(len, 0.2, 0.05), MAT.offwhite, 0, -0.1, 0));   // stringer
    if (!inVoid) {   // on the upper floor, beside the hole
      const t = new THREE.Group(); t.position.set(st.len / 2, st.yTop, sv * (st.wid / 2 + 0.05)); t.userData.upper = true; g.add(t);
      t.add(new THREE.Mesh(new THREE.BoxGeometry(st.len, 1.05, 0.015), MAT.glass).translateY(0.525));
      t.add(mesh(new THREE.BoxGeometry(st.len, 0.05, 0.06), MAT.steel, 0, 1.05, 0));
    }
  }
  return g;
}
// One desk and its chair (the chair is added from seatSpots). Desk at the back (-z), with a monitor.
function workdesk(w, d) {
  const g = new THREE.Group(), dd = 0.7, z = -d / 2 + dd / 2 + 0.05;
  g.add(mesh(new THREE.BoxGeometry(w - 0.1, 0.035, dd), MAT.offwhite, 0, 0.74, z));
  for (const x of [-w / 2 + 0.1, w / 2 - 0.1]) g.add(mesh(new THREE.BoxGeometry(0.05, 0.72, dd - 0.1), MAT.steel, x, 0.36, z));
  g.add(mesh(new THREE.BoxGeometry(0.62, 0.38, 0.03), MAT.black, 0, 1.08, z - 0.15));
  const scr = mesh(new THREE.PlaneGeometry(0.58, 0.34), MAT.screen, 0, 1.08, z - 0.134); g.add(scr);
  g.add(mesh(new THREE.BoxGeometry(0.05, 0.3, 0.05), MAT.black, 0, 0.88, z - 0.17));
  g.add(mesh(new THREE.BoxGeometry(0.42, 0.02, 0.14), MAT.black, 0, 0.765, z + 0.12));
  return g;
}
// A tall cabinet with two doors (front on +z).
function cabinet(w, d) {
  const g = new THREE.Group();
  g.add(mesh(new THREE.BoxGeometry(w, 1.9, d), MAT.offwhite, 0, 0.95, 0));
  g.add(mesh(new THREE.BoxGeometry(0.004, 1.86, 0.01), MAT.black, 0, 0.95, d / 2 + 0.003));
  for (const x of [-0.05, 0.05]) g.add(mesh(new THREE.BoxGeometry(0.02, 0.18, 0.025), MAT.steel, x, 1.0, d / 2 + 0.012));
  return g;
}
// A fabric sofa, seats facing +z.
function sofa(w, d) {
  const g = new THREE.Group();
  g.add(mesh(new RoundedBoxGeometry(w, 0.42, d, 3, 0.05), MAT.fabric, 0, 0.21, 0));
  g.add(mesh(new RoundedBoxGeometry(w, 0.45, 0.2, 3, 0.06), MAT.fabric, 0, 0.6, -d / 2 + 0.1));
  for (const x of [-w / 2 + 0.1, w / 2 - 0.1]) g.add(mesh(new RoundedBoxGeometry(0.2, 0.25, d, 3, 0.05), MAT.fabric, x, 0.5, 0));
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
    case 'glass': g = glassWall(o.w, o.d, o.h); break;
    case 'board': g = whiteboard(o.w, o.d); break;
    case 'stairs': g = stairs(o.w, o.d, o.down); break;
    case 'elevator': g = elevator(o.w, o.d, o.label); break;
    case 'kitchen': g = kitchen(o.w, o.d); break;
    case 'door': g = door(o.w, o.d, o.label, o); break;
    case 'liftdoor': g = liftDoor(o.w, o.d, o.label, o.btn); break;
    case 'workdesk': g = workdesk(o.w, o.d); for (const [x, z, yaw] of seatSpots(o)) g.add(chair(x, z, yaw)); break;
    case 'cabinet': g = cabinet(o.w, o.d); break;
    case 'sofa': g = sofa(o.w, o.d); break;
    case 'sign': g = new THREE.Group(); g.add(plate(o.label || 'Sign')); break;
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
