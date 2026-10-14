// URDF robots: parsing (with a small xacro subset), mesh loading from three sources, and per-robot instances.
//
// Sources
//   manifest  robots/index.json next to the page (permanent, ships with the simulator)
//   import    a folder or files picked in the browser (kept in this browser's IndexedDB)
//   ros       /robot_description received through the ROS 2 bridge (meshes served by the bridge at /pkg/...)
//
// Frames: URDF is REP-103 (x forward, y left, z up). The simulator's robot models face +z with y up,
// so the URDF root is rotated x->+z, y->+x, z->+y. The model is lifted so its lowest point touches the floor.
import * as THREE from 'three';
import URDFLoader from './urdf/URDFLoader.js';
import { STLLoader } from 'three/addons/loaders/STLLoader.js';
import { ColladaLoader } from 'three/addons/loaders/ColladaLoader.js';
import { OBJLoader } from 'three/addons/loaders/OBJLoader.js';
import { fetchBin, parseGLB, fixNormals } from './assets.js';
import { detectSensorsFromUrdf } from './sensors.js';

// Model record: { name, label, xml, source: 'manifest' | 'import' | 'ros', workingPath (base for relative mesh paths),
// packages (package name -> URL, or a function), files (imported files by lower-case path), meta: { radius, height,
// wheels, rootLink } once built, override (radius from the manifest), warnings, missing (mesh files not found) }.
// templates: the built 3D model of each record, shared by every robot of that model through instantiate().
export const MODELS = new Map();          // name -> model record
const templates = new Map();              // name -> Promise<{ object, meta }>
const MESH_EXT = /\.(stl|dae|obj|glb|gltf|png|jpe?g|tga|bmp|webp)$/i;

// ---------------------------------------------------------------- xacro subset
// Supports <xacro:arg default>, <xacro:property value>, $(arg x), ${name} and ${arithmetic with pi}.
// Macros, includes and conditionals need the real xacro tool.
export function preprocessXacro(xml) {
  const warnings = [];
  // Comments are set aside (they may mention xacro syntax) and put back after the robot, untouched: they can name the
  // sensor models (e.g. "Orbbec Gemini 335L camera"), which sensor detection uses.
  const notes = [...xml.matchAll(/<!--[\s\S]*?-->/g)].map(m => m[0]).join('\n');
  xml = xml.replace(/<!--[\s\S]*?-->/g, '');
  if (/<xacro:(macro|include|if|unless|call)\b/.test(xml) || /<xacro:\w+\s[^>]*\/>/.test(xml.replace(/<xacro:(arg|property)\b[^>]*>/g, '')))
    warnings.push('This file uses xacro macros, includes or conditionals. Expand it first with: xacro model.urdf.xacro > model.urdf');
  const props = { pi: String(Math.PI) };
  // ${...} expressions: property names and pi are substituted, then the result must contain only numbers and
  // arithmetic before it is evaluated, so no other code can run.
  const evalExpr = e => {
    e = e.trim();
    if (e in props) return props[e];
    const js = e.replace(/[A-Za-z_]\w*/g, n => n in props ? `(${props[n]})` : n === 'pi' ? String(Math.PI) : `__${n}`);
    if (/__/.test(js) || !/^[\d\s+\-*/().eE]+$/.test(js)) { warnings.push(`Could not evaluate \${${e}}`); return ''; }
    try { return String(Function(`return (${js})`)()); } catch { warnings.push(`Could not evaluate \${${e}}`); return ''; }
  };
  // Substitute $(arg name) and ${expression} in a string.
  const sub = s => s.replace(/\$\(arg\s+([^)\s]+)\)/g, (_, n) => props['arg:' + n] ?? '').replace(/\$\{([^}]+)\}/g, (_, e) => evalExpr(e));
  for (const m of xml.matchAll(/<xacro:arg\s+name="([^"]+)"\s+default="([^"]*)"\s*\/>/g)) props['arg:' + m[1]] = m[2];
  for (const m of xml.matchAll(/<xacro:property\s+name="([^"]+)"\s+value="([^"]*)"\s*\/>/g)) props[m[1]] = sub(m[2]);
  xml = xml.replace(/<xacro:(arg|property)\b[^>]*\/>/g, '');
  xml = sub(xml);
  if (notes) xml += '\n' + notes;
  return { xml, warnings: [...new Set(warnings)] };
}

// The <robot name="..."> of a URDF; slug turns it into a safe key (lower case, letters, digits, _ and -).
const robotName = xml => (xml.match(/<robot\b[^>]*\bname\s*=\s*"([^"]+)"/) || [])[1] || 'robot';
const slug = s => s.toLowerCase().replace(/[^a-z0-9_-]+/g, '_').replace(/^_+|_+$/g, '') || 'robot';

// ---------------------------------------------------------------- registration
// The root link is the one link that is never a joint's child (base_footprint or base_link, usually).
export function rootLinkOf(xml) {
  const links = [...xml.matchAll(/<link\b[^>]*\bname\s*=\s*"([^"]+)"/g)].map(m => m[1]);
  const kids = new Set([...xml.matchAll(/<child\b[^>]*\blink\s*=\s*"([^"]+)"/g)].map(m => m[1]));
  return links.find(l => !kids.has(l)) || links[0] || 'base_link';
}

// Add or replace a model record. Its built template is dropped, so the next instantiate() rebuilds it.
export function registerModel(rec) {
  rec.name = slug(rec.name);
  rec.rootLink = rootLinkOf(rec.xml);
  if (rec.meta) rec.meta.rootLink = rec.rootLink;
  // Sensors found in the URDF (cameras, lidars) and its fixed joints, which the ROS bridge publishes as static TF.
  // A body's sensors can be replaced in the Robots window (setBodySensors); those win over the detected ones.
  const det = detectSensorsFromUrdf(rec.xml, rec.rootLink);
  rec.detectedSensors = det.sensors; rec.sensors = savedBodySensors()[rec.name] || det.sensors; rec.tf = det.tf;
  MODELS.set(rec.name, rec);
  templates.delete(rec.name);
  return rec;
}

// Sensors saved for a body in the Robots window, by model name, kept in this browser (localStorage), so every robot
// of that body gets them in every scenario, also after a reload. Bundled and imported models alike.
const BODY_SENSORS_KEY = 'sns-body-sensors';
function savedBodySensors() { try { return JSON.parse(localStorage.getItem(BODY_SENSORS_KEY) || '{}') || {}; } catch { return {}; } }
// Replace the sensors of model `name` (a list of sensor specs), or go back to the ones found in its URDF (null).
export function setBodySensors(name, sensors) {
  const rec = MODELS.get(name); if (!rec) return null;
  const all = savedBodySensors();
  if (sensors) all[name] = sensors; else delete all[name];
  try { localStorage.setItem(BODY_SENSORS_KEY, JSON.stringify(all)); } catch (e) { console.warn('Body sensors not saved:', e?.message || e); }
  rec.sensors = sensors || rec.detectedSensors;
  return rec;
}
export const bodySensorsSaved = name => !!savedBodySensors()[name];

// robots/index.json: [{ name, label, urdf, packages: { pkg: "path" }, radius, max_speed }]
export async function loadManifest(url = 'robots/index.json') {
  let list = [];
  try { const r = await fetch(url, { cache: 'no-store' }); if (r.ok) list = await r.json(); } catch { return []; }
  const base = url.replace(/[^/]*$/, '');
  const out = [];
  for (const e of Array.isArray(list) ? list : list.robots || []) {
    try {
      const path = e.urdf.startsWith('robots/') || e.urdf.startsWith('/') ? e.urdf : base + e.urdf;
      const r = await fetch(path); if (!r.ok) throw new Error(`HTTP ${r.status}`);
      const { xml, warnings } = preprocessXacro(await r.text());
      warnings.forEach(w => console.warn(`[${e.name}] ${w}`));
      out.push(registerModel({ name: e.name || robotName(xml), label: e.label, xml, source: 'manifest', workingPath: path.replace(/[^/]*$/, ''),
        packages: e.packages || {}, override: e.radius ? { radius: e.radius } : null,
        meta: e.radius ? { radius: e.radius, height: e.height || 0.5, wheels: [] } : null, maxSpeed: e.max_speed }));
    } catch (err) { console.warn('Robot manifest entry skipped:', e.name, err.message); }
  }
  return out;
}

// Files from <input type=file webkitdirectory> or multiple selection. Returns the model record.
export async function importFiles(fileList) {
  const files = [...fileList];
  const urdfs = files.filter(f => /\.(urdf|xacro)$/i.test(f.name));
  if (!urdfs.length) throw new Error('No .urdf or .xacro file in the selection.');
  // Several descriptions in one folder (e.g. turtlebot3_description): take the one describing the most links.
  const texts = await Promise.all(urdfs.map(f => f.text()));
  const score = i => (/<robot\b/.test(texts[i]) ? 1000 : 0) + (texts[i].match(/<link\b/g) || []).length + (/\.urdf$/i.test(urdfs[i].name) ? 1 : 0);
  let best = 0; texts.forEach((t, i) => { if (score(i) > score(best)) best = i; });
  const main = urdfs[best];
  const { xml, warnings } = preprocessXacro(texts[best]);
  if (urdfs.length > 1) warnings.push(`Found ${urdfs.length} URDF/xacro files; imported ${main.name}. Pick a single file to import a different one.`);
  const map = new Map();
  for (const f of files) if (MESH_EXT.test(f.name)) map.set((f.webkitRelativePath || f.name).replace(/\\/g, '/').toLowerCase(), f);
  const rec = registerModel({ name: robotName(xml), xml, source: 'import', files: map, workingPath: 'mem://', packages: null, meta: null });
  rec.warnings = warnings;
  const missing = [...xml.matchAll(/filename\s*=\s*"([^"]+)"/g)].map(m => m[1]).filter(p => !findFile(rec, p));
  rec.missing = [...new Set(missing)];
  rec.meta = (await template(rec.name)).meta;
  await saveImported(rec);
  return rec;
}

// URDF text from ROS (/robot_description). Meshes come from the bridge's HTTP server.
export async function registerFromRos(xml, httpBase) {
  const { xml: x, warnings } = preprocessXacro(xml);
  const rec = registerModel({ name: 'ros_' + robotName(x), label: robotName(x) + ' (ROS)', xml: x, source: 'ros', workingPath: httpBase + '/',
    packages: pkg => `${httpBase}/pkg/${pkg}`, fileBase: `${httpBase}/file`, meta: null, warnings });
  await template(rec.name);
  return rec;
}

// Find an imported file for a mesh path from the URDF (package://pkg/meshes/x.stl, file://..., relative). Files are
// matched by the longest path suffix, so it works whichever folder level the user picked.
function findFile(rec, path) {
  if (!rec.files) return null;
  let p = path.replace(/^package:\/\//, '').replace(/^file:\/\//, '').replace(/^mem:\/\//, '').replace(/\\/g, '/').toLowerCase();
  const parts = p.split('/').filter(Boolean);
  for (let i = 0; i < parts.length; i++) {
    const suffix = parts.slice(i).join('/');
    for (const [k, f] of rec.files) if (k === suffix || k.endsWith('/' + suffix)) return f;
  }
  return null;
}

// ---------------------------------------------------------------- loading
// The bytes of a mesh: an imported file, a file from the ROS bridge (file:// paths), or a URL next to the page.
async function bytes(rec, url) {
  if (rec.files) { const f = findFile(rec, url); if (!f) throw new Error('Missing file ' + url); return await f.arrayBuffer(); }
  if (url.startsWith('file://') && rec.fileBase) url = rec.fileBase + url.slice(7);
  return await fetchBin(url);
}

// The built 3D model of a registered robot, built once and cached (a Promise, so parallel callers share one build).
function template(name) {
  if (templates.has(name)) return templates.get(name);
  const rec = MODELS.get(name);
  if (!rec) return Promise.reject(new Error('Unknown URDF model ' + name));
  const p = build(rec);
  templates.set(name, p);
  return p;
}

// Parse the URDF with urdf-loader, loading meshes through parseMesh, then:
//   - convert other material types to MeshStandardMaterial so robots are lit like the rest of the scene
//   - rotate from URDF axes into the simulator's frame and put the lowest point on the floor
//   - derive meta: footprint radius (farthest extent from the origin + 2 cm), height and drive wheels
async function build(rec) {
  const manager = new THREE.LoadingManager(), blobUrls = [];
  // Imported robots: resolve every URL the loaders ask for (meshes, textures) to a blob: URL of the picked file.
  if (rec.files) manager.setURLModifier(url => {
    if (/^(blob|data):/.test(url)) return url;
    const f = findFile(rec, url); if (!f) return url;
    const u = URL.createObjectURL(f); blobUrls.push(u); return u;
  });
  const loader = new URDFLoader(manager), pending = [];
  // Where package://<pkg>/ points: imported files, the bridge's /pkg/<pkg> route, the manifest's `packages`, or by
  // default the folder above the URDF's folder (the usual <pkg>/urdf/robot.urdf layout).
  loader.packages = rec.files ? (pkg => 'mem://' + pkg) : (typeof rec.packages === 'function' ? rec.packages
    : pkg => (rec.packages && rec.packages[pkg]) || (rec.workingPath + '..').replace(/\/$/, ''));
  loader.loadMeshCb = (path, mgr, material, done) => {
    pending.push((async () => {
      try { done(await parseMesh(rec, path, material, mgr)); }
      catch (e) { console.warn('URDF mesh not loaded:', path, e.message); done(null, e); }
    })());
  };
  const robot = loader.parse(rec.xml, rec.workingPath || '');
  await Promise.all(pending);
  // a mesh callback can queue more work (nested DAE); give it one more turn
  await new Promise(r => setTimeout(r, 0)); await Promise.all(pending);
  blobUrls.forEach(u => setTimeout(() => URL.revokeObjectURL(u), 30000));

  fixNormals(robot);
  robot.traverse(o => {
    if (!o.isMesh) return;
    o.castShadow = o.receiveShadow = true;
    const conv = m => {
      if (!m || m.isMeshStandardMaterial) return m;
      const s = new THREE.MeshStandardMaterial({ color: m.color ? m.color.clone() : 0xcccccc, map: m.map || null, roughness: 0.55, metalness: 0.15,
        transparent: !!m.transparent, opacity: m.opacity ?? 1, side: m.side });
      s.name = m.name; return s;
    };
    o.material = Array.isArray(o.material) ? o.material.map(conv) : conv(o.material);
  });

  const inner = new THREE.Group();
  // Basis change: URDF x (forward) -> sim +z, URDF y (left) -> sim +x, URDF z (up) -> sim +y.
  inner.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(new THREE.Vector3(0, 0, 1), new THREE.Vector3(1, 0, 0), new THREE.Vector3(0, 1, 0)));
  inner.add(robot);
  const object = new THREE.Group(); object.add(inner);
  object.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(object);
  if (!box.isEmpty()) { inner.position.y = -box.min.y; object.updateMatrixWorld(true); box.setFromObject(object); }
  const ext = box.isEmpty() ? 0.25 : Math.max(-box.min.x, box.max.x, -box.min.z, box.max.z);

  // wheels: continuous joints, or revolute joints named like wheels
  const robotInv = new THREE.Matrix4().copy(robot.matrixWorld).invert(), qRobotInv = robot.getWorldQuaternion(new THREE.Quaternion()).invert();
  const wheels = [];
  robot.traverse(j => {
    if (!j.isURDFJoint || !(j.jointType === 'continuous' || (j.jointType === 'revolute' && /wheel/i.test(j.urdfName)))) return;
    const pos = j.getWorldPosition(new THREE.Vector3()).applyMatrix4(robotInv);
    const axis = j.axis.clone().applyQuaternion(qRobotInv.clone().multiply(j.getWorldQuaternion(new THREE.Quaternion()))).normalize();
    if (Math.abs(axis.y) < 0.7) return;           // not a drive wheel (steering, sensors)
    const b = new THREE.Box3().setFromObject(j);
    const size = b.isEmpty() ? new THREE.Vector3(0.1, 0.1, 0.1) : b.getSize(new THREE.Vector3());
    const radius = Math.max(0.01, Math.max(size.x, size.y, size.z) / 2);
    wheels.push({ name: j.urdfName, y: pos.y, sign: Math.sign(axis.y), radius });
  });
  const rootLink = robot.urdfName || 'base_link';
  // lift: how far the model was raised to stand on the floor, i.e. the height of the root link above it. Sensor
  // mounts (relative to the root link) are raised by the same amount in the simulator.
  const meta = { radius: +(ext + 0.02).toFixed(3), height: +(box.isEmpty() ? 0.4 : box.max.y).toFixed(3), wheels, rootLink, lift: +inner.position.y.toFixed(4) };
  if (rec.override) Object.assign(meta, rec.override);
  rec.meta = meta;
  return { object, meta };
}

// Load one mesh by file type (STL, Collada, OBJ, glTF / GLB), with the URDF's material when it gives one.
async function parseMesh(rec, path, material, manager) {
  const ext = (path.match(/\.(\w+)(\?.*)?$/) || [])[1]?.toLowerCase();
  const buf = await bytes(rec, path);
  const mat = material || new THREE.MeshStandardMaterial({ color: 0xbbbbbb });
  if (ext === 'stl') return new THREE.Mesh(new STLLoader(manager).parse(buf), mat);
  if (ext === 'dae') {
    const text = new TextDecoder().decode(buf);
    return new ColladaLoader(manager).parse(text, path.replace(/[^/]*$/, '')).scene;
  }
  if (ext === 'obj') {
    const g = new OBJLoader(manager).parse(new TextDecoder().decode(buf));
    if (material) g.traverse(o => { if (o.isMesh) o.material = material; });
    return g;
  }
  if (ext === 'glb' || ext === 'gltf') return (await parseGLB(buf)).scene;
  throw new Error('Unsupported mesh type: ' + ext);
}

// One renderable copy of a model, with its drive wheels.
export async function instantiate(name) {
  const { object, meta } = await template(name);
  const o = object.clone(true);
  const joints = {};
  o.traverse(j => { if (j.isURDFJoint) joints[j.urdfName] = j; });
  const wheels = meta.wheels.map(w => ({ ...w, joint: joints[w.name], angle: 0 })).filter(w => w.joint);
  return { object: o, meta, wheels, joints };
}

// Advance wheel angles for body speed v (m/s) and yaw rate w (rad/s, CCW+).
export function spinWheels(inst, v, w, dt) {
  for (const wh of inst.wheels) {
    // Differential drive: a wheel at lateral offset y rolls at v - w * y; dividing by its radius gives its spin.
    wh.angle += wh.sign * (v - w * wh.y) * dt / wh.radius;
    wh.joint.setJointValue(wh.angle);
  }
}

// Size and wheels of a model once built (null before).
export const modelMeta = name => MODELS.get(name)?.meta || null;

// ---------------------------------------------------------------- IndexedDB cache for imported robots
// Imported robots (URDF text, mesh files and meta) are kept in IndexedDB, so scenarios using them still work after
// a reload in the same browser.
const DB = 'socnav-urdf', STORE = 'models';
function db() {
  return new Promise((res, rej) => {
    let rq; try { rq = indexedDB.open(DB, 1); } catch (e) { rej(e); return; }
    rq.onupgradeneeded = () => rq.result.createObjectStore(STORE);
    rq.onsuccess = () => res(rq.result); rq.onerror = () => rej(rq.error);
  });
}
async function saveImported(rec) {
  try {
    const d = await db(), files = [...rec.files].map(([path, f]) => ({ path, blob: f }));
    const meta = { ...rec.meta };
    await new Promise((res, rej) => { const tx = d.transaction(STORE, 'readwrite'); tx.objectStore(STORE).put({ name: rec.name, xml: rec.xml, files, meta }, rec.name); tx.oncomplete = res; tx.onerror = () => rej(tx.error); });
  } catch (e) { console.warn('Imported robot not cached:', e?.message || e); }
}
export async function loadImported() {
  try {
    const d = await db();
    const all = await new Promise((res, rej) => { const rq = d.transaction(STORE).objectStore(STORE).getAll(); rq.onsuccess = () => res(rq.result); rq.onerror = () => rej(rq.error); });
    return all.map(e => registerModel({ name: e.name, xml: e.xml, source: 'import', files: new Map(e.files.map(f => [f.path, f.blob])), workingPath: 'mem://', meta: e.meta }));
  } catch { return []; }
}
// Remove an imported robot from this browser.
export async function forgetImported(name) {
  MODELS.delete(name); templates.delete(name);
  try { const d = await db(); d.transaction(STORE, 'readwrite').objectStore(STORE).delete(name); } catch {}
}
