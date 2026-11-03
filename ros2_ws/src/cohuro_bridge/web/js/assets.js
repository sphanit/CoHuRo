// Asset loading shared by the renderer, URDF robots and world meshes.
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

// Fetch a binary asset (GLB, HDR, mesh) as an ArrayBuffer.
export async function fetchBin(url) {
  const r = await fetch(url);
  if (!r.ok) throw new Error('Could not load ' + url + ' (HTTP ' + r.status + ')');
  return r.arrayBuffer();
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
