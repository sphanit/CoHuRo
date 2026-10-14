// Asset loading shared by the renderer, URDF robots and world meshes.
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

// Binary assets ship base64-encoded as .txt (a type the artifact host serves); decode them here.
export async function fetchBin(url) {
  // local copies ship the raw file; the hosted artifact ships a base64 .txt next to it
  try { const raw = await fetch(url); if (raw.ok && !/text\/html/.test(raw.headers.get('content-type') || '')) return await raw.arrayBuffer(); } catch {}
  const r = await fetch(url + '.txt');
  if (!r.ok) throw new Error('Could not load ' + url + ' (HTTP ' + r.status + ')');
  const bin = atob((await r.text()).trim()), u = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
  return u.buffer;
}
// Parse a GLB without network access. Embedded images go through <img> + blob: URLs instead of fetch().
export async function parseGLB(buf) {
  // GLTFLoader decodes textures with createImageBitmap when it exists; hiding it for the duration of the parse makes
  // it fall back to <img> elements, which work with the blob: URLs of embedded images.
  const L = new GLTFLoader(), cib = self.createImageBitmap;
  try { self.createImageBitmap = undefined; return await L.parseAsync(buf, ''); }
  finally { self.createImageBitmap = cib; }
}

// Meshes made elsewhere (URDF robots, imported worlds) can come without normals, or with zero-length ones (e.g. the
// Collada camera of Hello Robot's Stretch). Lit materials then shade those pixels as NaN, which the bloom pass smears
// into a large black square. Compute normals for such meshes.
export function fixNormals(root) {
  root.traverse(o => {
    if (!o.isMesh || !o.geometry?.attributes.position) return;
    const n = o.geometry.attributes.normal;
    let bad = !n;
    if (n) for (let i = 0; i < n.count && !bad; i++) { const l = Math.hypot(n.getX(i), n.getY(i), n.getZ(i)); if (!(l > 1e-6)) bad = true; }
    if (bad) o.geometry.computeVertexNormals();
  });
  return root;
}
