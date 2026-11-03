// Procedural PBR materials (canvas-generated albedo / normal / roughness maps) so the scene ships without large texture packs.
import * as THREE from 'three';

// Small seeded generator (Park-Miller) so every texture comes out the same on every load.
let seed = 1;
const rnd = () => { seed = (seed * 16807) % 2147483647; return (seed - 1) / 2147483646; };

// An n x n canvas to draw a texture into.
function makeCanvas(n) { const c = document.createElement('canvas'); c.width = c.height = n; return c; }
// Wrap a canvas as a repeating texture. Colour maps are sRGB; data maps (normal, roughness) are linear.
function tex(canvas, srgb, aniso = 8) {
  const t = new THREE.CanvasTexture(canvas);
  t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = aniso;
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
// value noise
// Smooth value noise: random values on a cells x cells lattice, smoothstep-interpolated to n x n pixels. The lattice
// wraps around, so the texture tiles seamlessly.
function noiseField(n, cells, s) {
  seed = s; const g = []; for (let i = 0; i < (cells + 1) * (cells + 1); i++) g.push(rnd());
  const f = new Float32Array(n * n);
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const fx = x / n * cells, fy = y / n * cells, i = Math.floor(fx), j = Math.floor(fy), tx = fx - i, ty = fy - j;
    const sx = tx * tx * (3 - 2 * tx), sy = ty * ty * (3 - 2 * ty);
    const a = g[j * (cells + 1) + i], b = g[j * (cells + 1) + ((i + 1) % cells)], c = g[((j + 1) % cells) * (cells + 1) + i], d = g[((j + 1) % cells) * (cells + 1) + ((i + 1) % cells)];
    f[y * n + x] = (a * (1 - sx) + b * sx) * (1 - sy) + (c * (1 - sx) + d * sx) * sy;
  }
  return f;
}
// Fractal noise: value noise at several frequencies (octaves), summed with decreasing amplitudes.
function fbm(n, s, oct = [4, 8, 16, 32, 64], amp = [0.5, 0.25, 0.13, 0.07, 0.05]) {
  const out = new Float32Array(n * n);
  oct.forEach((c, k) => { const f = noiseField(n, c, s + k * 31); for (let i = 0; i < out.length; i++) out[i] += f[i] * amp[k]; });
  return out;
}
// Normal map from a height field by central differences; strength exaggerates the relief.
function normalFromHeight(h, n, strength) {
  const c = makeCanvas(n), g = c.getContext('2d'), img = g.createImageData(n, n);
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const l = h[y * n + ((x - 1 + n) % n)], r = h[y * n + ((x + 1) % n)], u = h[((y - 1 + n) % n) * n + x], d = h[((y + 1) % n) * n + x];
    let nx = (l - r) * strength, ny = (u - d) * strength, nz = 1; const len = Math.hypot(nx, ny, nz);
    const i = (y * n + x) * 4; img.data[i] = (nx / len * 0.5 + 0.5) * 255; img.data[i + 1] = (ny / len * 0.5 + 0.5) * 255; img.data[i + 2] = (nz / len * 0.5 + 0.5) * 255; img.data[i + 3] = 255;
  }
  g.putImageData(img, 0, 0); return tex(c, false);
}
// Colour (RGB bytes) and roughness (0-1) arrays -> [colour texture, roughness texture].
function fromArrays(n, color, rough) {
  const c = makeCanvas(n), g = c.getContext('2d'), img = g.createImageData(n, n);
  const r = makeCanvas(n), gr = r.getContext('2d'), ir = gr.createImageData(n, n);
  for (let i = 0; i < n * n; i++) {
    img.data[i * 4] = color[i * 3]; img.data[i * 4 + 1] = color[i * 3 + 1]; img.data[i * 4 + 2] = color[i * 3 + 2]; img.data[i * 4 + 3] = 255;
    const v = rough[i] * 255; ir.data[i * 4] = ir.data[i * 4 + 1] = ir.data[i * 4 + 2] = v; ir.data[i * 4 + 3] = 255;
  }
  g.putImageData(img, 0, 0); gr.putImageData(ir, 0, 0);
  return [tex(c, true), tex(r, false)];
}

// Each floor generator returns { map, normalMap, roughnessMap, size (metres covered by one tile of texture) }
// Staggered paving stones with darker joints, bevelled edges and per-stone tone and warmth.
function paving() {
  const n = 1024, size = 2.4, col = new Uint8ClampedArray(n * n * 3), rough = new Float32Array(n * n), h = new Float32Array(n * n);
  const nz = fbm(n, 11), speck = noiseField(n, 256, 5);
  const rows = 8, cols = 4, ph = n / rows, pw = n / cols; seed = 77;
  const tone = []; for (let i = 0; i < rows * cols * 2; i++) tone.push([0.85 + rnd() * 0.25, rnd()]);
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const row = Math.floor(y / ph), off = row % 2 ? pw / 2 : 0, xx = (x + off) % n, col_ = Math.floor(xx / pw);
    const ly = y - row * ph, lx = xx - col_ * pw, edge = Math.min(ly, ph - ly, lx, pw - lx);
    const t = tone[row * cols + col_], i = y * n + x;
    const joint = edge < 3, bevel = Math.min(1, edge / 9);
    const base = joint ? 0.32 : (0.58 + 0.12 * nz[i] + 0.1 * (speck[i] - 0.5)) * t[0];
    const warm = t[1] * 0.06;
    col[i * 3] = 255 * (base + warm); col[i * 3 + 1] = 255 * (base + warm * 0.6); col[i * 3 + 2] = 255 * (base - warm * 0.3);
    h[i] = joint ? 0 : 0.6 * bevel + 0.08 * nz[i] + 0.04 * speck[i];
    rough[i] = joint ? 1 : 0.72 + 0.2 * nz[i];
  }
  const [map, roughnessMap] = fromArrays(n, col, rough);
  return { map, roughnessMap, normalMap: normalFromHeight(h, n, 6), size };
}
// Concrete with faint stains; joints adds the cut lines between slabs.
function concrete(tint = [1, 1, 1], joints = 4) {
  const n = 1024, size = 4, col = new Uint8ClampedArray(n * n * 3), rough = new Float32Array(n * n), h = new Float32Array(n * n);
  const a = fbm(n, 3), b = noiseField(n, 512, 9), stain = fbm(n, 21, [2, 4, 8], [0.6, 0.3, 0.1]);
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const i = y * n + x, cut = joints && (x < 2 || y < 2);
    const v = cut ? 0.3 : 0.5 + 0.12 * (a[i] - 0.5) + 0.05 * (b[i] - 0.5) - 0.08 * Math.max(0, stain[i] - 0.55);
    col[i * 3] = 255 * v * tint[0]; col[i * 3 + 1] = 255 * v * tint[1]; col[i * 3 + 2] = 255 * v * tint[2];
    h[i] = cut ? 0 : 0.5 + 0.2 * a[i] + 0.15 * b[i]; rough[i] = cut ? 1 : 0.55 + 0.3 * stain[i];
  }
  const [map, roughnessMap] = fromArrays(n, col, rough);
  return { map, roughnessMap, normalMap: normalFromHeight(h, n, 2.5), size };
}
// Large marble-like floor tiles (3 x 3 per texture) with grout lines and veins.
function tiles() {
  const n = 1024, size = 1.8, k = 3, col = new Uint8ClampedArray(n * n * 3), rough = new Float32Array(n * n), h = new Float32Array(n * n);
  const marble = fbm(n, 41, [3, 6, 12, 24, 48], [0.5, 0.25, 0.15, 0.07, 0.03]); seed = 5;
  const tone = []; for (let i = 0; i < k * k; i++) tone.push(0.93 + rnd() * 0.08);
  const ts = n / k;
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const i = y * n + x, tx = Math.floor(x / ts), ty = Math.floor(y / ts), lx = x - tx * ts, ly = y - ty * ts, edge = Math.min(lx, ly, ts - lx, ts - ly);
    const grout = edge < 2;
    const vein = Math.pow(1 - Math.abs(Math.sin((marble[i] * 9 + x / n * 2) * Math.PI)), 12);
    const v = grout ? 0.55 : (0.82 - 0.05 * marble[i] - 0.12 * vein) * tone[ty * k + tx];
    col[i * 3] = 255 * v; col[i * 3 + 1] = 255 * v * 0.985; col[i * 3 + 2] = 255 * v * 0.96;
    h[i] = grout ? 0 : 1; rough[i] = grout ? 0.9 : 0.16 + 0.06 * marble[i];
  }
  const [map, roughnessMap] = fromArrays(n, col, rough);
  return { map, roughnessMap, normalMap: normalFromHeight(h, n, 1.5), size };
}
// Speckled vinyl flooring for corridors.
function vinyl() {
  const n = 512, size = 2, col = new Uint8ClampedArray(n * n * 3), rough = new Float32Array(n * n), h = new Float32Array(n * n);
  const sp = noiseField(n, 256, 3), cl = fbm(n, 8);
  for (let i = 0; i < n * n; i++) {
    const s = sp[i] > 0.82 ? -0.18 : sp[i] < 0.12 ? 0.08 : 0;
    const v = 0.66 + 0.06 * cl[i] + s;
    col[i * 3] = 255 * v * 0.93; col[i * 3 + 1] = 255 * v * 0.97; col[i * 3 + 2] = 255 * v;
    h[i] = cl[i] * 0.3; rough[i] = 0.42 + 0.1 * cl[i];
  }
  const [map, roughnessMap] = fromArrays(n, col, rough);
  return { map, roughnessMap, normalMap: normalFromHeight(h, n, 1), size };
}
// Carpet tiles laid in alternating directions.
function carpet() {
  const n = 512, size = 1.0, col = new Uint8ClampedArray(n * n * 3), rough = new Float32Array(n * n), h = new Float32Array(n * n);
  const f = noiseField(n, 256, 13), g = fbm(n, 2), half = n / 2;
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const i = y * n + x, q = ((x < half) ^ (y < half)) ? 1 : 0;
    const stripe = q ? Math.sin(x / 3) : Math.sin(y / 3);
    const v = 0.33 + 0.07 * f[i] + 0.03 * stripe + 0.04 * g[i] - (x % half < 1 || y % half < 1 ? 0.04 : 0);
    col[i * 3] = 255 * v * 0.86; col[i * 3 + 1] = 255 * v * 0.92; col[i * 3 + 2] = 255 * v * 1.05;
    h[i] = 0.5 * f[i] + 0.2 * stripe; rough[i] = 0.95;
  }
  const [map, roughnessMap] = fromArrays(n, col, rough);
  return { map, roughnessMap, normalMap: normalFromHeight(h, n, 3), size };
}
// Painted plaster for interior walls.
function plaster(tint) {
  const n = 512, col = new Uint8ClampedArray(n * n * 3), rough = new Float32Array(n * n), h = new Float32Array(n * n);
  const f = fbm(n, 17), s = noiseField(n, 128, 4);
  for (let i = 0; i < n * n; i++) {
    const v = 0.86 + 0.04 * f[i] + 0.02 * s[i];
    col[i * 3] = 255 * v * tint[0]; col[i * 3 + 1] = 255 * v * tint[1]; col[i * 3 + 2] = 255 * v * tint[2];
    h[i] = 0.4 * f[i] + 0.3 * s[i]; rough[i] = 0.9;
  }
  const [map, roughnessMap] = fromArrays(n, col, rough);
  return { map, roughnessMap, normalMap: normalFromHeight(h, n, 2), size: 3 };
}
// Corrugated metal cladding (warehouse walls).
function corrugated() {
  const n = 256, col = new Uint8ClampedArray(n * n * 3), rough = new Float32Array(n * n), h = new Float32Array(n * n), f = fbm(n, 19);
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const i = y * n + x, w = Math.sin(x / n * Math.PI * 16);
    const v = 0.62 + 0.06 * w + 0.05 * f[i];
    col[i * 3] = 255 * v * 0.92; col[i * 3 + 1] = 255 * v * 0.95; col[i * 3 + 2] = 255 * v;
    h[i] = w; rough[i] = 0.45 + 0.2 * f[i];
  }
  const [map, roughnessMap] = fromArrays(n, col, rough);
  return { map, roughnessMap, normalMap: normalFromHeight(h, n, 4), size: 2 };
}
// Tree bark with vertical ridges.
function bark() {
  const n = 256, col = new Uint8ClampedArray(n * n * 3), rough = new Float32Array(n * n), h = new Float32Array(n * n), f = fbm(n, 23, [8, 16, 32, 64], [0.4, 0.3, 0.2, 0.1]);
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const i = y * n + x, r = Math.abs(Math.sin((x / n * 18 + f[i] * 3) * Math.PI));
    const v = 0.22 + 0.15 * r + 0.08 * f[i];
    col[i * 3] = 255 * v * 1.1; col[i * 3 + 1] = 255 * v * 0.95; col[i * 3 + 2] = 255 * v * 0.8;
    h[i] = r; rough[i] = 0.95;
  }
  const [map, roughnessMap] = fromArrays(n, col, rough);
  return { map, roughnessMap, normalMap: normalFromHeight(h, n, 5), size: 1 };
}
// Leaves for trees, plants and planters.
function foliage() {
  const n = 256, col = new Uint8ClampedArray(n * n * 3), rough = new Float32Array(n * n), h = new Float32Array(n * n), f = noiseField(n, 64, 29), g = fbm(n, 31);
  for (let i = 0; i < n * n; i++) {
    const leaf = f[i] > 0.5 ? 1 : 0.6;
    col[i * 3] = 255 * (0.13 + 0.08 * g[i]) * leaf; col[i * 3 + 1] = 255 * (0.27 + 0.12 * g[i]) * leaf; col[i * 3 + 2] = 255 * (0.09 + 0.04 * g[i]) * leaf;
    h[i] = f[i]; rough[i] = 0.8;
  }
  const [map, roughnessMap] = fromArrays(n, col, rough);
  return { map, roughnessMap, normalMap: normalFromHeight(h, n, 6), size: 1 };
}

// Each surface is generated once (generating a 1024 px texture takes a moment) and shared by every material.
const cache = {};
// The texture set of a named surface. The floor names match ENV_PRESETS[...].floor in env.js. `assets` is the
// URL prefix of the assets folder (only the wood floor uses image files).
export function surface(name, assets) {
  if (cache[name]) return cache[name];
  let s;
  switch (name) {
    case 'paving': s = paving(); break;
    case 'concrete': s = concrete([1, 0.99, 0.96], 4); break;
    case 'slab': s = concrete([0.75, 0.75, 0.78], 0); break;
    case 'tiles': s = tiles(); break;
    case 'vinyl': s = vinyl(); break;
    case 'carpet': s = carpet(); break;
    case 'plaster': s = plaster([1, 0.985, 0.95]); break;
    case 'plasterCool': s = plaster([0.95, 0.97, 1]); break;
    case 'corrugated': s = corrugated(); break;
    case 'bark': s = bark(); break;
    case 'foliage': s = foliage(); break;
    case 'wood': {
      const L = new THREE.TextureLoader();
      // "Wood Floor" by Dimitrios Savva, Poly Haven (CC0); one tile covers 1.7 m
      const map = L.load(assets + 'wood_floor_diff_1k.jpg'); map.colorSpace = THREE.SRGBColorSpace;
      const normal = L.load(assets + 'wood_floor_nor_gl_1k.jpg'), rough = L.load(assets + 'wood_floor_rough_1k.jpg');
      for (const t of [map, normal, rough]) { t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = 8; }
      s = { map, roughnessMap: rough, normalMap: normal, size: 1.7 }; break;
    }
    default: s = concrete([1, 1, 1], 0);
  }
  return (cache[name] = s);
}

// A MeshStandardMaterial using a surface set; textures are cloned so repeat can differ per use.
export function surfaceMaterial(name, assets, opts = {}) {
  const s = surface(name, assets);
  const m = new THREE.MeshStandardMaterial({ roughness: 1, metalness: 0, ...opts });
  for (const k of ['map', 'normalMap', 'roughnessMap', 'bumpMap']) if (s[k]) m[k] = s[k];
  if (m.normalMap) m.normalScale = new THREE.Vector2(1, 1);
  if (m.bumpMap) m.bumpScale = 1.5;
  m.userData.size = s.size;
  return m;
}

// Plane-mapped UVs in metres so floors tile seamlessly across separate rectangles.
export function worldUV(geo, size, axes = 'xz') {
  const p = geo.attributes.position, uv = new Float32Array(p.count * 2);
  for (let i = 0; i < p.count; i++) {
    const a = axes[0] === 'x' ? p.getX(i) : p.getZ(i), b = axes[1] === 'z' ? p.getZ(i) : p.getY(i);
    uv[i * 2] = a / size; uv[i * 2 + 1] = b / size;
  }
  geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  return geo;
}

// Box geometry with per-face UVs scaled to metres (for walls and large props).
export function boxUV(w, h, d, size) {
  const g = new THREE.BoxGeometry(w, h, d), uv = g.attributes.uv, n = g.attributes.normal;
  for (let i = 0; i < uv.count; i++) {
    const nx = Math.abs(n.getX(i)), ny = Math.abs(n.getY(i));
    const sx = nx > 0.5 ? d : w, sy = ny > 0.5 ? d : h;
    uv.setXY(i, uv.getX(i) * sx / size, uv.getY(i) * sy / size);
  }
  return g;
}
