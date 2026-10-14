// Imported world meshes (GLB, glTF with embedded data, OBJ, STL). The mesh is shown as-is and sliced at body height
// (0.1 m to 1.8 m above its floor) into an occupancy grid, so people and robots avoid walls and furniture in it.
//
// env.model = { url, scale = 1, position = [x, y, z], rotation = 0 (deg about up), zUp = false, ground = true }
//   url: a path next to the page (worlds/lab.glb) or "import:<name>" for a file imported in the browser.
import * as THREE from 'three';
import { STLLoader } from 'three/addons/loaders/STLLoader.js';
import { OBJLoader } from 'three/addons/loaders/OBJLoader.js';
import { fetchBin, parseGLB, fixNormals } from './assets.js';
import { WORLD_MESHES } from './env.js';

// RES: occupancy cell size (m). BAND: only geometry between these heights above the floor blocks people and robots,
// so floors, rugs and ceilings or lamps overhead do not.
const RES = 0.1, BAND = [0.1, 1.8];
const cache = new Map();          // key -> Promise<{ object, occ, bounds }>
// Files imported in this browser, by name; restored from IndexedDB at start-up (loadImportedWorlds).
export const IMPORTED = new Map(); // name -> File/Blob

// Cache key: the same file with a different scale, placement or orientation is a different world.
const keyOf = m => JSON.stringify([m.url, m.scale ?? 1, m.position || [0, 0, 0], m.rotation || 0, !!m.zUp, m.ground !== false]);

// The raw bytes of a world file: an imported file from this browser, or a file served next to the page.
async function readBytes(url) {
  if (url.startsWith('import:')) {
    const f = IMPORTED.get(url.slice(7));
    if (!f) throw new Error(`World mesh "${url.slice(7)}" is not imported in this browser. Import it from World → Import mesh.`);
    return await f.arrayBuffer();
  }
  return await fetchBin(url);
}

// Parse by file extension: STL and OBJ (given a plain grey material when they have none), else GLB / glTF.
async function parse(url, buf) {
  const ext = (url.match(/\.(\w+)$/) || [])[1]?.toLowerCase() || (url.slice(7).match(/\.(\w+)$/) || [])[1]?.toLowerCase();
  const grey = new THREE.MeshStandardMaterial({ color: 0xcfcac2, roughness: 0.8 });
  if (ext === 'stl') return new THREE.Mesh(new STLLoader().parse(buf), grey);
  if (ext === 'obj') { const g = new OBJLoader().parse(new TextDecoder().decode(buf)); g.traverse(o => { if (o.isMesh && (!o.material || o.material.type === 'MeshPhongMaterial')) o.material = grey; }); return g; }
  return (await parseGLB(buf)).scene;
}

// Load (once) and register the occupancy so buildEnv() can use it. Returns { object, occ, bounds }.
export function ensureWorldMesh(model) {
  const key = keyOf(model);
  if (!cache.has(key)) cache.set(key, (async () => {
    const raw = fixNormals(await parse(model.url, await readBytes(model.url)));
    // Two nested groups: the inner one converts Z-up files (CAD, ROS meshes) to three.js's Y-up, the outer one applies
    // the scenario's scale, rotation and position.
    const inner = new THREE.Group(); inner.add(raw);
    if (model.zUp) inner.rotation.x = -Math.PI / 2;
    const object = new THREE.Group(); object.add(inner);
    object.scale.setScalar(model.scale ?? 1);
    object.rotation.y = (model.rotation || 0) * Math.PI / 180;
    const p = model.position || [0, 0, 0];
    object.position.set(+p[0] || 0, +p[1] || 0, +p[2] || 0);
    object.updateMatrixWorld(true);
    let box = new THREE.Box3().setFromObject(object);
    // Drop the model so its lowest point is on y = 0.
    if (model.ground !== false && !box.isEmpty()) { object.position.y -= box.min.y; object.updateMatrixWorld(true); box = new THREE.Box3().setFromObject(object); }
    // Put the walkable floor surface (not the bottom of the floor slab) at y = 0: cast rays down on a grid and
    // take the median of the lowest hits, so overlays and people stand on the floor instead of inside it.
    if (model.ground !== false && !box.isEmpty()) {
      const ray = new THREE.Raycaster(), hits = [];
      for (let i = 1; i < 12; i++) for (let j = 1; j < 12; j++) {
        const x = box.min.x + (box.max.x - box.min.x) * i / 12, z = box.min.z + (box.max.z - box.min.z) * j / 12;
        ray.set(new THREE.Vector3(x, box.min.y + 0.6, z), new THREE.Vector3(0, -1, 0));
        const hit = ray.intersectObject(object, true)[0];
        if (hit) hits.push(hit.point.y);
      }
      if (hits.length > 5) { hits.sort((a, b) => a - b); object.position.y -= hits[hits.length >> 1]; object.updateMatrixWorld(true); box = new THREE.Box3().setFromObject(object); }
    }
    object.traverse(o => { if (o.isMesh) { o.castShadow = o.receiveShadow = true; } });
    const occ = rasterize(object, box);
    const bounds = [box.min.x, box.min.z, box.max.x, box.max.z].map(v => +v.toFixed(2));
    const rec = { object, occ, bounds };
    WORLD_MESHES.set(model.url, { occ, bounds });
    return rec;
  })());
  return cache.get(key).then(rec => { WORLD_MESHES.set(model.url, { occ: rec.occ, bounds: rec.bounds }); return rec; });
}

// Occupancy grid of a world mesh: a cell is blocked when any triangle that reaches into the body-height band passes
// over it. Each triangle's edges are drawn (thin walls) and its projection filled (table tops, solid blocks).
// The grid gets a 0.5 m margin around the mesh. Result: { ox, oz (origin), res, nx, nz, data (1 = blocked) }.
function rasterize(object, box) {
  const ox = box.min.x - 0.5, oz = box.min.z - 0.5;
  const nx = Math.ceil((box.max.x - box.min.x + 1) / RES), nz = Math.ceil((box.max.z - box.min.z + 1) / RES);
  const data = new Uint8Array(nx * nz), lo = Math.max(box.min.y, 0) + BAND[0], hi = Math.max(box.min.y, 0) + BAND[1];
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
  const mark = (x, z) => { const i = Math.floor((x - ox) / RES), j = Math.floor((z - oz) / RES); if (i >= 0 && j >= 0 && i < nx && j < nz) data[j * nx + i] = 1; };
  const line = (p, q) => { const n = Math.ceil(Math.hypot(q.x - p.x, q.z - p.z) / (RES * 0.5)) + 1; for (let k = 0; k <= n; k++) mark(p.x + (q.x - p.x) * k / n, p.z + (q.z - p.z) * k / n); };
  object.traverse(o => {
    if (!o.isMesh || !o.geometry?.attributes?.position) return;
    const g = o.geometry, pos = g.attributes.position, idx = g.index, m = o.matrixWorld;
    const tri = idx ? idx.count / 3 : pos.count / 3;
    for (let t = 0; t < tri; t++) {
      const i0 = idx ? idx.getX(3 * t) : 3 * t, i1 = idx ? idx.getX(3 * t + 1) : 3 * t + 1, i2 = idx ? idx.getX(3 * t + 2) : 3 * t + 2;
      a.fromBufferAttribute(pos, i0).applyMatrix4(m); b.fromBufferAttribute(pos, i1).applyMatrix4(m); c.fromBufferAttribute(pos, i2).applyMatrix4(m);
      const ymin = Math.min(a.y, b.y, c.y), ymax = Math.max(a.y, b.y, c.y);
      if (ymax < lo || ymin > hi) continue;
      line(a, b); line(b, c); line(c, a);
      // fill the projected triangle (table tops, solid blocks)
      const x0 = Math.min(a.x, b.x, c.x), x1 = Math.max(a.x, b.x, c.x), z0 = Math.min(a.z, b.z, c.z), z1 = Math.max(a.z, b.z, c.z);
      const d = (b.z - c.z) * (a.x - c.x) + (c.x - b.x) * (a.z - c.z);
      if (Math.abs(d) < 1e-9) continue;
      for (let x = Math.floor((x0 - ox) / RES) * RES + ox + RES / 2; x <= x1; x += RES)
        for (let z = Math.floor((z0 - oz) / RES) * RES + oz + RES / 2; z <= z1; z += RES) {
          const l1 = ((b.z - c.z) * (x - c.x) + (c.x - b.x) * (z - c.z)) / d, l2 = ((c.z - a.z) * (x - c.x) + (a.x - c.x) * (z - c.z)) / d;
          if (l1 >= 0 && l2 >= 0 && l1 + l2 <= 1) mark(x, z);
        }
    }
  });
  return { ox, oz, res: RES, nx, nz, data };
}

// A fresh copy of the 3D model for the scene (the cached original is never added to a scene).
export function worldObject(model) { return ensureWorldMesh(model).then(r => r.object.clone(true)); }

// Imported meshes are kept in this browser (IndexedDB) so scenarios that use them still open after a reload.
function idb() {
  return new Promise((res, rej) => { let q; try { q = indexedDB.open('socnav-worlds', 1); } catch (e) { rej(e); return; }
    q.onupgradeneeded = () => q.result.createObjectStore('files'); q.onsuccess = () => res(q.result); q.onerror = () => rej(q.error); });
}
// Keep a world file picked in the page (World -> Import mesh) and return the url scenarios use for it.
export async function importWorldFile(file) {
  const name = file.name.replace(/\s+/g, '_');
  IMPORTED.set(name, file);
  try { const d = await idb(); d.transaction('files', 'readwrite').objectStore('files').put(file, name); } catch {}
  return 'import:' + name;
}
// Restore every world file imported in this browser. Returns their names.
export async function loadImportedWorlds() {
  try {
    const d = await idb(), st = d.transaction('files').objectStore('files');
    const keys = await new Promise(r => { const q = st.getAllKeys(); q.onsuccess = () => r(q.result); q.onerror = () => r([]); });
    const vals = await new Promise(r => { const q = st.getAll(); q.onsuccess = () => r(q.result); q.onerror = () => r([]); });
    keys.forEach((k, i) => IMPORTED.set(k, vals[i]));
    return keys;
  } catch { return []; }
}
