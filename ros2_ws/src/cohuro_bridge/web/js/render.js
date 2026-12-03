// Photoreal renderer: HDRI image-based lighting, HDRI sky backdrop, PBR materials, skinned humans,
// GTAO ambient occlusion, bloom and SMAA. Reads simulator state; never writes to it.
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RGBELoader } from 'three/addons/loaders/RGBELoader.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import * as SkeletonUtils from 'three/addons/utils/SkeletonUtils.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { GTAOPass } from 'three/addons/postprocessing/GTAOPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { FullScreenQuad } from 'three/addons/postprocessing/Pass.js';
import { SMAAPass } from 'three/addons/postprocessing/SMAAPass.js';
import { surfaceMaterial, worldUV, boxUV } from './materials.js';
import { fetchBin, parseGLB } from './assets.js';
import { CANON, PARENT, HEIGHT, frames, strideSpeed, gesture } from './motion.js';
import { instantiate, spinWheels, modelMeta } from './urdf.js';
import { worldObject } from './world.js';
import { initMaterials, MAT, makeObstacle, makeRobot, makeChair, liftCar, stairFlight } from './props.js';
import { inRects, subtractRects, SLAB, floorOf, stairU, stairSteps, stairTread, boundary, WALL_T, DOOR_SWING } from './env.js';
import { sensorWorld, cameraIntrinsics, toWorld, lidarGrid } from './sensors.js';

// Scratch vectors, quaternions and matrices reused every frame, so the per-frame code allocates nothing.
const _qa = new THREE.Quaternion(), _qb = new THREE.Quaternion(), _qc = new THREE.Quaternion(), _qe = new THREE.Quaternion(), _qi = new THREE.Quaternion(), _qh = new THREE.Quaternion();
const _va = new THREE.Vector3(), _vb = new THREE.Vector3(), _vc = new THREE.Vector3(), _vd = new THREE.Vector3(), _ve = new THREE.Vector3();
const _r1 = new THREE.Vector3(), _r2 = new THREE.Vector3(), _r3 = new THREE.Vector3(), _r4 = new THREE.Vector3(), _r5 = new THREE.Vector3(), _r6 = new THREE.Vector3();
const _s1 = new THREE.Vector3(), _s2 = new THREE.Vector3(), _s3 = new THREE.Vector3(), _s4 = new THREE.Vector3(), _ma = new THREE.Matrix4(), _mb = new THREE.Matrix4();
const _gAt = new THREE.Vector3(), _gK = new THREE.Vector3(), _gP = new THREE.Vector3();   // a grip being tried (see _holdHand)
const _t1 = new THREE.Vector3(), _t2 = new THREE.Vector3(), _t3 = new THREE.Vector3(), _t4 = new THREE.Vector3(), _t5 = new THREE.Vector3();

// People's bones work out their world matrices on demand while people are posed (Renderer.update). The poses laid over
// the clips (head, arms, hands, feet on stairs) ask for bones' world positions and rotations several hundred times a
// person, and turn bones in between. three.js answers each question by recomputing the bone's whole chain of parents
// up to the scene, and each turn (updateMatrixWorld) by recomputing every bone below it, fingers included: together
// more than half of all the matrix work of a frame in a building full of seated people. So while posing:
//   - a turn only notes when the bone changed (_ch),
//   - a question brings the bone's chain up to date from the top, skipping every bone that was computed (_mw) after
//     it and its parent last changed.
// The numbers that come out are the same; nothing is computed twice or for nothing. Everything else (the renderer's
// own pass over the scene before it draws, sensors, code outside update) gets three.js's own behaviour, which
// recomputes all bones whatever these notes say. What the top bone hangs from (the person's holder and root) is not
// lazy: update brings it up to date before a person is posed, which also marks the top bone as changed.
let _posing = false, _tick = 1;
const _updateMatrixWorld = THREE.Object3D.prototype.updateMatrixWorld, _updateWorldMatrix = THREE.Object3D.prototype.updateWorldMatrix;
function boneFresh(b) {
  const p = b.parent; let ps = 0;
  if (p._lazy) { boneFresh(p); ps = p._mw; }
  if (b._mw > b._ch && b._mw > ps) return;
  if (b.matrixAutoUpdate) b.updateMatrix();
  b.matrixWorld.multiplyMatrices(p.matrixWorld, b.matrix);
  b._mw = ++_tick;
}
function lazyUpdateMatrixWorld(force) { if (_posing) this._ch = ++_tick; else _updateMatrixWorld.call(this, force); }
function lazyUpdateWorldMatrix(parents, children) { if (_posing && !children) boneFresh(this); else _updateWorldMatrix.call(this, parents, children); }
function lazyBone(b) { b._lazy = true; b._mw = 0; b._ch = 1; b.updateMatrixWorld = lazyUpdateMatrixWorld; b.updateWorldMatrix = lazyUpdateWorldMatrix; }
const _feet = { l: new THREE.Vector3(), r: new THREE.Vector3() }, _pitch = { l: 0, r: 0 };   // foot targets on stairs (_stairPose)
// Pedestrian skeleton (the animation library's): joints the renderer turns on top of the animation, by canonical name
const UAL_NAMES = { Head: 'Head', Neck: 'neck_01', RightArm: 'upperarm_r', RightForeArm: 'lowerarm_r', RightHand: 'hand_r' };
const LIB_HIP = 0.917;  // hip height (m) of the animation library's mannequin, which its clips were made for
// What a character material is, from its name (tools/people/blender_people.py names them after their assets)
const materialKind = m => m.name === 'skin' ? 'skin' : /^(high|low)-poly$/.test(m.name) ? 'eyes'
  : /^(eyebrow|eyelash)/.test(m.name) ? 'brow' : m.transparent && m.map ? 'hair' : 'other';
// Layer of fine detail that cameras show but range sensors (lidars, depth images) skip: people's eyes, eyebrows,
// eyelashes and the soft edges of their hair. A lidar would not resolve them, and they are a third of the draw calls
// of every person in every lidar render.
const DETAIL = 1;
// Skin: light reaching a little past the shadow line, red furthest (light scattered under the skin), instead of
// the hard falloff that makes skin look like plastic. Only the direct diffuse term changes.
const SKIN_WRAP = 'vec3( 0.5, 0.24, 0.16 )';
const LEATHER = /^shoes0[134]$/;  // MakeHuman's leather shoes and boots (the others are trainers)
// Clothing colours: each person gets their own (sRGB), keeping the garment's shading, weave and folds; some keep
// the outfit's own. A top and bottom of the same colour (a suit) stay matched.
const CLOTH = {
  top: [0xe8e6e1, 0xd9cfb8, 0x8d8f93, 0x3a3c40, 0x1c1c1e, 0x1f2a44, 0x2f4f9e, 0x7fa6c9, 0x1f6f73, 0x2e5136, 0x5c6136,
    0xc9a13b, 0xb5583c, 0xa82a2a, 0x6b1f2c, 0xd99aa6, 0x9b8fbf, 0x6a4a33, 0xb3a27a],
  bottom: [0x1e1e20, 0x37393d, 0x6e7075, 0x1f2740, 0x8f7d58, 0x55583a, 0x5a4030, 0x2a3a5a, 0x4d6d96],  // nothing skin-like
  suit: [0x1c1c1e, 0x2e3034, 0x1c2338, 0x50535a, 0x4a3a2c, 0xa89a7c],
};
const CLOTH_KEEP = [0.25, 0.35, 0.5];  // chance of keeping the outfit's colour: main top, bottom, second top
// Recolours the pixels of a garment that are close to its own main colour (clothRef, linear), so prints, piping,
// buttons and a white shirt under a jacket keep theirs. clothSlot: 0 main top, 1 bottom, 2 second top, 3 none.
const CLOTH_GLSL = `
  int cs = int( vClothSlot + 0.5 );
  if ( cs < 3 ) {
    vec4 cc = cs == 0 ? clothCol[ 0 ] : cs == 1 ? clothCol[ 1 ] : clothCol[ 2 ];
    vec3 cr = cs == 0 ? clothRef[ 0 ] : cs == 1 ? clothRef[ 1 ] : clothRef[ 2 ];
    const vec3 LW = vec3( 0.2126, 0.7152, 0.0722 );
    float L = max( dot( diffuseColor.rgb, LW ), 1e-4 ), L0 = max( dot( cr, LW ), 1e-4 );
    vec2 o = vec2( diffuseColor.r - diffuseColor.b, diffuseColor.g - 0.5 * ( diffuseColor.r + diffuseColor.b ) ) / L;
    vec2 o0 = vec2( cr.r - cr.b, cr.g - 0.5 * ( cr.r + cr.b ) ) / L0;
    float sat = length( o ), sat0 = length( o0 );
    float hue = sat * sat0 > 1e-4 ? 1.0 - dot( o, o0 ) / ( sat * sat0 ) : 0.0;
    float d = 0.35 * abs( log2( L / L0 ) ) + 0.6 * hue * min( sat, sat0 ) + 0.3 * abs( sat - sat0 );
    diffuseColor.rgb = mix( diffuseColor.rgb, min( cc.rgb * ( L / L0 ), vec3( 1.0 ) ), cc.a * ( 1.0 - smoothstep( 0.55, 1.1, d ) ) );
  }`;
// A copy of a clothing material whose shader recolours each garment (CLOTH_GLSL), driven by the per-vertex
// clothSlot attribute. All copies share one compiled shader program (same cache key).
function clothMaterial(base, col) {
  const m = base.clone(), ref = base.userData.cloth.ref;
  m.onBeforeCompile = sh => {
    sh.uniforms.clothCol = { value: col }; sh.uniforms.clothRef = { value: ref };
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nattribute float clothSlot;\nvarying float vClothSlot;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvClothSlot = clothSlot;');
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nuniform vec4 clothCol[ 3 ];\nuniform vec3 clothRef[ 3 ];\nvarying float vClothSlot;')
      .replace('#include <map_fragment>', '#include <map_fragment>' + CLOTH_GLSL);
  };
  m.customProgramCacheKey = () => 'cloth';
  return m;
}
// sRGB byte (0-255) -> linear value (0-1). mulberry32: seeded generator for each person's outfit colours.
const srgbToLinear = c => (c /= 255) <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
function mulberry32(a) { return () => { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }

// Sitting: the hips go this far behind the middle of the seat (m), so the back is near the backrest.
const SIT_BACK = 0.05;
// Closest point to p on the segment a-b (3-D), and the distance to it.
const closestOnSeg = (p, a, b) => { const ab = _s3.subVectors(b, a), t = clamp(_s4.subVectors(p, a).dot(ab) / Math.max(1e-9, ab.lengthSq()), 0, 1); return new THREE.Vector3().copy(a).addScaledVector(ab, t); };
const segDist = (p, a, b) => closestOnSeg(p, a, b).distanceTo(p);
// Is a point (sitter's frame) over the desk or table in front of them (seat.front), within `pad` of its edge?
const overSurface = (F, p, pad) => F.round ? Math.hypot(p.x, p.z - F.edge - F.round) < F.round + pad : p.z > F.edge - pad && p.z < F.edge + F.depth;
// Orthonormal frame (as a rotation matrix) with x along `dir` and y towards `ref`, or towards `alt` when `ref` is
// (nearly) parallel to `dir`.
function frame(m, dir, ref, alt) {
  const x = _s1.copy(dir).normalize(), y = _s2.copy(ref).addScaledVector(x, -x.dot(ref));
  if (y.lengthSq() < 1e-3) y.copy(alt).addScaledVector(x, -x.dot(alt));
  y.normalize();
  return m.makeBasis(x, y, _s3.crossVectors(x, y));
}
// A cardboard box (0.42 x 0.3 x 0.32 m) with a strip of tape.
const CARDBOARD = new THREE.MeshStandardMaterial({ color: 0xb08a5a, roughness: 0.85 }), TAPE = new THREE.MeshStandardMaterial({ color: 0xd9c9a3, roughness: 0.5 });
function makeBox() {
  const g = new THREE.Group(), b = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.3, 0.32), CARDBOARD), t = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.302, 0.322), TAPE);
  b.castShadow = t.castShadow = true; g.add(b, t); return g;
}
// A rollator: four wheels, a seat, and two grips at gripY (m); it faces +z with the grips at its back.
const FRAME = new THREE.MeshStandardMaterial({ color: 0x7a1d28, metalness: 0.6, roughness: 0.35 });
function makeWalker(gripY) {
  const g = new THREE.Group(), s = gripY / 0.86, wheels = [];
  const tube = (a, b, r = 0.013, m = FRAME) => {
    const A = new THREE.Vector3(...a).multiplyScalar(s), B = new THREE.Vector3(...b).multiplyScalar(s), c = new THREE.Mesh(new THREE.CylinderGeometry(r, r, A.distanceTo(B), 8), m);
    c.position.copy(A).add(B).multiplyScalar(0.5); c.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), B.clone().sub(A).normalize()); c.castShadow = true; g.add(c);
  };
  for (const sg of [-1, 1]) {
    tube([sg * 0.23, 0.86, -0.15], [sg * 0.25, 0.1, -0.2]);                 // back leg
    tube([sg * 0.23, 0.8, -0.1], [sg * 0.24, 0.1, 0.3]);                    // front leg
    tube([sg * 0.23, 0.86, -0.19], [sg * 0.23, 0.86, -0.06], 0.019, MAT.black);  // grip
    for (const z of [-0.2, 0.3]) {
      const w = new THREE.Mesh(new THREE.CylinderGeometry(0.09 * s, 0.09 * s, 0.035 * s, 16).rotateZ(Math.PI / 2), MAT.black);
      const p = new THREE.Group(); p.position.set(sg * 0.25 * s, 0.09 * s, z * s); w.castShadow = true; p.add(w); g.add(p); wheels.push(w);
    }
  }
  tube([-0.24, 0.55, -0.17], [0.24, 0.55, -0.17]);
  const seat = new THREE.Mesh(new THREE.BoxGeometry(0.44 * s, 0.025 * s, 0.24 * s), MAT.black); seat.position.set(0, 0.56 * s, 0.05 * s); seat.castShadow = true; g.add(seat);
  g.userData.wheels = wheels; g.userData.s = s;
  return g;
}

// Replace three.js's Lambert diffuse term with wrapped lighting for skin materials (see SKIN_WRAP).
// Depth images for RGB-D cameras: writes each pixel's distance along the camera's viewing axis (metres, the z of a
// ROS depth image) into the red channel of a float render target. Includes the skinning chunks, so animated people
// are drawn in their current pose when this is used as the scene's override material.
function depthMaterial() {
  return new THREE.ShaderMaterial({
    side: THREE.DoubleSide,
    vertexShader: `#include <common>
#include <skinning_pars_vertex>
varying float vDepth;
void main() {
  #include <skinbase_vertex>
  #include <begin_vertex>
  #include <skinning_vertex>
  #include <project_vertex>
  vDepth = -mvPosition.z;
}`,
    fragmentShader: 'varying float vDepth;\nvoid main() { gl_FragColor = vec4(vDepth, 0.0, 0.0, 1.0); }',
  });
}

// Depth at a fractional pixel position (pixel centres at integer + 0.5 -> here at integers) in one image of a float
// depth atlas (one float per pixel, 0 = nothing; the image is w x h pixels starting at column x0 of rows `stride`
// pixels long). On a flat surface 1/depth changes linearly across the image, so the depth of the nearest pixel is
// carried to the exact position with the gradient of 1/depth of that pixel's own surface: per axis, the step towards
// the position when the nearest pixel and that neighbour lie on one plane (three pixels in a line), else the step from
// the other side (the position is past the edge of the nearest pixel's surface: a person in front of a wall, the
// floor meeting a wall), else the average of both sides across a small step (a light panel 1 cm below the ceiling),
// else none. Exact on planes (a floor seen at a grazing angle, right up to the wall, included), and no point floats
// between a person and the wall behind them. Called for every lidar ray, so written without closures.
let _buf, _stride, _x0, _w, _h, _tol;
function _inv(i, j) {
  if (i < 0 || j < 0 || i >= _w || j >= _h) return 0;
  const v = _buf[j * _stride + _x0 + i];
  return v > 0 ? 1 / v : 0;
}
const _line = (p, q, r) => p > 0 && q > 0 && r > 0 && Math.abs(p - 2 * q + r) <= _tol;
// change of 1/depth per pixel along (di, dj) at pixel (ni, nj) of 1/depth v
function _grad(ni, nj, v, di, dj) {
  const f1 = _inv(ni + di, nj + dj), b1 = _inv(ni - di, nj - dj);
  if (_line(v, f1, _inv(ni + 2 * di, nj + 2 * dj)) || _line(b1, v, f1)) return f1 - v;
  if (_line(_inv(ni - 2 * di, nj - 2 * dj), b1, v)) return v - b1;
  const gf = f1 - v, gb = v - b1;
  return f1 > 0 && b1 > 0 && gf * gb > 0 && Math.max(gf / gb, gb / gf) < 1.5 ? (gf + gb) / 2 : 0;
}
function sampleDepth(buf, stride, x0, w, h, fx, fy) {
  _buf = buf; _stride = stride; _x0 = x0; _w = w; _h = h;
  const ni = Math.max(0, Math.min(w - 1, Math.round(fx))), nj = Math.max(0, Math.min(h - 1, Math.round(fy))), v = _inv(ni, nj);
  if (!v) return 0;
  _tol = 3e-4 * v;
  const dx = fx - ni, dy = fy - nj;
  const r = v + _grad(ni, nj, v, dx < 0 ? -1 : 1, 0) * Math.abs(dx) + _grad(ni, nj, v, 0, dy < 0 ? -1 : 1) * Math.abs(dy);
  return 1 / (r > 0 ? r : v);
}

// Lidars: the same depth along the viewing axis as depthMaterial, but double-sided, so one-sided surfaces such as the
// ceiling are seen from either side. Skinning-aware, so people are measured in their current pose.
function rangeMaterial() {
  const m = depthMaterial();
  m.side = THREE.DoubleSide;
  return m;
}

// Read-back of sensor images. Reading a render target makes the page wait until the GPU has finished everything queued
// before it, and float images are read as RGBA (16 bytes a pixel) though only red is used: on an integrated GPU a
// 640 x 400 colour and depth image took 41 ms. So a small pass first packs what is needed into an RGBA8 target:
//   float  red only, as the 4 bytes of the float (exact; little-endian, so the bytes are a Float32Array), optionally
//          flipped to image row order (top first) and with values outside [lo, hi] as NaN (depth range)
//   rgb    colour as rgb8 bytes in image row order: 3 bytes a pixel, 4 to a texel (images whose width * 3 is a
//          multiple of 4; others use rgba)
//   rgba   colour flipped to image row order, alpha 255 (for the JPEG encoder)
// Sensors then read asynchronously (_readAsync: a pixel buffer and a fence), so nothing waits for the GPU at all, and
// everything read in one frame comes back in one copy (see _readAsync).
// three.js compiles ShaderMaterial as GLSL ES 3.00 on WebGL2, hence texelFetch and floatBitsToUint.
const PACK_VERT = 'void main() { gl_Position = vec4(position.xy, 0.0, 1.0); }';
const PACK_FRAG = {
  float: `uniform sampler2D tSrc; uniform int flip, range; uniform float lo, hi;
void main() {
  ivec2 p = ivec2(gl_FragCoord.xy);
  if (flip == 1) p.y = textureSize(tSrc, 0).y - 1 - p.y;
  float v = texelFetch(tSrc, p, 0).r;
  uint b = floatBitsToUint(v);
  if (range == 1 && !(v >= lo && v <= hi)) b = 0x7fc00000u;
  gl_FragColor = vec4(float(b & 255u), float((b >> 8u) & 255u), float((b >> 16u) & 255u), float(b >> 24u)) / 255.0;
}`,
  rgb: `uniform sampler2D tSrc;
void main() {
  ivec2 o = ivec2(gl_FragCoord.xy);
  int y = textureSize(tSrc, 0).y - 1 - o.y;
  vec4 c;
  for (int i = 0; i < 4; i++) {
    int k = o.x * 4 + i, x = k / 3, ch = k - x * 3;
    vec4 px = texelFetch(tSrc, ivec2(x, y), 0);
    c[i] = ch == 0 ? px.r : (ch == 1 ? px.g : px.b);
  }
  gl_FragColor = c;
}`,
  rgba: `uniform sampler2D tSrc;
void main() {
  ivec2 o = ivec2(gl_FragCoord.xy);
  gl_FragColor = vec4(texelFetch(tSrc, ivec2(o.x, textureSize(tSrc, 0).y - 1 - o.y), 0).rgb, 1.0);
}`,
  // A lidar's rays, resolved on the GPU: sampleDepth above in GLSL, one output pixel per ray (x: its column of
  // azimuths, y: its row of elevations) holding the ray's range as the 4 bytes of a float (0: nothing there). So a
  // sweep reads back 4 bytes a ray instead of its whole depth atlas, and the page is left with the range check,
  // the noise and the points. tSrc: the atlas. tRay (see _resolveRays): row 0 has, per column, where the ray
  // crosses its sector's image (pixels across, x on the image plane, 1 / cos of the angle from the sector's axis)
  // and the sector's first atlas column; row 1 has tan(elevation) per row. size, bottom, top: a sector's size in
  // pixels and its vertical extent on the image plane. Single precision, where the page computes in double: ranges
  // agree to a few micrometres (the atlas itself is single precision).
  rays: `uniform sampler2D tSrc, tRay; uniform ivec2 size; uniform float bottom, top;
int X0; float TOL;
float inv(int i, int j) {
  if (i < 0 || j < 0 || i >= size.x || j >= size.y) return 0.0;
  float v = texelFetch(tSrc, ivec2(X0 + i, j), 0).r;
  return v > 0.0 ? 1.0 / v : 0.0;
}
bool line(float p, float q, float r) { return p > 0.0 && q > 0.0 && r > 0.0 && abs(p - 2.0 * q + r) <= TOL; }
float grad(int ni, int nj, float v, int di, int dj) {
  float f1 = inv(ni + di, nj + dj), b1 = inv(ni - di, nj - dj);
  if (line(v, f1, inv(ni + 2 * di, nj + 2 * dj)) || line(b1, v, f1)) return f1 - v;
  if (line(inv(ni - 2 * di, nj - 2 * dj), b1, v)) return v - b1;
  float gf = f1 - v, gb = v - b1;
  return f1 > 0.0 && b1 > 0.0 && gf * gb > 0.0 && max(gf / gb, gb / gf) < 1.5 ? (gf + gb) * 0.5 : 0.0;
}
void main() {
  ivec2 p = ivec2(gl_FragCoord.xy);
  vec4 c = texelFetch(tRay, ivec2(p.x, 0), 0);
  float fx = c.r, x = c.g, y = texelFetch(tRay, ivec2(p.y, 1), 0).r * c.b;
  float fy = (y - bottom) / (top - bottom) * float(size.y) - 0.5;
  int ni = clamp(int(floor(fx + 0.5)), 0, size.x - 1), nj = clamp(int(floor(fy + 0.5)), 0, size.y - 1);
  X0 = int(c.a + 0.5);
  float v = inv(ni, nj), d = 0.0;
  if (v > 0.0) {
    TOL = 3e-4 * v;
    float dx = fx - float(ni), dy = fy - float(nj);
    float r = v + grad(ni, nj, v, dx < 0.0 ? -1 : 1, 0) * abs(dx) + grad(ni, nj, v, 0, dy < 0.0 ? -1 : 1) * abs(dy);
    d = (1.0 / (r > 0.0 ? r : v)) * sqrt(1.0 + x * x + y * y);
  }
  uint b = floatBitsToUint(d);
  gl_FragColor = vec4(float(b & 255u), float((b >> 8u) & 255u), float((b >> 16u) & 255u), float(b >> 24u)) / 255.0;
}`,
};
// Read-backs of one frame share a pixel buffer of this many bytes (a read that is larger gets its own).
const READ_BATCH = 4 << 20;

function skinShader(shader) {
  shader.fragmentShader = shader.fragmentShader.replace('#include <lights_physical_pars_fragment>',
    THREE.ShaderChunk.lights_physical_pars_fragment.replace('reflectedLight.directDiffuse += irradiance * BRDF_Lambert( material.diffuseColor );',
      `vec3 wrapped = saturate( ( vec3( dot( geometryNormal, directLight.direction ) ) + ${SKIN_WRAP} ) / ( 1.0 + ${SKIN_WRAP} ) );
      reflectedLight.directDiffuse += wrapped * directLight.color * BRDF_Lambert( material.diffuseColor );`));
}
// Lighting moods. Outdoor: an HDR sky (assets/<name>.hdr) lights the scene and is the backdrop, with a sun whose
// direction is found in the sky image; sun / hemi are light intensities, exposure the tone-mapping exposure, fog
// the distance fog colour, lamps switches the street lamps on. Indoor: a neutral room environment, a key light and
// point lights under the ceiling, in the colour given.
const HDRI = { day: 'royal_esplanade', sunset: 'venice_sunset', overcast: 'pedestrian_overpass', night: 'moonless_golf' };
const OUTDOOR = {
  day: { sun: 3.2, sunColor: 0xfff3e2, exposure: 0.85, fog: 0xc9d6e2, hemi: 0.25 },
  sunset: { sun: 2.4, sunColor: 0xffb070, exposure: 0.95, fog: 0xd9b89a, hemi: 0.2 },
  overcast: { sun: 0.6, sunColor: 0xe8eef5, exposure: 1.1, fog: 0xbfc6cc, hemi: 0.5 },
  night: { sun: 0.05, sunColor: 0x8fa6ff, exposure: 1.05, fog: 0x0b0e14, hemi: 0.03, lamps: true },
};
const INDOOR = {
  bright: { color: 0xf4f7ff, key: 1.1, point: 5, exposure: 0.62 },
  warm: { color: 0xffd6a5, key: 0.9, point: 5, exposure: 0.55 },
  dim: { color: 0xffc58a, key: 0.35, point: 3, exposure: 0.42 },
};
const clamp = (v, a, b) => v < a ? a : v > b ? b : v;
const lerpAngle = (a, b, t) => { let d = ((b - a + Math.PI) % (Math.PI * 2) + Math.PI * 2) % (Math.PI * 2) - Math.PI; return a + d * t; };
const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };  // 0 below a, 1 above b

// The 3D view. Scene layout: `world` (floor, walls, furniture, city; rebuilt by setWorld), `dyn` (people and robots,
// kept in step with the Sim by sync), `overlay` (personal space, paths, goals, regions, selection ring...).
// main.js calls, each frame: update(sim, alpha, dt) to pose everything, then render().
// show: which overlays are on (View menu). camMode: 'orbit' | 'top' | 'follow' | 'pov' | 'human'.
export class Renderer {
  constructor(canvas, assets = 'assets/') {
    this.assets = assets;
    const r = this.renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance', preserveDrawingBuffer: false });
    // A lost WebGL context (a driver reset, the computer waking up) takes the pixel buffers and fences of the sensor
    // read-backs with it: three.js rebuilds what it made, these are ours. Reads under way are given up (their sensors
    // measure again at their next turn) rather than handed over empty, and the buffers are not used again.
    canvas.addEventListener('webglcontextlost', () => { this._reads = []; this._batch = null; this._pbo = new Map(); this._readNeed = 0; });
    // What the GPU itself made is gone as well when the context comes back, and three.js cannot upload it again: the
    // environment maps that light the scene (filtered from the room or the sky on the GPU). Without them the view and
    // the camera images stay dark. Make them again and apply the lighting; the shadow map is drawn again too.
    canvas.addEventListener('webglcontextrestored', () => {
      this.roomEnv = null;
      for (const H of Object.values(this.hdrCache || {})) { H.tex.needsPMREMUpdate = true; H.env = this.pmrem.fromEquirectangular(H.tex).texture; }
      r.shadowMap.needsUpdate = true;
      if (this.env) this._lighting(this.env).catch(e => console.warn('Lighting after a restored WebGL context:', e));
    });
    r.outputColorSpace = THREE.SRGBColorSpace;
    r.toneMapping = THREE.ACESFilmicToneMapping;
    r.shadowMap.enabled = true; r.shadowMap.type = THREE.PCFSoftShadowMap;
    // The GPU the browser draws with (View -> Render quality shows it), and whether it is software WebGL (no GPU).
    const gl = r.getContext(), dbg = gl.getExtension('WEBGL_debug_renderer_info'), name = dbg ? gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER);
    this.gpu = String(name).replace(/^ANGLE \([^,]*,\s*(.+?),\s*[^,]*\)$/, '$1').replace(/\/PCIe.*$|\s*\(0x[0-9a-f]+\)|\s*Direct3D.*$/gi, '').trim();
    this.gpuSoftware = /swiftshader|llvmpipe|softpipe|software|basic render/i.test(name);
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(50, 1, 0.05, 600); this.camera.layers.enable(DETAIL);
    this.camera.position.set(-14, 13, 18);
    this.controls = new OrbitControls(this.camera, canvas);
    this.controls.enableDamping = true; this.controls.maxPolarAngle = Math.PI * 0.49; this.controls.minDistance = 1.5; this.controls.maxDistance = 90;
    this.pmrem = new THREE.PMREMGenerator(r);
    this.world = new THREE.Group(); this.scene.add(this.world);
    this.dyn = new THREE.Group(); this.scene.add(this.dyn);
    this.overlay = new THREE.Group(); this.scene.add(this.overlay);
    this.avatars = new Map(); this.robotMeshes = new Map();
    this.hdrCache = {}; this.quality = 'medium'; this.camMode = 'orbit'; this.selected = null;
    // sensors: the sensor-ray overlay (View menu), off by default; it reads the SensorHub that main.js sets here.
    this.show = { space: true, paths: true, trails: false, regions: true, groups: true, sensors: false };
    this.sensors = null; this.povSensor = null;
    this.clock = new THREE.Clock();
    initMaterials(assets);
    this._initLights(); this._initComposer(); this._initOverlayAssets();
  }

  _initLights() {
    this.sun = new THREE.DirectionalLight(0xffffff, 3); this.sun.castShadow = true;
    this.sun.shadow.bias = -0.0003; this.sun.shadow.normalBias = 0.02; this.sun.shadow.radius = 3;
    this.scene.add(this.sun, this.sun.target);
    this.hemi = new THREE.HemisphereLight(0xdde8ff, 0x5a5048, 0.3); this.scene.add(this.hemi);
  }

  // Post-processing chain: scene render -> GTAO (ambient occlusion in corners and under furniture) -> bloom (glowing
  // lights, such as street lamps at night) -> tone mapping and colour output -> SMAA anti-aliasing.
  _initComposer() {
    const r = this.renderer;
    this.composer = new EffectComposer(r);
    this.renderPass = new RenderPass(this.scene, this.camera);
    this.gtao = new GTAOPass(this.scene, this.camera, 2, 2);
    this.gtao.updateGtaoMaterial({ radius: 0.45, distanceExponent: 1.5, thickness: 1.5, scale: 1.1, samples: 12 });
    this.gtao.updatePdMaterial({ lumaPhi: 10, depthPhi: 2, normalPhi: 3, radius: 6, rings: 2, samples: 12 });
    this.gtao.blendIntensity = 0.85;
    // The occlusion is computed from the scene render's own depth (normals rebuilt from it), instead of drawing the
    // whole scene a second time for a normal and depth buffer: that second draw cost as much as the first. The
    // composer's two buffers alternate between frames, so each gets a depth texture and the pass reads the one the
    // scene was just drawn into. (Glass and the overlays on the floor write no depth, so they are seen through, as before.)
    for (const rt of [this.composer.renderTarget1, this.composer.renderTarget2]) rt.depthTexture = new THREE.DepthTexture(2, 2);
    this.gtao.setGBuffer(this.composer.renderTarget1.depthTexture);
    const gtaoRender = this.gtao.render.bind(this.gtao);
    this.gtao.render = (r, write, read, ...a) => {
      this.gtao.gtaoMaterial.uniforms.tDepth.value = this.gtao.pdMaterial.uniforms.tDepth.value = read.depthTexture;
      gtaoRender(r, write, read, ...a);
    };
    // Threshold 2: only what is brighter than white glows (lamps at night), so white walls and paving keep clean edges.
    this.bloom = new UnrealBloomPass(new THREE.Vector2(2, 2), 0.25, 0.5, 2);
    this.smaa = new SMAAPass(2, 2);
    this.output = new OutputPass();
    for (const p of [this.renderPass, this.gtao, this.bloom, this.output, this.smaa]) this.composer.addPass(p);
  }

  // Render quality: pixel ratio, ambient occlusion and bloom (off on 'low'), and the sun's shadow map size.
  setQuality(q) {
    this.quality = q;
    const dpr = window.devicePixelRatio || 1;
    this.renderer.setPixelRatio(q === 'high' ? Math.min(dpr, 2) : q === 'medium' ? Math.min(dpr, 1.5) : 1);
    this.gtao.enabled = q !== 'low';
    this.bloom.enabled = q !== 'low';
    if (q === 'high') this.gtao.updateGtaoMaterial({ samples: 16 }); else this.gtao.updateGtaoMaterial({ samples: 8 });
    const sz = q === 'high' ? 4096 : q === 'medium' ? 2048 : 1024;
    if (this.sun.shadow.mapSize.x !== sz) { this.sun.shadow.mapSize.set(sz, sz); this.sun.shadow.map?.dispose(); this.sun.shadow.map = null; }
    this.resize(this.w || 2, this.h || 2);
  }

  resize(w, h) {
    this.w = w; this.h = h;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h; this.camera.updateProjectionMatrix();
    const pr = this.renderer.getPixelRatio();
    this.composer.setPixelRatio(pr); this.composer.setSize(w, h);
  }

  // ---------- assets ----------
  // Pedestrians: MakeHuman characters (CC0 assets, generated by tools/people/) in assets/people/, all on the
  // skeleton of the Universal Animation Library (Quaternius, CC0), walking with its clips (assets/anim/ual.glb) and
  // standing, talking, jogging and running with this project's own (assets/anim/stand_run.glb). Gestures, looking at robots and holding a phone are laid over them
  // procedurally (motion.js), which also animates everyone when the clips are missing.
  async loadHumans(onProgress) {
    const json = async u => { try { const r = await fetch(u, { cache: 'no-store' }); return r.ok ? await r.json() : []; } catch { return []; } };
    // clips: the library's walks and this project's own standing, talking and running (tools/people/make_clips.py);
    // a clip in the second file replaces one of the same name in the first
    const libs = [];
    for (const f of ['ual.glb', 'stand_run.glb']) {
      try { libs.push(await parseGLB(await fetchBin(this.assets + 'anim/' + f))); }
      catch (e) { this.onWarn?.(`Animation clips ${f} not loaded (${e.message}); using the built-in procedural clips instead.`); }
    }
    const people = await json(this.assets + 'people/index.json');
    const list = (Array.isArray(people) ? people : []).filter(it => it?.file);
    let done = 0;
    const loaded = await Promise.all(list.map(async it => {
      try { return { it, g: await parseGLB(await fetchBin(this.assets + 'people/' + it.file)) }; }
      catch (e) { this.onWarn?.(`Character ${it.file} not loaded: ${e.message}`); return null; }
      finally { onProgress?.(++done / list.length); }
    }));
    this.walkSpeed = strideSpeed('walk'); this.runSpeed = strideSpeed('run');
    this.bodies = { man: [], woman: [], mannequin: [], child: [], elder: [] };
    for (const x of loaded) {
      if (!x) continue;
      try { const b = this._prepPerson(x.g.scene, x.it, libs); for (const c of [].concat(x.it.category)) (this.bodies[c] ||= []).push(b); }
      catch (e) { this.onWarn?.(`Character ${x.it.file} not used: ${e.message}`); }
    }
    if (!this.bodies.man.length && !this.bodies.woman.length) throw new Error('no pedestrian characters could be loaded (assets/people)');
    for (const c of ['man', 'woman']) if (!this.bodies[c].length) this.bodies[c] = this.bodies[c === 'man' ? 'woman' : 'man'];
    for (const c of ['child', 'elder']) if (!this.bodies[c].length) this.bodies[c] = [...this.bodies.man, ...this.bodies.woman];
    if (!this.bodies.mannequin.length) this.bodies.mannequin = this.bodies.man;
  }

  // A character on the animation library's skeleton (its bones and rest rotations, see tools/people/fit_skeleton.py),
  // so the library's clips apply as they are. Only the hips' height is scaled to the
  // character's legs; the other bones keep the character's lengths (any translation tracks are dropped).
  _prepPerson(scene, it, libs) {
    scene.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(scene, true);
    const body = scene.getObjectByName('Human'), height = body ? new THREE.Box3().setFromObject(body, true).max.y - box.min.y : box.max.y - box.min.y;  // stature without the hair
    const pelvis = scene.getObjectByName('pelvis');
    if (!pelvis) throw new Error('no pelvis bone (characters come from tools/people)');
    const k = pelvis.getWorldPosition(new THREE.Vector3()).y / LIB_HIP;
    const bones = new Set(); scene.traverse(o => { if (o.isBone) bones.add(o.name); if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; o.frustumCulled = false; } });
    this._prepMaterials(scene, pelvis.getWorldPosition(new THREE.Vector3()).y);
    const fit = clip => new THREE.AnimationClip(clip.name, clip.duration, clip.tracks.flatMap(t => {
      const [node, prop] = t.name.split('.');
      if (!bones.has(node)) return [];
      if (prop === 'quaternion') return [t];
      if (prop !== 'position' || node !== 'pelvis') return [];
      const c = t.clone(); for (let i = 0; i < c.values.length; i++) c.values[i] *= k; return [c];
    }));
    // procedural clips, baked on a copy of the skeleton
    const copy = SkeletonUtils.clone(scene), T = this._restInfo(copy, this._rig(copy), height), s = height / HEIGHT;
    const clips = { run: this._bakeMotion('run', T) };
    let walkSpeed = this.walkSpeed * s;
    // clips by name: walk, walk_formal (library), idle, talk, run, run_fast (own), each with its ground speed
    const by = {}, speed = {};
    for (const lib of libs) lib.animations.forEach((c, i) => { by[c.name] = c; speed[c.name] = lib.parser?.json?.animations?.[i]?.extras?.speed || 0; });
    let runSpeed = this.runSpeed * s, fastSpeed = 0;
    if (by.idle && by.walk) {
      Object.assign(clips, { idle: fit(by.idle), walk: fit(it.formal && by.walk_formal ? by.walk_formal : by.walk) });
      if (by.talk) clips.talk = fit(by.talk);
      if (by.run && speed.run) { clips.run = fit(by.run); runSpeed = speed.run * k; }
      if (by.sit) clips.sit = fit(by.sit);
      if (by.sit_talk) clips.sitTalk = fit(by.sit_talk);
      if (by.run_fast && speed.run_fast) { clips.fast = fit(by.run_fast); fastSpeed = speed.run_fast * k; }
      walkSpeed = speed.walk * k;
    } else Object.assign(clips, { idle: this._bakeMotion('idle', T), walk: this._bakeMotion('walk', T) });
    return { scene, category: it.category, file: it.file, clips, names: UAL_NAMES, height, minY: box.min.y, yawOff: 0, walkSpeed, runSpeed, fastSpeed };
  }

  // Shading of the MakeHuman materials: soft skin (skinShader); hair drawn as a depth-writing cut-out plus a blended
  // copy for its soft edges (blended hair cards alone sort wrongly and show through each other); opaque eyes.
  _prepMaterials(scene, hipY) {
    const hair = [];
    scene.traverse(o => {
      if (!o.isMesh || Array.isArray(o.material)) return;
      const m = o.material, kind = materialKind(m);
      if (kind === 'skin') { m.onBeforeCompile = skinShader; m.customProgramCacheKey = () => 'skin'; }
      else if (kind === 'eyes') Object.assign(m, { transparent: false, depthWrite: true, alphaTest: 0.5 });
      else if (kind === 'hair' && o.isSkinnedMesh) { m.roughness = 0.55; hair.push(o); }  // a little sheen
      else if (kind === 'other' && LEATHER.test(m.name)) m.roughness = 0.4;
      else if (kind === 'other' && m.map?.image && !/^(shoes|fedora)/.test(m.name)) this._clothSlots(o, hipY);  // hats and shoes keep theirs
    });
    for (const o of hair) {
      const edge = new THREE.SkinnedMesh(o.geometry, Object.assign(o.material.clone(), { transparent: true, depthWrite: false, alphaTest: 0 }));
      Object.assign(o.material, { transparent: false, depthWrite: true, alphaTest: 0.5 });
      edge.name = o.name + '_edge'; edge.position.copy(o.position); edge.quaternion.copy(o.quaternion); edge.scale.copy(o.scale);
      edge.bind(o.skeleton, o.bindMatrix); edge.userData.hairEdge = true; edge.receiveShadow = true; edge.frustumCulled = false;
      o.parent.add(edge);
    }
    // Transparent double-sided parts (eyelashes, brows, the hair's soft edges: thin cards) in one pass. three.js
    // otherwise draws each twice, back faces then front, and marks its material changed before each: the shader
    // program was looked up again for every such part of every person, in the view and in every camera image.
    scene.traverse(o => { if (o.isMesh && !Array.isArray(o.material) && o.material.transparent && o.material.side === THREE.DoubleSide) o.material.forceSinglePass = true; });
  }

  // Which garment each vertex of a clothing mesh belongs to (attribute clothSlot), and each garment's main colour
  // (material.userData.cloth). Garments are made of the mesh's separate pieces: the largest above the hips is the
  // main top, and other pieces above of the same fabric (lapels, cuffs) go with it; pieces of another fabric are a
  // second top (a shirt under a jacket). Below the hips likewise for the bottom, whose other fabrics (a belt) keep
  // their colours, as do small pieces (buttons) and pieces from legs to chest (overalls, a shirt sewn to jeans).
  _clothSlots(mesh, hipY) {
    const g = mesh.geometry, pos = g.attributes.position, uv = g.attributes.uv, idx = g.index, n = pos.count;
    if (!idx || !uv) return;
    const parent = new Int32Array(n).map((_, i) => i);
    const find = i => { while (parent[i] !== i) i = parent[i] = parent[parent[i]]; return i; };
    const join = (a, b) => { a = find(a); b = find(b); if (a !== b) parent[Math.max(a, b)] = Math.min(a, b); };
    const at = new Map();  // the mesh is split at texture seams: rejoin vertices that share a position
    for (let i = 0; i < n; i++) {
      const key = `${Math.round(pos.getX(i) * 1e4)},${Math.round(pos.getY(i) * 1e4)},${Math.round(pos.getZ(i) * 1e4)}`;
      const j = at.get(key); if (j === undefined) at.set(key, i); else join(i, j);
    }
    for (let t = 0; t < idx.count; t += 3) { join(idx.getX(t), idx.getX(t + 1)); join(idx.getX(t), idx.getX(t + 2)); }
    const pieces = new Map();
    for (let i = 0; i < n; i++) {
      const r = find(i), y = pos.getY(i);
      let p = pieces.get(r); if (!p) pieces.set(r, p = { y: 0, lo: y, hi: y, verts: [] });
      p.y += y; p.lo = Math.min(p.lo, y); p.hi = Math.max(p.hi, y); p.verts.push(i);
    }
    // colours: the median of the texture under a set of vertices (linear)
    const S = 128, cv = document.createElement('canvas'); cv.width = cv.height = S;
    const cx = cv.getContext('2d', { willReadFrequently: true }); cx.drawImage(mesh.material.map.image, 0, 0, S, S);
    const px = cx.getImageData(0, 0, S, S).data;
    const texel = i => 4 * (Math.min(S - 1, Math.max(0, Math.floor(uv.getY(i) * S))) * S + Math.min(S - 1, Math.max(0, Math.floor(uv.getX(i) * S))));
    const colourOf = verts => {
      const at = verts.map(texel), med = c => { const a = at.map(j => px[j + c]).sort((x, y) => x - y); return srgbToLinear(a[a.length >> 1]); };
      return new THREE.Vector3(med(0), med(1), med(2));
    };
    const lum = c => Math.max(1e-4, 0.2126 * c.x + 0.7152 * c.y + 0.0722 * c.z);
    const alike = (a, b) => Math.abs(Math.log2(lum(a) / lum(b))) < 0.6 && a.clone().divideScalar(lum(a)).distanceTo(b.clone().divideScalar(lum(b))) < 0.35;
    const tops = [], bottoms = [];
    for (const p of pieces.values()) {
      if (p.verts.length < 0.03 * n || (p.hi > hipY + 0.25 && p.lo < hipY - 0.25)) continue;
      p.ref = colourOf(p.verts);
      (p.y / p.verts.length > hipY ? tops : bottoms).push(p);
    }
    if (!tops.length && !bottoms.length) return;
    const slot = new Float32Array(n).fill(3), mark = (p, k) => { for (const v of p.verts) slot[v] = k; };
    for (const [list, main, other] of [[tops, 0, 2], [bottoms, 1, 3]]) {
      list.sort((a, b) => b.verts.length - a.verts.length);
      list.forEach((p, i) => mark(p, i === 0 || alike(p.ref, list[0].ref) ? main : other));
    }
    g.setAttribute('clothSlot', new THREE.BufferAttribute(slot, 1));
    const members = [[], [], []];
    for (let i = 0; i < n; i++) if (slot[i] < 3) members[slot[i]].push(i);
    const ref = members.map(m => m.length ? colourOf(m) : new THREE.Vector3(0.5, 0.5, 0.5));
    // a top and bottom of about the same colour are a set (a suit)
    mesh.material.userData.cloth = { ref, matched: members[0].length > 0 && members[1].length > 0 && alike(ref[0], ref[1]) };
  }

  // Skeleton of a body, keyed by canonical joint name (motion.js). Understands the canonical names and the
  // Unreal-style names of the animation library's skeleton.
  _rig(root) {
    const bones = []; root.traverse(o => { if (o.isBone) bones.push(o); });
    const Q = { pelvis: 'Hips', spine_01: 'Spine', spine_02: 'Spine1', spine_03: 'Spine2', neck_01: 'Neck', Head: 'Head' };
    for (const [s, S] of [['l', 'Left'], ['r', 'Right']]) Object.assign(Q, {
      ['clavicle_' + s]: S + 'Shoulder', ['upperarm_' + s]: S + 'Arm', ['lowerarm_' + s]: S + 'ForeArm', ['hand_' + s]: S + 'Hand',
      ['middle_01_' + s]: S + 'HandMiddle1', ['thigh_' + s]: S + 'UpLeg', ['calf_' + s]: S + 'Leg', ['foot_' + s]: S + 'Foot', ['ball_' + s]: S + 'ToeBase',
    });
    const B = new Map();
    for (const b of bones) {
      const n = b.name, c = CANON[n] ? n : Q[n];
      if (c && !B.has(c)) B.set(c, b);
    }
    for (const need of ['Hips', 'Head', 'LeftUpLeg', 'LeftLeg', 'LeftFoot', 'RightUpLeg', 'RightLeg', 'RightFoot', 'LeftArm', 'RightArm'])
      if (!B.has(need)) throw new Error(`no ${need} bone (characters come from tools/people)`);
    return B;
  }

  // Bends the body's rest pose into the canonical T-pose (each limb pointing the way the canonical one does) and
  // records rest-pose world rotations and positions. Retargeting then applies the canonical rotation deltas.
  _restInfo(root, B, height) {
    root.updateMatrixWorld(true);
    const wp = o => o.getWorldPosition(new THREE.Vector3()), wq = o => o.getWorldQuaternion(new THREE.Quaternion());
    const next = c => { for (let k = Object.keys(PARENT).filter(x => PARENT[x] === c); k.length; k = k.flatMap(x => Object.keys(PARENT).filter(y => PARENT[y] === x))) { const m = k.find(x => B.has(x)); if (m) return m; } return null; };
    for (const b of Object.keys(CANON)) {
      const c = /Shoulder|Arm|Hand|Leg|Foot|Hips|Spine|Neck/.test(b) ? next(b) : null;
      const tb = B.get(b), tc = c && B.get(c);
      if (!tb || !tc) continue;
      const ds = new THREE.Vector3(...CANON[c]).sub(new THREE.Vector3(...CANON[b])).normalize();
      const dt = wp(tc).sub(wp(tb));
      if (dt.lengthSq() < 1e-12) continue; dt.normalize();
      const nq = new THREE.Quaternion().setFromUnitVectors(dt, ds).multiply(wq(tb)), pq = wq(tb.parent).invert();
      tb.quaternion.copy(pq.multiply(nq)); tb.updateMatrixWorld(true);
    }
    const rot = new Map(), pos = new Map();
    for (const [k, b] of B) { rot.set(k, wq(b)); pos.set(k, wp(b)); }
    return { root, B, rot, pos, height, hipsPos: wp(B.get('Hips')) };
  }

  // Bakes a canonical clip (motion.js) onto a body: world-rotation deltas become local bone rotations, and the hips
  // follow the canonical hips offset scaled to the body's height.
  _bakeMotion(name, T) {
    const F = frames(name), n = F.frames.length, k = T.height / HEIGHT;
    const all = []; T.root.traverse(o => { if (o.isBone) all.push(o); });
    const rest = new Map(all.map(b => [b, [b.quaternion.clone(), b.position.clone()]]));
    const canon = new Map([...T.B].map(([c, b]) => [b, c]));
    const hips = T.B.get('Hips');
    const qv = new Map([...T.B.values()].map(b => [b, new Float32Array(n * 4)])), hv = new Float32Array(n * 3);
    const q = new THREE.Quaternion(), v = new THREE.Vector3();
    for (let i = 0; i < n; i++) {
      const f = F.frames[i];
      for (const b of all) { const [rq, rp] = rest.get(b); b.quaternion.copy(rq); b.position.copy(rp); }
      T.root.updateMatrixWorld(true);
      for (const b of all) {  // parents before children
        const c = canon.get(b);
        if (c) {
          b.parent.getWorldQuaternion(q);
          b.quaternion.copy(q.invert().multiply(f.W[c].clone().multiply(T.rot.get(c))));
          if (b === hips) b.position.copy(b.parent.worldToLocal(v.copy(T.hipsPos).addScaledVector(f.hips, k)));
        }
        b.updateWorldMatrix(false, false);
      }
      for (const [b, arr] of qv) b.quaternion.toArray(arr, i * 4);
      hips.position.toArray(hv, i * 3);
    }
    for (const b of all) { const [rq, rp] = rest.get(b); b.quaternion.copy(rq); b.position.copy(rp); }
    T.root.updateMatrixWorld(true);
    const times = Float32Array.from(F.times);
    const tracks = [...qv].map(([b, arr]) => new THREE.QuaternionKeyframeTrack(b.name + '.quaternion', times, arr));
    tracks.push(new THREE.VectorKeyframeTrack(hips.name + '.position', times, hv));
    return new THREE.AnimationClip(name, F.duration, tracks);
  }

  // Load an HDR sky once: the backdrop texture, a prefiltered environment map for reflections and lighting, and the
  // sun direction (the brightest pixel of the upper half, kept at least ~15 degrees above the horizon).
  async _hdr(name) {
    if (this.hdrCache[name]) return this.hdrCache[name];
    // Half floats: 32-bit float textures render black on GPUs without float filtering (many laptops and phones).
    const L = new RGBELoader(); L.setDataType(THREE.HalfFloatType);
    const d = L.parse(await fetchBin(this.assets + name + '.hdr'));
    const t = new THREE.DataTexture(d.data, d.width, d.height, THREE.RGBAFormat, d.type);
    t.colorSpace = THREE.LinearSRGBColorSpace; t.minFilter = t.magFilter = THREE.LinearFilter; t.generateMipmaps = false; t.flipY = true; t.needsUpdate = true;
    t.mapping = THREE.EquirectangularReflectionMapping;
    // brightest region gives the sun direction
    const { data, width: W, height: H } = t.image; let best = -1, bi = 0, bj = 0;
    const f = THREE.DataUtils.fromHalfFloat;
    for (let j = 0; j < H / 2; j++) for (let i = 0; i < W; i += 2) { const k = (j * W + i) * 4, l = f(data[k]) * 0.2126 + f(data[k + 1]) * 0.7152 + f(data[k + 2]) * 0.0722; if (l > best) { best = l; bi = i; bj = j; } }
    const u = (bi + 0.5) / W, v = 1 - (bj + 0.5) / H, phi = (u - 0.5) * Math.PI * 2, lat = (v - 0.5) * Math.PI;
    const sunDir = new THREE.Vector3(Math.cos(phi) * Math.cos(lat), Math.sin(lat), Math.sin(phi) * Math.cos(lat)).normalize();
    if (sunDir.y < 0.25) { sunDir.y = 0.25; sunDir.normalize(); }
    const env = this.pmrem.fromEquirectangular(t).texture;
    return (this.hdrCache[name] = { tex: t, env, sunDir });
  }

  // ---------- environment ----------
  _clearWorld() {
    this.world.traverse(o => { if (o.geometry) o.geometry.dispose(); });
    this.world.clear(); this.lamps = []; this.cut = []; this.cutHide = []; this.cutaway = true; this.range = null;
    // Several floors: one group per level (hidden above the floor being viewed, see setViewLevel), the doors and
    // elevator cars that move (animated from the simulation in update).
    this.levelGroups = new Map(); this.doorMeshes = new Map(); this.liftCars = new Map();
    this.camBoxes = new Map();   // what the follow camera keeps out of, per floor (see _camColliders)
  }

  // Build the static 3D world for an environment from env.js buildEnv: floor (per walkable rectangle indoors, one
  // plane outdoors, or the imported mesh), walls, ceiling or city, decoration, obstacles, then lighting and camera.
  async setWorld(env) {
    this._clearWorld(); this._cutState = null;
    this.env = env;
    const [x0, z0, x1, z1] = env.bounds, cx = (x0 + x1) / 2, cz = (z0 + z1) / 2, ext = Math.max(x1 - x0, z1 - z0);
    const night = env.outdoor && env.lighting === 'night';
    // floor
    const floorMat = surfaceMaterial(env.floor, this.assets, env.floor === 'wood' ? { color: 0xd9b48c, roughness: 0.55 } : {});
    const size = floorMat.userData.size || 2;
    const model = env.dressing?.model, multi = env.floors?.length > 1;
    if (multi) this._floors(env, floorMat, size);
    else if (model) {
      try { this.world.add(await worldObject(model)); }
      catch (e) { this.onWarn?.(`World mesh not loaded: ${e.message}`); }
      const slab = new THREE.Mesh(new THREE.PlaneGeometry(ext + 200, ext + 200).rotateX(-Math.PI / 2).translate(cx, -0.03, cz), new THREE.MeshStandardMaterial({ color: env.outdoor ? 0x6b6d70 : 0x1d2024, roughness: 1 }));
      slab.receiveShadow = true; this.world.add(slab);
    } else if (env.outdoor) {
      const g = worldUV(new THREE.PlaneGeometry(x1 - x0 + 5, z1 - z0 + 5).rotateX(-Math.PI / 2).translate(cx, 0, cz), size);
      const f = new THREE.Mesh(g, floorMat); f.receiveShadow = true; this.world.add(f);
    } else {
      for (const r of env.walk) {
        const g = worldUV(new THREE.PlaneGeometry(r[2] - r[0], r[3] - r[1]).rotateX(-Math.PI / 2).translate((r[0] + r[2]) / 2, 0, (r[1] + r[3]) / 2), size);
        const f = new THREE.Mesh(g, floorMat); f.receiveShadow = true; this.world.add(f);
      }
      const slab = new THREE.Mesh(new THREE.PlaneGeometry(ext + 200, ext + 200).rotateX(-Math.PI / 2).translate(cx, -0.02, cz), new THREE.MeshStandardMaterial({ color: 0x1d2024, roughness: 1 }));
      slab.receiveShadow = true; this.world.add(slab);
    }
    if (!multi) {
      if (!model || env.dressing.walls) this._walls(env);
      if (!model) { if (!env.outdoor) this._ceiling(env); else this._city(env); }
    }
    this._dressing(env);
    for (const o of env.obstacles) {
      if (o.type === 'rail') continue;   // stair rails are drawn with the flights
      const m = makeObstacle(o, night);
      if (multi) { m.position.y = (o.level || 0) * env.storey; this._level(o.level || 0).add(m); } else this.world.add(m);
      if (o.type === 'door' || o.type === 'liftdoor') this.doorMeshes.set(o.id, m);
      m.traverse(c => { if (c.userData.cutHide) this.cutHide.push(c); });   // door lintels
      if (o.type === 'lamp') this.lamps.push(m);
      if (m.userData.tall && !env.outdoor) { m.userData.cutH = 1.15; m.userData.fullH = 2.8; this.cut.push(m); }   // cut down with the walls in the orbit and top views
      if (o.type === 'sign') this.cutHide.push(m);
      this._camColliders(m, o.level || 0);
    }
    await this._lighting(env);
    this._mergeStatic();
    this._buildRangeProxies();
    this._frameCamera(env);
  }

  // Merges the world's static meshes into one mesh per floor, material and role, so a building is drawn in a few
  // hundred draw calls instead of thousands (and each mesh is drawn again for the shadow map and the ambient
  // occlusion pass, and by every lidar sector and camera image, so the calls, not the GPU, were what limited the frame
  // rate). What moves is merged within the part that moves, in its own frame: a door's leaf (with its handles), an
  // elevator door's panel, an elevator car; the rest of a door (jambs, lintel) with its floor. Kept as they are:
  // transparent materials (drawn sorted), meshes on other layers or with several materials. Walls cut down in the
  // orbit view (this.cut) are merged by the height they are scaled from and their cut ratio, and lintels and signs
  // hidden then (this.cutHide) apart from the rest, so the cutaway still works on the merged meshes.
  _mergeStatic() {
    const cut = new Set(this.cut), hide = new Set(this.cutHide), movers = new Set(this.liftCars.values());
    for (const d of this.doorMeshes.values()) d.traverse(o => { if (o.userData.moving) movers.add(o); });
    const containers = new Set([this.world, ...this.levelGroups.values(), ...movers]), batches = new Map(), inv = new THREE.Matrix4(), m = new THREE.Matrix4();
    this.world.updateMatrixWorld(true);
    this.world.traverse(o => {
      if (!o.isMesh || o.isSkinnedMesh || o.isInstancedMesh || Array.isArray(o.material) || o.material.transparent || o.layers.mask !== 1 || o.morphTargetInfluences) return;
      // its floor (or the world, or the moving part), and its role: the innermost cut-down or hidden-in-cutaway object
      // it belongs to below that (a moving part takes its door's cut with it)
      let c = o, role = null;
      for (; c && !containers.has(c); c = c.parent) {
        if (!c.visible) return;
        role ??= cut.has(c) ? c : hide.has(c) ? 'hide' : null;
      }
      if (!c) return;
      inv.copy(c.matrixWorld).invert();
      const pivot = role && role !== 'hide' ? _va.setFromMatrixPosition(role.matrixWorld).applyMatrix4(inv).y : 0;
      const g = o.geometry, attrs = Object.keys(g.attributes).sort().map(k => `${k}${g.attributes[k].itemSize}${g.attributes[k].normalized}${g.attributes[k].array.constructor.name}`).join();
      const key = [c.id, o.material.id, o.castShadow, o.receiveShadow, role === 'hide' ? 'hide' : role ? `cut${pivot.toFixed(3)}/${role.userData.cutH}/${role.userData.fullH}` : '', attrs].join('|');
      if (!batches.has(key)) batches.set(key, { c, role, pivot, list: [] });
      batches.get(key).list.push(o);
    });
    const cutOut = this.cut.filter(x => !x.isMesh), hideOut = this.cutHide.filter(x => !x.isMesh), merged = new Set();
    for (const { c, role, pivot, list } of batches.values()) {
      if (list.length < 2) continue;
      inv.copy(c.matrixWorld).invert();
      const geos = list.map(o => {
        const g = o.geometry.clone();
        for (const k of Object.keys(g.attributes)) if (g.attributes[k].isInterleavedBufferAttribute) g.setAttribute(k, g.attributes[k].clone());
        if (!g.index) g.setIndex([...Array(g.attributes.position.count).keys()]);
        g.applyMatrix4(m.multiplyMatrices(inv, o.matrixWorld).premultiply(_mb.makeTranslation(0, -pivot, 0)));
        if (m.determinant() < 0) { const ix = g.index.array; for (let i = 0; i < ix.length; i += 3) [ix[i + 1], ix[i + 2]] = [ix[i + 2], ix[i + 1]]; }
        return g;
      });
      const geo = mergeGeometries(geos);
      geos.forEach(g => g.dispose());
      if (!geo) continue;
      const mesh = new THREE.Mesh(geo, list[0].material);
      mesh.castShadow = list[0].castShadow; mesh.receiveShadow = list[0].receiveShadow; mesh.position.y = pivot;
      if (role === 'hide') hideOut.push(mesh);
      else if (role) { mesh.userData.cutH = role.userData.cutH; mesh.userData.fullH = role.userData.fullH; cutOut.push(mesh); }
      c.add(mesh);
      for (const o of list) { o.removeFromParent(); merged.add(o); }
    }
    // the cut and hidden lists: merged meshes, the groups (some of their meshes may be left), meshes left as they were
    this.cut = [...cutOut, ...this.cut.filter(x => x.isMesh && !merged.has(x))];
    this.cutHide = [...hideOut, ...this.cutHide.filter(x => x.isMesh && !merged.has(x))];
  }

  // Lidar sweeps and depth images draw everything with one material (rangeMaterial, depthMaterial), so for them the
  // static world is one mesh per floor, and one per moving part (a door's leaf, an elevator car), positions only,
  // instead of one per floor and material (_mergeStatic) plus every glass pane and door jamb: in the INRIA building a
  // 90° lidar sector drew about 100 meshes of the world, and now draws a few. _rangeSwap shows these proxies, and hides
  // the meshes they replace, for those renders only. Built at full height with lintels shown, as sensors always see
  // the walls (see _sensorBegin). Left as they are: lines and points, instanced and skinned meshes, meshes a range
  // render does not see (DETAIL layer only) or that were hidden when the world was built, and a part with one mesh.
  _buildRangeProxies() {
    const movers = new Set(this.liftCars.values());
    for (const d of this.doorMeshes.values()) d.traverse(o => { if (o.userData.moving) movers.add(o); });
    const containers = new Set([this.world, ...this.levelGroups.values(), ...movers]), groups = new Map();
    const inv = new THREE.Matrix4(), m = new THREE.Matrix4(), mat = new THREE.MeshBasicMaterial();
    this.world.updateMatrixWorld(true);
    this.world.traverse(o => {
      if (!o.isMesh || o.isSkinnedMesh || o.isInstancedMesh || o.morphTargetInfluences || !(o.layers.mask & 1) || !o.geometry?.attributes.position) return;
      let c = o;
      for (; c && !containers.has(c); c = c.parent) if (!c.visible) return;
      if (!c) return;
      if (!groups.has(c)) groups.set(c, []);
      groups.get(c).push(o);
    });
    const parts = [], proxies = [];
    for (const [c, list] of groups) {
      if (list.length < 2) continue;
      inv.copy(c.matrixWorld).invert();
      const geos = list.map(o => {
        const src = o.geometry, p = src.attributes.position, a = new Float32Array(p.count * 3), g = new THREE.BufferGeometry();
        for (let i = 0; i < p.count; i++) { a[i * 3] = p.getX(i); a[i * 3 + 1] = p.getY(i); a[i * 3 + 2] = p.getZ(i); }
        g.setAttribute('position', new THREE.BufferAttribute(a, 3));
        g.setIndex(new THREE.BufferAttribute(src.index ? Uint32Array.from(src.index.array) : Uint32Array.from({ length: p.count }, (_, i) => i), 1));
        return g.applyMatrix4(m.multiplyMatrices(inv, o.matrixWorld));
      });
      const geo = mergeGeometries(geos);
      geos.forEach(g => g.dispose());
      if (!geo) continue;
      const px = new THREE.Mesh(geo, mat);
      px.visible = false; px.castShadow = px.receiveShadow = false; px.userData.rangeProxy = true;
      c.add(px); proxies.push(px); parts.push(...list);
    }
    this.range = proxies.length ? { parts, proxies, was: [] } : null;
  }
  // Draw the world as its range proxies (on) or as itself again (off). See _buildRangeProxies.
  _rangeSwap(on) {
    const R = this.range; if (!R) return;
    if (on) { R.was = R.parts.map(o => o.visible); for (const o of R.parts) o.visible = false; for (const p of R.proxies) p.visible = true; }
    else { R.parts.forEach((o, i) => { o.visible = R.was[i]; }); for (const p of R.proxies) p.visible = false; }
  }

  // Walls along the boundary of the walkable area (indoors: full height, with skirting; outdoors: a low kerb with
  // bollards), corner posts on convex corners, doors along corridors and the doorway's frame. Walls go in `cut` (cut
  // down to ~1.15 m in the orbit and top views so you can see in) and doors / lintels in `cutHide` (hidden then).
  // On a world with several floors (see _floors) it draws one floor's walls: around `walk`, from `below` metres under
  // the floor at height y0 up to H above it, into `parent`.
  _walls(env, walk = env.walk, y0 = 0, H = null, below = 0, parent = this.world) {
    const segs = boundary(walk), out = env.outdoor;
    H ??= out ? 0.16 : env.ceiling; const t = out ? 0.35 : WALL_T, top = H + below;
    const wallMat = out ? MAT.granite : env.preset === 'warehouse' ? surfaceMaterial('corrugated', this.assets, { color: 0xc9d0d6, metalness: 0.5 })
      : surfaceMaterial(env.preset === 'station' ? 'plasterCool' : 'plaster', this.assets);
    const base = new THREE.MeshStandardMaterial({ color: env.preset === 'station' ? 0x6d6a66 : 0x3b3936, roughness: 0.5 });
    const posts = new Set();
    for (const s of segs) {
      const L = s.b - s.a, mid = (s.a + s.b) / 2;
      const geo = boxUV(s.o === 'h' ? L : t, top, s.o === 'h' ? t : L, 3).translate(0, top / 2, 0);
      const m = new THREE.Mesh(geo, wallMat); m.castShadow = !out; m.receiveShadow = true;
      if (s.o === 'h') m.position.set(mid, y0 - below, s.c + s.side * t / 2); else m.position.set(s.c + s.side * t / 2, y0 - below, mid);
      parent.add(m); if (!out) { m.userData.cutH = 1.15 + below; m.userData.fullH = top; this.cut.push(m); }
      if (!out) {
        const bb = new THREE.Mesh(new THREE.BoxGeometry(s.o === 'h' ? L : 0.02, 0.1, s.o === 'h' ? 0.02 : L), base);
        if (s.o === 'h') bb.position.set(mid, y0 + 0.05, s.c - s.side * 0.01); else bb.position.set(s.c - s.side * 0.01, y0 + 0.05, mid);
        parent.add(bb);
      } else {
        for (let p = s.a + 1.5; p < s.b - 1; p += 3) {
          const b = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.08, 0.9, 14), MAT.darkMetal); b.castShadow = true;
          if (s.o === 'h') b.position.set(p, 0.45, s.c + s.side * 0.17); else b.position.set(s.c + s.side * 0.17, 0.45, p);
          this.world.add(b);
        }
      }
      // corner posts on convex corners
      for (const end of [s.a, s.b]) {
        const dir = end === s.a ? -1 : 1;
        const px = s.o === 'h' ? end + dir * 0.05 : s.c + s.side * 0.05, pz = s.o === 'h' ? s.c + s.side * 0.05 : end + dir * 0.05;
        if (inRects(walk, px, pz)) continue;
        const cxp = s.o === 'h' ? end + dir * t / 2 : s.c + s.side * t / 2, czp = s.o === 'h' ? s.c + s.side * t / 2 : end + dir * t / 2;
        const key = cxp.toFixed(2) + ',' + czp.toFixed(2); if (posts.has(key)) continue; posts.add(key);
        const c = new THREE.Mesh(new THREE.BoxGeometry(t, top, t).translate(0, top / 2, 0), wallMat); c.position.set(cxp, y0 - below, czp); c.castShadow = !out; c.receiveShadow = true; parent.add(c);
        if (!out) { c.userData.cutH = 1.15 + below; c.userData.fullH = top; this.cut.push(c); }
      }
      // doors along corridor walls
      if (!out && env.dressing.doors && L > 5) {
        for (let p = s.a + 3; p < s.b - 2; p += 6.5) {
          const door = new THREE.Group();
          const leaf = new THREE.Mesh(new THREE.BoxGeometry(0.95, 2.1, 0.05), MAT.woodDark); leaf.position.y = 1.05; leaf.castShadow = true; door.add(leaf);
          const fr = new THREE.Mesh(new THREE.BoxGeometry(1.1, 2.2, 0.03), MAT.offwhite); fr.position.set(0, 1.1, -0.012); door.add(fr);
          const hd = new THREE.Mesh(new THREE.SphereGeometry(0.03, 8, 6), MAT.steel); hd.position.set(0.38, 1.0, 0.04); door.add(hd);
          if (s.o === 'h') { door.position.set(p, 0, s.c - s.side * 0.01); door.rotation.y = s.side > 0 ? Math.PI : 0; }
          else { door.position.set(s.c - s.side * 0.01, 0, p); door.rotation.y = s.side > 0 ? -Math.PI / 2 : Math.PI / 2; }
          this.world.add(door); this.cutHide.push(door);
        }
      }
    }
    if (env.dressing.doorFrame) {
      const { x, w } = env.dressing.doorFrame, Hc = env.ceiling;
      const lintel = new THREE.Mesh(new THREE.BoxGeometry(0.5, Hc - 2.15, w + 0.02), wallMat); lintel.position.set(x, 2.15 + (Hc - 2.15) / 2, 0); this.world.add(lintel); this.cutHide.push(lintel);
      for (const s of [-1, 1]) { const p = new THREE.Mesh(new THREE.BoxGeometry(0.52, 2.15, 0.06), MAT.offwhite); p.position.set(x, 1.075, s * (w / 2 + 0.03)); this.world.add(p); this.cutHide.push(p); }
    }
  }

  // The parts of an obstacle's model the follow camera must not pass through, as boxes (world axes, 12 cm larger all
  // round, so the camera's near plane stays clear of them) on floor lv: those reaching more than 1.2 m above the
  // floor (door lintels and frames, glass walls, tall furniture; the camera never goes lower), not the moving door
  // leaves. Walls are kept out by the walkable area instead (_followClear).
  _camColliders(m, lv) {
    const y = (this.env.storey || 0) * lv, list = this.camBoxes.get(lv) || [];
    m.updateMatrixWorld(true);
    const walk = o => {
      if (o.userData.moving) return;
      if (o.isMesh) { const b = new THREE.Box3().setFromObject(o); if (!b.isEmpty() && b.max.y > y + 1.2) list.push(b.expandByScalar(0.12)); }
      for (const c of o.children) walk(c);
    };
    walk(m);
    if (list.length) this.camBoxes.set(lv, list);
  }

  // The group of one floor (see clearWorld).
  _level(lv) {
    if (!this.levelGroups.has(lv)) { const g = new THREE.Group(); g.userData.level = lv; this.levelGroups.set(lv, g); this.world.add(g); }
    return this.levelGroups.get(lv);
  }
  // A world with several floors: per floor, its floor (with holes for stairs, voids and elevator cars), its walls
  // (the top floor's up to the ceiling, lower floors' up to the slab of the floor above), its ceiling (the top floor's
  // own; under a floor above, the underside of that floor's slab, which also shades it), the edges of the holes in a
  // slab, and the flights of stairs and elevator cars.
  _floors(env, floorMat, size) {
    const S = env.storey, F = env.floors, top = F[F.length - 1].level, low = F[0].level;
    const holesOf = f => [...f.voids, ...env.stairs.filter(s => s.top === f.level).map(s => s.rect), ...(f.level > low ? env.lifts.filter(l => l.levels.includes(f.level)).map(l => l.cab) : [])];
    for (const f of F) {
      const g = this._level(f.level), y = f.y, doorways = env.lifts.filter(l => l.levels.includes(f.level)).map(l => l.doorway);
      // floor
      for (const r of subtractRects([...f.walk, ...doorways, ...env.stairs.filter(s => s.bottom === f.level).map(s => s.rect)], holesOf(f))) {
        const m = new THREE.Mesh(worldUV(new THREE.PlaneGeometry(r[2] - r[0], r[3] - r[1]).rotateX(-Math.PI / 2).translate((r[0] + r[2]) / 2, y, (r[1] + r[3]) / 2), size), floorMat);
        m.receiveShadow = true; g.add(m);
      }
      // walls: around everything on this floor, including its voids, stairs and elevator shafts
      const union = [...f.area, ...f.voids];
      if (f.level === top) this._walls(env, union, y, env.ceiling, f.level > low ? SLAB : 0, g);
      else this._walls(env, union, y, S - SLAB, 0, g);
      // ceiling
      if (f.level === top) this._ceiling(env, union, y + env.ceiling, g);
      else {
        const up = F.find(u => u.level > f.level);
        this._ceiling(env, subtractRects(f.walk, holesOf(up)), up.y - SLAB, g, true);
        // edges of the holes in the slab above (a thin band all round each)
        const em = MAT.offwhite;
        for (const [x0, z0, x1, z1] of holesOf(up)) for (const [w, d, x, z] of [[x1 - x0, 0.03, (x0 + x1) / 2, z0], [x1 - x0, 0.03, (x0 + x1) / 2, z1], [0.03, z1 - z0, x0, (z0 + z1) / 2], [0.03, z1 - z0, x1, (z0 + z1) / 2]]) {
          const e = new THREE.Mesh(new THREE.BoxGeometry(w, SLAB, d), em); e.position.set(x, up.y - SLAB / 2, z); this._level(up.level).add(e);
        }
      }
    }
    const lowY = F[0].y;
    const slab = new THREE.Mesh(new THREE.PlaneGeometry(400, 400).rotateX(-Math.PI / 2).translate((env.bounds[0] + env.bounds[2]) / 2, lowY - 0.02, (env.bounds[1] + env.bounds[3]) / 2), new THREE.MeshStandardMaterial({ color: 0x1d2024, roughness: 1 }));
    slab.receiveShadow = true; this.world.add(slab);
    // stairs (with the lower floor) and elevator cars (moved in update)
    for (const st of env.stairs) {
      const c = [(st.rect[0] + st.rect[2]) / 2, (st.rect[1] + st.rect[3]) / 2];
      const fl = stairFlight(st, inRects(floorOf(env, st.top).voids, ...c)); this._level(st.bottom).add(fl);
      // the balustrade beside the hole belongs to the upper floor (hidden with it)
      fl.updateMatrixWorld(true); for (const ch of fl.children.filter(ch => ch.userData.upper)) this._level(st.top).attach(ch);
    }
    for (const l of env.lifts) { const car = liftCar(l); car.position.y = l.at * S; this.world.add(car); this.liftCars.set(l.id, car); }
  }
  // Show the floors up to `level` (and the people and robots on them); null shows every floor.
  setViewLevel(level) { this.viewLevel = level; this._cutState = null; }
  // Height of the floor shown at the bottom of the view (0 when showing everything).
  viewY() { return this.viewLevel != null && this.env?.floors?.length > 1 ? this.viewLevel * this.env.storey : 0; }

  // Streets and building blocks around an outdoor plaza, so the horizon reads as a city rather than an empty plain.
  _city(env) {
    const [x0, z0, x1, z1] = env.bounds, cx = (x0 + x1) / 2, cz = (z0 + z1) / 2;
    const asphalt = surfaceMaterial('slab', this.assets, { color: 0x6b6d70, roughness: 0.9 });
    const ground = new THREE.Mesh(worldUV(new THREE.PlaneGeometry(700, 700).rotateX(-Math.PI / 2).translate(cx, -0.03, cz), 4), asphalt);
    ground.receiveShadow = true; this.world.add(ground);
    // kerb-side sidewalk ring
    const walkMat = surfaceMaterial('paving', this.assets, { color: 0xbdb8b0 });
    const W = x1 - x0 + 5, D = z1 - z0 + 5, sw = 4;
    for (const [w, d, x, z] of [[W + 2 * sw + 16, sw, cx, z0 - 2.5 - 8 - sw / 2], [W + 2 * sw + 16, sw, cx, z1 + 2.5 + 8 + sw / 2], [sw, D + 16, x0 - 2.5 - 8 - sw / 2, cz], [sw, D + 16, x1 + 2.5 + 8 + sw / 2, cz]]) {
      const m = new THREE.Mesh(worldUV(new THREE.PlaneGeometry(w, d).rotateX(-Math.PI / 2).translate(x, 0.0, z), 2.4), walkMat); m.receiveShadow = true; this.world.add(m);
    }
    // road markings
    const mark = new THREE.MeshStandardMaterial({ color: 0xe8e4d8, roughness: 0.7 });
    for (const [w, d, x, z, along] of [[W + 10, 0.15, cx, z0 - 2.5 - 4, 'x'], [W + 10, 0.15, cx, z1 + 2.5 + 4, 'x'], [0.15, D + 10, x0 - 2.5 - 4, cz, 'z'], [0.15, D + 10, x1 + 2.5 + 4, cz, 'z']]) {
      const len = along === 'x' ? w : d;
      for (let t = -len / 2; t < len / 2; t += 4) {
        const m = new THREE.Mesh(new THREE.PlaneGeometry(along === 'x' ? 2 : 0.15, along === 'x' ? 0.15 : 2).rotateX(-Math.PI / 2), mark);
        m.position.set(along === 'x' ? x + t : x, -0.02, along === 'x' ? z : z + t); this.world.add(m);
      }
    }
    if (!this.facadeMat) this.facadeMat = [0, 1, 2].map(k => this._facade(k));
    let seed = 3; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    const ring = 2.5 + 8 + sw;
    const place = (along, fixed, from, to, side) => {
      for (let p = from; p < to;) {
        const w = 10 + rnd() * 10, h = 12 + rnd() * 26, d = 14, mat = this.facadeMat[Math.floor(rnd() * 3)];
        const geo = boxUV(along === 'x' ? Math.min(w, to - p) : d, h, along === 'x' ? d : Math.min(w, to - p), 12);
        const b = new THREE.Mesh(geo, [mat, mat, this.roofMat, this.roofMat, mat, mat]);
        const c = p + Math.min(w, to - p) / 2;
        if (along === 'x') b.position.set(c, h / 2, fixed + side * d / 2); else b.position.set(fixed + side * d / 2, h / 2, c);
        b.castShadow = true; b.receiveShadow = true; this.world.add(b);
        p += Math.min(w, to - p) + 0.3;
      }
    };
    place('x', z0 - ring, x0 - ring - 14, x1 + ring + 14, -1);
    place('x', z1 + ring, x0 - ring - 14, x1 + ring + 14, 1);
    place('z', x0 - ring, z0 - ring, z1 + ring, -1);
    place('z', x1 + ring, z0 - ring, z1 + ring, 1);
  }

  // A building facade texture (one of three styles) drawn on canvases: colour, roughness, and an emissive map with
  // some windows lit, which shows at night.
  _facade(k) {
    const c = document.createElement('canvas'); c.width = 512; c.height = 512; const g = c.getContext('2d');
    const e = document.createElement('canvas'); e.width = 512; e.height = 512; const ge = e.getContext('2d');
    const r = document.createElement('canvas'); r.width = 512; r.height = 512; const gr = r.getContext('2d');
    const wall = ['#b9ad9c', '#8f8a84', '#c8c2b8'][k], glass = ['#2c3a46', '#24303a', '#33424e'][k];
    g.fillStyle = wall; g.fillRect(0, 0, 512, 512); ge.fillStyle = '#000'; ge.fillRect(0, 0, 512, 512); gr.fillStyle = '#e0e0e0'; gr.fillRect(0, 0, 512, 512);
    for (let i = 0; i < 4000; i++) { g.fillStyle = `rgba(0,0,0,${Math.random() * 0.05})`; g.fillRect(Math.random() * 512, Math.random() * 512, 3, 3); }
    const cols = k === 1 ? 6 : 4, rows = 4, cw = 512 / cols, rh = 512 / rows;
    for (let j = 0; j < rows; j++) for (let i = 0; i < cols; i++) {
      const x = i * cw + cw * 0.18, y = j * rh + rh * 0.22, w = cw * 0.64, h = rh * 0.58;
      const gr2 = g.createLinearGradient(x, y, x + w, y + h); gr2.addColorStop(0, glass); gr2.addColorStop(1, '#6d7d89');
      g.fillStyle = gr2; g.fillRect(x, y, w, h);
      g.fillStyle = 'rgba(255,255,255,.08)'; g.fillRect(x, y, w, 3);
      g.fillStyle = 'rgba(0,0,0,.35)'; g.fillRect(x - 3, y + h, w + 6, 5);
      gr.fillStyle = '#202020'; gr.fillRect(x, y, w, h);
      if (Math.random() < 0.45) { ge.fillStyle = ['#ffd9a0', '#fff0d0', '#c9e0ff'][Math.floor(Math.random() * 3)]; ge.globalAlpha = 0.5 + Math.random() * 0.5; ge.fillRect(x, y, w, h); ge.globalAlpha = 1; }
    }
    const T = cv => { const t = new THREE.CanvasTexture(cv); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = 8; return t; };
    const map = T(c); map.colorSpace = THREE.SRGBColorSpace; const em = T(e); em.colorSpace = THREE.SRGBColorSpace;
    this.roofMat ??= new THREE.MeshStandardMaterial({ color: 0x55585c, roughness: 0.9 });
    return new THREE.MeshStandardMaterial({ map, roughnessMap: T(r), roughness: 1, metalness: 0.05, emissive: 0xffffff, emissiveMap: em, emissiveIntensity: 0 });
  }

  // The ceiling over each walkable rectangle with light panels (round downlights in tall halls).
  // (rects, H, parent: several floors, see _floors; shadow: the ceiling casts shadows, as the slab of a floor above)
  _ceiling(env, rects = env.walk, H = env.ceiling, parent = this.world, shadow = false) {
    // Faces down (front side only): seen from below, culled from above so the orbit camera looks straight in. (Not a
    // back-side plane: the ambient occlusion pass draws front sides only, and would see through it to the floor above.)
    const mat = new THREE.MeshStandardMaterial({ color: 0xeeeeea, roughness: 0.95, shadowSide: THREE.DoubleSide });
    const panel = this.panelMat ?? new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0xffffff, emissiveIntensity: 1.5, roughness: 0.4 });
    this.panelMat = panel;
    for (const r of rects) {
      const g = new THREE.PlaneGeometry(r[2] - r[0], r[3] - r[1]).rotateX(Math.PI / 2).translate((r[0] + r[2]) / 2, H, (r[1] + r[3]) / 2);
      const cm = new THREE.Mesh(g, mat); cm.castShadow = shadow; parent.add(cm);
      const big = H > 5, sx = big ? 5 : 2.4, sz = big ? 5 : 2.4;
      for (let x = r[0] + sx / 2; x < r[2]; x += sx) for (let z = r[1] + sz / 2; z < r[3]; z += sz) {
        if (r[2] - r[0] < 4 && Math.abs(z - (r[1] + r[3]) / 2) > 0.1 && r[3] - r[1] > 4) continue;
        const p = new THREE.Mesh(big ? new THREE.CircleGeometry(0.45, 24) : new THREE.PlaneGeometry(1.2, 0.6), panel);
        p.rotation.x = Math.PI / 2; p.position.set(x, H - 0.01, r[3] - r[1] < 4 ? (r[1] + r[3]) / 2 : z); parent.add(p);
      }
    }
  }

  // Place-specific decoration: the station's departure board and clock, the warehouse's yellow floor lines.
  _dressing(env) {
    if (env.dressing.board) {
      const c = document.createElement('canvas'); c.width = 1024; c.height = 256; const g = c.getContext('2d');
      g.fillStyle = '#07090c'; g.fillRect(0, 0, 1024, 256);
      g.font = '600 30px ui-monospace, monospace'; g.fillStyle = '#ffb23d';
      const rows = [['DEPARTURES', '', ''], ['14:05', 'LYON PART-DIEU', '7'], ['14:12', 'MARSEILLE ST-CHARLES', '3'], ['14:20', 'GENEVE', '11'], ['14:31', 'LILLE EUROPE', '5']];
      rows.forEach((r, i) => { g.fillText(r[0], 30, 44 + i * 46); g.fillText(r[1], 190, 44 + i * 46); g.fillText(r[2], 940, 44 + i * 46); });
      const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
      const m = new THREE.Mesh(new THREE.PlaneGeometry(8, 2), new THREE.MeshStandardMaterial({ color: 0, emissive: 0xffffff, emissiveMap: t, emissiveIntensity: 1.2 }));
      m.position.set(-8, 4.2, -11.98); this.world.add(m);
      const frame = new THREE.Mesh(new THREE.BoxGeometry(8.3, 2.3, 0.15), MAT.darkMetal); frame.position.set(-8, 4.2, -12.06); this.world.add(frame);
      const clock = new THREE.Mesh(new THREE.CylinderGeometry(0.6, 0.6, 0.12, 40), MAT.white); clock.rotation.x = Math.PI / 2; clock.position.set(8, 5, -11.95); this.world.add(clock);
    }
    if (env.preset === 'warehouse') {
      const yel = new THREE.MeshStandardMaterial({ color: 0xe5b622, roughness: 0.6 });
      for (const o of env.obstacles) if (o.type === 'shelf') for (const s of [-1, 1]) {
        const strip = new THREE.Mesh(new THREE.PlaneGeometry(o.w, 0.08).rotateX(-Math.PI / 2), yel);
        strip.position.set(o.x, 0.003, o.z + s * (o.d / 2 + 0.25)); this.world.add(strip);
      }
    }
  }

  // Apply the lighting mood (OUTDOOR / INDOOR above) for the environment; the sun's shadow camera covers the world.
  async _lighting(env) {
    const s = this.scene, [x0, z0, x1, z1] = env.bounds, cx = (x0 + x1) / 2, cz = (z0 + z1) / 2;
    const ext = Math.max(x1 - x0, z1 - z0) / 2 + 3;
    for (const l of this.extraLights || []) this.scene.remove(l);
    this.extraLights = [];
    const cam = this.sun.shadow.camera; cam.left = -ext; cam.right = ext; cam.top = ext; cam.bottom = -ext; cam.near = 1; cam.far = 140; cam.updateProjectionMatrix();
    this.sun.target.position.set(cx, 0, cz);
    if (env.outdoor) {
      const P = OUTDOOR[env.lighting] || OUTDOOR.day, H = await this._hdr(HDRI[env.lighting] || HDRI.day);
      s.environment = H.env; s.background = H.tex; s.backgroundBlurriness = 0.02; s.backgroundIntensity = 1;
      if (this.facadeMat) this.facadeMat.forEach(m => { m.emissiveIntensity = P.lamps ? 0.9 : 0; });
      this.sun.position.copy(H.sunDir).multiplyScalar(60).add(this.sun.target.position);
      this.sun.color.set(P.sunColor); this.sun.intensity = P.sun;
      this.hemi.intensity = P.hemi;
      this.renderer.toneMappingExposure = P.exposure;
      s.fog = new THREE.Fog(P.fog, 70, 260);
      MAT.lampGlow.emissiveIntensity = P.lamps ? 6 : 0;
      if (P.lamps) for (const l of this.lamps) {
        const pl = new THREE.PointLight(0xffd29a, 70, 18, 2); pl.position.copy(l.position).add(l.userData.lightAt); this.scene.add(pl); this.extraLights.push(pl);
      }
      this.bloom.strength = P.lamps ? 0.45 : 0.12;
    } else {
      const P = INDOOR[env.lighting] || INDOOR.bright;
      this.roomEnv ??= this.pmrem.fromScene(new RoomEnvironment(this.renderer), 0.04).texture;
      s.environment = this.roomEnv; s.background = new THREE.Color(0x1a1c1f); s.backgroundBlurriness = 0; s.fog = null;
      this.sun.position.set(cx + ext * 0.25, 40, cz + ext * 0.35); this.sun.color.set(P.color); this.sun.intensity = P.key;
      this.hemi.intensity = 0.15; this.hemi.color.set(P.color);
      this.renderer.toneMappingExposure = P.exposure;
      this.panelMat && (this.panelMat.emissive.set(P.color), this.panelMat.emissiveIntensity = 1.2 + P.key * 0.4);
      // a few local fill lights along the walkable rectangles
      // (on a world with several floors, on every floor, under its ceiling)
      for (const f of env.floors?.length > 1 ? env.floors : [{ walk: env.walk, y: 0 }]) {
        const pts = [], hy = f.y + (f === env.floors?.[env.floors.length - 1] || env.floors?.length <= 1 || !env.floors ? env.ceiling : env.storey - SLAB) - 0.3;
        for (const r of f.walk) {
          const w = r[2] - r[0], d = r[3] - r[1], nx = Math.max(1, Math.round(w / 9)), nz = Math.max(1, Math.round(d / 9));
          for (let i = 0; i < nx; i++) for (let j = 0; j < nz; j++) pts.push([r[0] + (i + 0.5) * w / nx, r[1] + (j + 0.5) * d / nz]);
        }
        for (const [x, z] of pts.slice(0, env.floors?.length > 1 ? 10 : 8)) {
          const pl = new THREE.PointLight(P.color, P.point * (env.ceiling > 5 ? 4 : 1), env.ceiling > 5 ? 26 : 12, 2);
          pl.position.set(x, hy, z); this.scene.add(pl); this.extraLights.push(pl);
        }
      }
      this.bloom.strength = 0.22;
      MAT.lampGlow.emissiveIntensity = 0;
    }
    MAT.screen.emissiveIntensity = env.lighting === 'dim' || env.lighting === 'night' ? 1.2 : 0.6;
  }

  // Point the orbit camera at the whole world from above and to one side.
  _frameCamera(env) {
    const [x0, z0, x1, z1] = env.bounds, cx = (x0 + x1) / 2, cz = (z0 + z1) / 2, ext = Math.max(x1 - x0, z1 - z0);
    this.controls.target.set(cx, 0, cz);
    this.camera.position.set(cx - ext * 0.45, ext * 0.55, cz + ext * 0.7);
    this.controls.update();
  }

  // ---------- agents ----------
  // Build the 3D character for a person (or, with robotSkin, a humanoid robot) from one of the loaded bodies:
  // cloned skeleton and meshes scaled to their height, per-person clothing colours, an AnimationMixer with the idle,
  // walk, run and speaking clips (weights blended in update), and props: phone, box, walking frame, desk chair.
  // Returns the avatar record; `pose` keeps the animated rotations of the bones the overlay turns (see update).
  _avatar(model, h, robotSkin) {
    const hue = h.tint ?? 0.5;
    const cat = model === 'xbot' ? 'mannequin' : model;
    // The body is picked from the category by the person's tint, so the same person always gets the same character.
    const list = this.bodies[cat], base = list ? list[Math.floor(((hue * 7.31) % 1) * list.length)] : this.bodies.man[0];
    const root = SkeletonUtils.clone(base.scene);
    // One skeleton for all of a person's parts (body, clothes, shoes, hair, eyes...), which the clone gives one each:
    // three.js computes and uploads a skeleton's bone matrices once per render, so 8 copies cost 8 times as much.
    let skel = null;
    root.traverse(o => {
      if (!o.isSkinnedMesh) return;
      const s = o.skeleton, same = skel && s.bones.length === skel.bones.length && s.bones.every((b, i) => b === skel.bones[i])
        && s.boneInverses.every((m, i) => m.elements.every((v, j) => Math.abs(v - skel.boneInverses[i].elements[j]) < 1e-6));
      if (same) o.skeleton = skel; else skel ??= s;
    });
    // Bones are never drawn, but every render (the view, the shadow map, each lidar sector, each camera image) walks
    // the scene graph through them looking for things to draw: about 65 a person, two thirds of all the nodes in a
    // crowded scene. Hidden, the walk skips them. Their world matrices, which the skinned meshes use, are still
    // updated (updateMatrixWorld ignores visibility). Nothing that is drawn hangs off a bone.
    root.traverse(o => { if (o.isBone && !o.parent?.isBone) o.visible = false; });
    root.traverse(o => { if (o.isBone) lazyBone(o); });   // (see boneFresh)
    const holder = new THREE.Group(); holder.add(root);
    // stature: men about 1.76 m and women 1.64 m (older people 5 cm less), children their own height, the mannequin
    // 1.72 m; all varied by h.height
    const female = /^(woman|elder_woman|child_girl)/.test(base.file || '');
    const stature = cat === 'child' ? base.height : cat === 'mannequin' ? 1.72 : (female ? 1.64 : 1.76) - (cat === 'elder' ? 0.05 : 0);
    const k = (robotSkin ? 1.62 : stature * h.height) / base.height;
    root.scale.multiplyScalar(k); root.rotation.y = base.yawOff; root.position.y = -base.minY * k;
    const owned = [];  // materials made for this person (clothing colours), disposed with them
    root.traverse(o => {
      if (!o.isMesh) return;
      o.castShadow = !o.userData.hairEdge; o.receiveShadow = true; o.frustumCulled = false;
      // Opaque parts are drawn after the rest of the opaque scene (their order makes no difference to the picture). A
      // lidar sweep or depth image draws everything with one material, whose shader differs for skinned meshes:
      // people mixed in among the world switched it back and forth, at a cost on the CPU each time.
      if (o.isSkinnedMesh && !o.material.transparent) o.renderOrder = 1;
      if (o.userData.hairEdge || /^(eyes|brow)$/.test(materialKind(o.material))) o.layers.set(DETAIL);
      if (robotSkin) { o.material = o.material.clone(); Object.assign(o.material, { map: null, metalness: 0.6, roughness: 0.25 }); o.material.color.set(0xe9ecef); }
      else if (base.category === 'mannequin') { o.material = o.material.clone(); o.material.color.setHSL(hue, 0.08 + 0.1 * ((hue * 7) % 1), 0.3 + 0.45 * ((hue * 13) % 1)); o.material.roughness = 0.35; }
      else if (o.material.userData?.cloth && o.geometry.attributes.clothSlot) { o.material = clothMaterial(o.material, this._outfit(o.material.userData.cloth, hue)); owned.push(o.material); }
      // everyone else shares the character's own materials
    });
    const mixer = new THREE.AnimationMixer(root), A = {};
    const seated = !!(h.seat && base.clips.sit);
    const idle = seated ? (h.seat.kind === 'table' && base.clips.sitTalk ? 'sitTalk' : 'sit') : h.G?.spec?.task === 'chat' && base.clips.talk ? 'talk' : 'idle';
    // speaking: talking with the hands, standing or seated (people in a conversation circle already do)
    const speakClip = seated ? base.clips.sitTalk : base.clips.talk;
    for (const [key, clip] of [['idle', base.clips[idle]], ['walk', base.clips.walk], ['run', base.clips.run], ['fast', base.clips.fast],
      ['speak', speakClip !== base.clips[idle] ? speakClip : null]]) {
      if (!clip) continue;
      const a = A[key] = mixer.clipAction(clip);
      a.play(); a.setEffectiveWeight(key === 'idle' ? 1 : 0);
      a.time = (hue * 9.7 % 1) * clip.duration;
    }
    const bone = c => base.names[c] && root.getObjectByName(base.names[c]);
    const head = bone('Head'), neck = bone('Neck');
    const arm = h.phone ? [bone('RightArm'), bone('RightForeArm'), bone('RightHand')] : null;
    let phone = null;
    if (arm && arm.every(Boolean)) {
      phone = new THREE.Mesh(new THREE.BoxGeometry(0.075, 0.15, 0.01), MAT.black); phone.castShadow = true;
      phone.rotation.x = 1.0; holder.add(phone);
    }
    // both arms and the spine, for holding things (a box, a walking frame, a keyboard) and an older person's stoop
    const by = n => root.getObjectByName(n), chain = s => [by('upperarm_' + s), by('lowerarm_' + s), by('hand_' + s)];
    const arms = [chain('l'), chain('r')].every(c => c.every(Boolean)) ? { l: chain('l'), r: chain('r') } : null, spine = by('spine_02');
    const extra = [];  // objects of this person's outside the holder (a chair left behind), removed with them
    let box = null, walker = null, typing = false;
    if (arms && h.carry) { box = makeBox(); box.scale.setScalar(Math.min(1, k * base.height / 1.7)); holder.add(box); }
    if (arms && h.walker) {
      // grips at about wrist height (arms hanging), a little in front of the shoulders: leaning on it bends the elbows
      root.updateMatrixWorld(true);
      const sh = arms.l[0].getWorldPosition(new THREE.Vector3()), len = sh.distanceTo(arms.l[1].getWorldPosition(new THREE.Vector3())) + arms.l[1].getWorldPosition(new THREE.Vector3()).distanceTo(arms.l[2].getWorldPosition(new THREE.Vector3()));
      const ahead = 0.3 * len + 0.1, gripY = sh.y - 0.97 * len + 0.04;
      walker = makeWalker(gripY); walker.position.z = ahead + 0.125 * walker.userData.s; holder.add(walker);
    }
    // the arms' rest pose, captured before any clip moves them (see _wave and typing in _overlay)
    const armRest = arms ? { l: this._armRest(holder, arms.l, by('middle_01_l')), r: this._armRest(holder, arms.r, by('middle_01_r')) } : null;
    // the fingers (not the thumb) in their rest pose, straight, for gripping a door's handle (see _holdHand)
    const fingers = arms ? Object.fromEntries(['l', 'r'].map(sd => [sd, ['index', 'middle', 'ring', 'pinky']
      .map(f => [1, 2, 3].map(i => by(`${f}_0${i}_${sd}`))).filter(c => c.every(Boolean)).map(c => c.map(b => [b, b.quaternion.clone()]))])) : null;
    // the legs, for walking on stairs (see _stairPose): bones and their rest pose, with the feet flat
    const leg = sd => [by('thigh_' + sd), by('calf_' + sd), by('foot_' + sd)];
    const legs = [leg('l'), leg('r')].every(c => c.every(Boolean)) && by('ball_l') && by('ball_r') ? this._legRest(holder, { l: leg('l'), r: leg('r') }, { l: by('ball_l'), r: by('ball_r') }, by('ball_leaf_l')) : null;
    if (legs && base.clips.walk && base.strike == null) base.strike = this._strikePhase(root, holder, base.clips.walk, legs);
    let sit = null;
    if (seated) {
      sit = this._seatFit(root, mixer, h.seat);
      if (h.seat.kind === 'chair') { const c = makeChair(); c.position.set(h.seat.x, 0, h.seat.z); c.rotation.y = h.seat.yaw; c.traverse(o => { if (o.isMesh) { o.castShadow = o.receiveShadow = true; } }); this.dyn.add(c); extra.push(c); }
      typing = h.seat.kind === 'desk' && !h.phone && !!arms;
    }
    const stoop = cat === 'elder' && !seated ? (h.walker ? 0.2 : 0.09) : 0;
    // bones the per-frame code turns on top of the animation; their animated pose is kept apart, see update()
    // (the right arm also waves, to call a robot over, when the hands are free)
    // (on stairs, the legs, the spine and a hand on the rail too)
    const touched = [neck, head, ...(phone ? arm : []), ...(arms ? arms.l : []), ...(arms ? arms.r : []), ...(spine ? [spine] : []), ...(legs ? [...legs.l, ...legs.r] : [])].filter(Boolean);
    const pose = new Map(touched.map(b => [b, b.quaternion.clone()]));
    // someone on their phone holds the head still over it: neck and head in their rest alignment, not the clip's
    const still = phone ? [neck, head].filter(Boolean).map(b => [b, b.quaternion.clone()]) : null;
    // head orientation relative to the body in the rest pose: rigs differ in how the head bone's axes sit
    root.updateMatrixWorld(true);
    const headRest = head ? holder.getWorldQuaternion(new THREE.Quaternion()).invert().multiply(head.getWorldQuaternion(new THREE.Quaternion())) : null;
    // Frustum culling: three.js would size a skinned mesh's bounds from its first pose, so each part gets a sphere
    // round the whole body instead (standing, seated with the legs forward, or an arm raised), in the part's own
    // frame. People off screen are then skipped by the view, the shadow map and each sensor camera.
    const tall = k * base.height;
    root.traverse(o => {
      if (!o.isSkinnedMesh) return;
      const inv = o.matrixWorld.clone().invert();
      o.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, tall / 2, 0).applyMatrix4(inv), 0.8 * tall / o.matrixWorld.getMaxScaleOnAxis());
      o.frustumCulled = true;
    });
    return { holder, root, mixer, A, base, k, head, neck, arm: phone ? arm : null, pose, headRest, still, speed: 0, gaze: 0, gest: { agree: 0, shake: 0 }, gestT: 0, phone, owned,
      arms, spine, box, walker, typing, stoop, seated, sit, armRest, extra, child: cat === 'child', t: hue * 50, talkW: 0, waveW: 0, doorW: 0, doorAt: new THREE.Vector3(), doorK: new THREE.Vector3(), doorP: new THREE.Vector3(), doorArm: null, fingers, typeW: typing ? 1 : 0, canWave: !!arms && !phone && !box && !walker,
      legs, stairDir: 0, stairDrop: 0, stairLook: 0, stairAlign: 0, stairStill: 0, railW: 0, railK: null,
      palm: arms ? { l: by('middle_01_l'), r: by('middle_01_r') } : null, tips: arms ? { l: by('middle_03_l'), r: by('middle_03_r') } : null, thighs: { l: [by('thigh_l'), by('calf_l')], r: [by('thigh_r'), by('calf_r')] } };
  }

  // A person's clothing colours (linear, alpha 0 = the outfit's own), from their tint.
  _outfit(cloth, hue) {
    const rnd = mulberry32(Math.floor(hue * 4294967296) ^ 0x5bd1e995), pick = list => list[Math.floor(rnd() * list.length)];
    const colour = (list, keep) => { const v = new THREE.Vector4(0, 0, 0, 0), x = pick(list); if (rnd() >= keep) { const c = new THREE.Color(x); v.set(c.r, c.g, c.b, 1); } return v; };
    if (cloth.matched) { const suit = colour(CLOTH.suit, CLOTH_KEEP[0]); return [suit, suit.clone(), colour(CLOTH.top, CLOTH_KEEP[2])]; }
    return [colour(CLOTH.top, CLOTH_KEEP[0]), colour(CLOTH.bottom, CLOTH_KEEP[1]), colour(CLOTH.top, CLOTH_KEEP[2])];
  }

  // Turns a bone by a rotation given in world axes, keeping its parent where it is.
  _turn(bone, qWorld) {
    bone.parent.getWorldQuaternion(_qa); bone.getWorldQuaternion(_qb);
    bone.quaternion.copy(_qa.invert().multiply(_qb.premultiply(qWorld)));
    bone.updateMatrixWorld(true);
  }
  // Swings a bone (by weight w) so that it points from its joint towards `dir` (world), measured to `child`.
  _aim(bone, child, dir, w) {
    const cur = child.getWorldPosition(_va).sub(bone.getWorldPosition(_vb)).normalize();
    this._turn(bone, _qc.setFromUnitVectors(cur, dir).slerp(_qi, 1 - w));
  }
  // Look-at, nods and shakes, and holding a phone, laid over the animated pose.
  // Order: head (gaze, nods, phone), phone arm, stoop, box, walking frame, typing hands, seated hands, wave.
  _overlay(h, av, dt) {
    const up = _vc.set(0, 1, 0), side = _vd.set(1, 0, 0).applyQuaternion(av.holder.quaternion);  // the person's left
    const engaged = !!h.talk && h.talk.phase !== 'approach';  // in a conversation: looks up from the phone, stops typing
    av.gaze += (h.gaze - av.gaze) * Math.min(1, dt * 4);
    let pitch = (h.phone && !engaged ? 0.45 : 0) + av.stairLook, yaw = av.gaze;   // (on stairs: looking at the steps)
    av.gestT += dt;
    for (const g of ['agree', 'shake']) {
      const tgt = h.gesture === g ? 0.9 : 0; av.gest[g] += (tgt - av.gest[g]) * Math.min(1, dt * 3);
      if (av.gest[g] < 1e-3) continue;
      const a = gesture(g, av.gestT);
      pitch += av.gest[g] * a.pitch; yaw += av.gest[g] * a.yaw;
    }
    if (av.still && !engaged) { for (const [b, q] of av.still) { b.quaternion.copy(q); b.updateMatrixWorld(true); } yaw = 0; }
    else if (av.head && av.headRest) {  // the clip may already have the head turned: keep the total within 75° of the body
      av.head.getWorldQuaternion(_qa).premultiply(_qb.copy(av.holder.quaternion).invert()).multiply(_qe.copy(av.headRest).invert());
      _ve.set(0, 0, 1).applyQuaternion(_qa);
      const now = Math.atan2(_ve.x, _ve.z), lim = 75 * Math.PI / 180;
      yaw = clamp(yaw * 0.95, -lim - now, lim - now) / 0.95;
    }
    if (av.neck) this._turn(av.neck, _qc.setFromAxisAngle(up, yaw * 0.35).multiply(_qe.setFromAxisAngle(side, pitch * 0.35)));
    if (av.head) this._turn(av.head, _qc.setFromAxisAngle(up, yaw * 0.6).multiply(_qe.setFromAxisAngle(side, pitch * 0.65)));
    if (av.arm) {  // upper arm hanging close to the body, forearm forward and up, phone in front of the hand
      const [ua, fa, hand] = av.arm, q = av.holder.quaternion;
      this._aim(ua, fa, _ve.set(-0.12, -0.97, 0.2).normalize().applyQuaternion(q), 0.85);
      this._aim(fa, hand, _ve.set(0.42, 0.38, 0.82).normalize().applyQuaternion(q), 0.9);
      hand.getWorldPosition(_va); av.holder.worldToLocal(_va);
      av.phone.position.set(_va.x + 0.02, _va.y + 0.02, _va.z + 0.05);
    }
    av.t += dt;
    const q = av.holder.quaternion, H = av.holder;
    av.waveW += ((h.wave && av.canWave ? 1 : 0) - av.waveW) * Math.min(1, dt * 5);
    const typing = av.typing && !engaged && av.talkW < 0.5, waving = av.waveW > 0.02;  // speaking: hands off the keyboard
    if (av.box || av.walker || av.typeW > 0.01 || av.seated || waving) { H.updateWorldMatrix(false, false); av.walker?.updateWorldMatrix(false, false); }
    if (av.stoop && av.spine) this._turn(av.spine, _qc.setFromAxisAngle(side, av.stoop));
    if (av.box && av.spine) {  // a box held against the chest, hands on its sides
      av.spine.getWorldPosition(_r1); H.worldToLocal(_r1);
      const s = av.box.scale.x;
      av.box.position.set(0, _r1.y - 0.15 * s, _r1.z + 0.29 * s);
      for (const [k, sg] of [['l', 1], ['r', -1]])
        this._reach(...av.arms[k], H.localToWorld(_r4.set(sg * 0.23 * s, av.box.position.y - 0.03 * s, av.box.position.z - 0.02 * s)), _r5.set(sg * 0.8, -1, -0.5).normalize().applyQuaternion(q));
    }
    if (av.walker) {  // hands on the grips; the frame rolls with the walk
      const sp = Math.hypot(h.vx, h.vz);
      for (const w of av.walker.userData.wheels) w.rotation.x += sp * dt / 0.09;
      for (const [k, sg] of [['l', 1], ['r', -1]])
        this._reach(...av.arms[k], av.walker.localToWorld(_r4.set(sg * 0.23 * av.walker.userData.s, 0.86 * av.walker.userData.s + 0.035, -0.125 * av.walker.userData.s)), _r5.set(sg * 0.6, -1, -0.6).normalize().applyQuaternion(q));
    }
    const F = av.seated ? av.sit?.front : null;
    av.typeW += ((typing ? 1 : 0) - av.typeW) * Math.min(1, dt * 4);
    if (av.typeW > 0.01) {  // hands on the keyboard just past the desk's edge, elbows out at the sides, tapping
      const top = F?.top ?? 0.7575, kz = (F?.edge ?? 0.21) + 0.19;
      for (const [k, sg] of [['l', 1], ['r', -1]]) {
        const tap = 0.012 * Math.max(0, Math.sin(av.t * (9 + sg) + sg)) * (Math.sin(av.t * 0.7 + sg) > -0.3 ? 1 : 0);
        // within easy reach (arms 80% stretched), so a child's keys are nearer the edge than an adult's
        const S = H.worldToLocal(av.arms[k][0].getWorldPosition(_r1)), y = top + 0.065 + tap, reach = 0.8 * (av.armRest[k].a + av.armRest[k].b);
        const side = (sg * 0.16 - S.x) ** 2 + (y - S.y) ** 2, z = side < reach * reach ? Math.min(kz, S.z + Math.sqrt(reach * reach - side)) : kz;
        const [ua, fa, hand] = av.arms[k], R0 = av.armRest[k];
        this._reach(ua, fa, hand, H.localToWorld(_r4.set(sg * 0.16, y, Math.max(z, (F?.edge ?? 0.21) + 0.06))), _r5.set(sg * 0.9, -0.45, -0.5).normalize().applyQuaternion(q), av.typeW);
        // palms down, wrists straight
        const dF = H.worldToLocal(hand.getWorldPosition(_r2)).sub(H.worldToLocal(fa.getWorldPosition(_r3)));
        this._orient(H, fa, R0.qF, R0.mF, dF, _t1.set(0, -1, 0), _t2.set(0, 0, 1), av.typeW);
        if (av.child || !R0.mH) {  // a child reaching up to an adult's desk: the hand follows the forearm, the wrist a little up
          hand.quaternion.slerp(R0.hand, av.typeW); hand.updateMatrixWorld(true);
          this._turn(hand, _qc.setFromAxisAngle(_t3.set(1, 0, 0).applyQuaternion(q), -0.3 * av.typeW));
        } else this._orient(H, hand, R0.qH, R0.mH, _t1.set(-sg * 0.12, -0.03, 1), _t2.set(0, -1, 0), _t3.set(0, 0, 1), av.typeW);  // level over the keys
      }
    }
    if (av.seated && av.arms && av.typeW < 0.99) this._seatedHands(av, F);
    if (waving) this._wave(av);
    else if (av.canWave) this._holdHand(h, av, dt);
  }

  // Holding a door open (sim.holdDoor): a hand grips the leaf's handle on the holder's side and follows the leaf as
  // drawn while it swings. The handle is props.js door's: on glass a vertical bar 12 cm from the free edge, 5 cm off
  // the leaf (gripped where it is within reach, 0.65 to 1.25 m up), on wood a lever 14 cm from the edge at 1 m. The
  // grip is a power grip: the palm against the handle, the fingers curled round it, the thumb up along a bar or beside
  // a lever. It reaches out as they open the door, stays while they stand by it (not while they walk to their spot),
  // and lets go when they release the door or when the handle is out of reach.
  _holdHand(h, av, dt) {
    const HD = h.holdDoor, m = HD && this.doorMeshes.get(HD.d.id), H = av.holder, up = _vc.set(0, 1, 0);
    let want = 0;
    // (holding: at their spot, not while they walk to a new one after the opening was changed)
    // (and, to take hold, stopped and turned the way they will face, so the arm does not reach round behind them)
    const turned = h.faceYaw == null || Math.abs(Math.atan2(Math.sin(h.faceYaw - h.yaw), Math.cos(h.faceYaw - h.yaw))) < 0.35;
    const atSpot = HD?.spot && Math.hypot(HD.spot[0] - h.x, HD.spot[1] - h.z) < 0.25 && (av.doorW > 0.3 || turned && Math.hypot(h.vx, h.vz) < 0.2);
    // (moving the door by hand, they keep hold of it throughout)
    if (m && (HD.phase === 'open' || HD.phase === 'release' || (HD.phase === 'hold' || HD.phase === 'place') && (atSpot || HD.move))) {
      const d = HD.d, L = HD.leaf, k = m.userData.k ?? d.open ?? 0, phi = k * DOOR_SWING, zs = d.swing === 'front' ? 1 : -1, glass = d.style === 'glass';
      const ux = -L.side * Math.cos(phi), uz = zs * Math.sin(phi), hx0 = L.side * d.w / 2;   // the leaf from its hinge
      const a = (d.rot || 0) * Math.PI / 180, c = Math.cos(a), sn = Math.sin(a), dx = h.x - d.x, dz = h.z - d.z;
      const hx = dx * c - dz * sn, hz = dx * sn + dz * c;
      const side = Math.sign((hx - hx0) * uz - hz * ux) || 1;   // their side of the leaf
      const e = L.w - (glass ? 0.13 : 0.15), off = glass ? 0.05 : 0.04, gx = hx0 + ux * e + side * uz * off, gz = uz * e - side * ux * off;
      const world = (lx, lz) => [lx * c + lz * sn, -lx * sn + lz * c];
      const [nx, nz] = world(side * uz, -side * ux), [Ux, Uz] = world(ux, uz);   // out of the leaf towards them; along it
      const tall = av.k * av.base.height, y0 = H.getWorldPosition(_t1).y, B = _t2, D = _t5;
      if (glass) D.set(0, 1, 0); else D.set(Ux, 0, Uz);   // the handle's axis
      const hs = glass ? [Math.min(1.0, 0.57 * tall), Math.min(1.12, 0.64 * tall), Math.min(1.25, 0.71 * tall)].map(y => Math.max(0.65, y)) : [1.0];
      // the wrist for a grip on the handle at height y, with that hand. The wrist is straight: the knuckles (K) go on
      // along the forearm (found from where the elbow goes), and the handle lies across the palm (P: the way the palm
      // faces), slanting as in a power grip.
      const grip = (arm, y) => {
        const [ua, fa, hand] = av.arms[arm], S = ua.getWorldPosition(_t3), R0 = av.armRest[arm], sg = arm === 'l' ? 1 : -1;
        const a = S.distanceTo(fa.getWorldPosition(_t4)), b = _t4.distanceTo(hand.getWorldPosition(_t1));
        B.set(d.x + gx * c + gz * sn, y0 + y, d.z - gx * sn + gz * c);
        const palm = hand.getWorldPosition(_t4).distanceTo(av.palm[arm].getWorldPosition(_t1)) * 0.75, K = _gK, P = _gP, At = _gAt;
        K.subVectors(B, S).normalize();
        for (let it = 0; it < 3; it++) {
          P.crossVectors(D, K); if (P.lengthSq() < 1e-6) P.set(-K.z, 0, K.x); P.normalize();
          if (glass ? (arm === 'l' ? -1 : 1) * _t4.crossVectors(K, P).y < 0 : P.y > 0) P.negate();   // thumb up; palm on top of a lever
          At.copy(B).addScaledVector(K, -palm).addScaledVector(P, -0.032);
          const E = this._elbow(S, a, b, At, _t1.set(sg * 0.8, -1, -0.4).normalize().applyQuaternion(H.quaternion));
          K.subVectors(At, E).normalize();   // the forearm
        }
        P.addScaledVector(K, -K.dot(P)).normalize();
        // within reach, and not behind the shoulder (a hand on it stays a little longer)
        const on = av.doorW > 0.3, inFront = H.worldToLocal(_t1.copy(At)).z - H.worldToLocal(_t4.copy(S)).z > (on ? -0.12 : 0.02);
        return inFront && S.distanceTo(At) < (on ? 1.03 : 0.98) * (R0.a + R0.b);
      };
      // as low as reaches (a change of height is eased, below); while they move the door, at the height it has
      let gy = null;
      const pick = arm => [...(HD.move && av.doorW > 0.3 && av.doorY != null ? [av.doorY] : []), ...hs].some(y => grip(arm, gy = y));
      // the hand the simulation says they hold it with; else the one on the handle's side (kept once it is on the door)
      const arm = HD.hand ? (HD.hand > 0 ? 'r' : 'l') : av.doorW > 0.02 && av.doorArm ? av.doorArm : (H.worldToLocal(_t1.set(d.x + gx * c + gz * sn, y0 + 1, d.z - gx * sn + gz * c)).x > 0 ? 'l' : 'r');
      if (av.palm?.[arm] && pick(arm)) {   // the grip found: taken at once by a free hand, eased towards by one on the handle
        // (the same height while they move the door: the hand moves with the handle)
        const same = gy === av.doorY; av.doorY = gy;
        want = 1; const f = av.doorW < 0.05 || av.doorArm !== arm || same && HD.move ? 1 : Math.min(1, dt * 10);
        av.doorArm = arm; av.doorAt.lerp(_gAt, f); av.doorK.lerp(_gK, f).normalize(); av.doorP.lerp(_gP, f).normalize();
      }
    }
    av.doorW += (want - av.doorW) * Math.min(1, dt * 4);
    if (av.doorW < 0.02 || !av.doorArm) return;
    const sd = av.doorArm, sg = sd === 'l' ? 1 : -1, q = H.quaternion, w = av.doorW, [ua, fa, hand] = av.arms[sd], R0 = av.armRest[sd];
    this._reach(ua, fa, hand, _t4.copy(av.doorAt), _r5.set(sg * 0.8, -1, -0.4).normalize().applyQuaternion(q), w);   // the elbow out and down
    if (!R0.mH) return;
    const qi = _qh.copy(q).invert();
    this._orient(H, hand, R0.qH, R0.mH, _t1.copy(av.doorK).applyQuaternion(qi), _t2.copy(av.doorP).applyQuaternion(qi), up, w);
    // the fingers curl round the handle, towards the palm: about K x P
    const A = _t3.crossVectors(av.doorK, av.doorP).normalize();
    for (const chain of av.fingers?.[sd] || []) chain.forEach(([b, q0], i) => {
      b.quaternion.slerp(q0, w); b.updateMatrixWorld(true);
      this._turn(b, _qc.setFromAxisAngle(A, [1.35, 1.5, 1.0][i] * w));
    });
  }


  // Sits a person on their seat: poses them in their seated clip, finds the underside of their hips on the skinned
  // mesh and puts it on the seat (seat.seatY), the hips over the middle of the seat. Works for any body size. Also
  // measures the thighs, which _seatedHands keeps the hands out of. Returns the offsets (to stand up again).
  _seatFit(root, mixer, seat) {
    mixer.update(0); root.updateMatrixWorld(true);
    const P = root.getObjectByName('pelvis').getWorldPosition(new THREE.Vector3());
    const at = n => root.getObjectByName(n).getWorldPosition(new THREE.Vector3()), seg = {}, rad = { thigh_l: [], thigh_r: [], lowerarm_l: [], lowerarm_r: [] };
    for (const sd of ['l', 'r']) { seg['thigh_' + sd] = [at('thigh_' + sd), at('calf_' + sd)]; seg['lowerarm_' + sd] = [at('lowerarm_' + sd), at('hand_' + sd)]; }
    let minY = Infinity;
    const v = new THREE.Vector3(), seat_ = /^(pelvis|thigh_[lr]|spine_01)$/, limb = /^(thigh|lowerarm)_[lr]$/;
    root.traverse(m => {
      if (!m.isSkinnedMesh) return;
      m.skeleton.update();
      const pos = m.geometry.attributes.position, si = m.geometry.attributes.skinIndex, sw = m.geometry.attributes.skinWeight;
      for (let i = 0; i < pos.count; i += 2) {
        let bi = 0, bw = -1; for (let j = 0; j < 4; j++) { const w = sw.getComponent(i, j); if (w > bw) { bw = w; bi = si.getComponent(i, j); } }
        const name = m.skeleton.bones[bi]?.name || '', onSeat = seat_.test(name);
        if (!onSeat && !limb.test(name)) continue;
        m.getVertexPosition(i, v).applyMatrix4(m.matrixWorld);
        if (onSeat && Math.abs(v.z - P.z) < 0.12 && Math.abs(v.x - P.x) < 0.2) minY = Math.min(minY, v.y);
        if (rad[name]) rad[name].push(segDist(v, ...seg[name]));
      }
    });
    const thick = (a, q, d) => a.length ? a.sort((x, y) => x - y)[Math.floor(a.length * q)] : d;  // a limb's radius (with clothes)
    const dy = Number.isFinite(minY) ? (seat.seatY ?? 0.5) - minY - 0.01 : 0.04, dz = -SIT_BACK - P.z;  // sinks 1 cm into the cushion
    root.position.y += dy; root.position.z += dz;
    return { dy, dz, thighR: { l: thick(rad.thigh_l, 0.75, 0.07), r: thick(rad.thigh_r, 0.75, 0.07) },
      sleeve: Math.max(thick(rad.lowerarm_l, 0.95, 0.04), thick(rad.lowerarm_r, 0.95, 0.04)), front: seat.front || null };
  }

  // Keeps a seated person's hands where hands can be: on top of or beside their thighs (the clips' hands rest on the
  // thighs, which on a fuller figure would put them inside), and above the desk or table in front of them.
  _seatedHands(av, F) {
    const H = av.holder, T = av.sit.thighR;
    for (const k of ['l', 'r']) {
      const [ua, fa, hand] = av.arms[k], mid = av.palm[k];
      if (!mid) continue;
      const P = H.worldToLocal(hand.getWorldPosition(_t1).add(mid.getWorldPosition(_t2)).multiplyScalar(0.5));  // palm
      const start = _t5.copy(P);
      for (const sd of ['l', 'r']) {
        const A = H.worldToLocal(av.thighs[sd][0].getWorldPosition(_t2)), B = H.worldToLocal(av.thighs[sd][1].getWorldPosition(_t3));
        const C = closestOnSeg(P, A, B), need = T[sd] + 0.03, d = P.distanceTo(C);
        if (d < need) {  // out of the thigh, mostly upwards (onto it)
          const dir = _t4.subVectors(P, C); if (dir.lengthSq() < 1e-8) dir.set(0, 1, 0);
          dir.normalize(); dir.y += 0.35; dir.normalize();
          P.copy(C).addScaledVector(dir, need);
        }
      }
      if (F) {  // palm and fingertips above the work surface in front of them
        let lift = 0;
        for (const q of [P, av.tips[k] && H.worldToLocal(av.tips[k].getWorldPosition(_t2))]) if (q && overSurface(F, q, 0.03)) lift = Math.max(lift, F.top + 0.03 - q.y);
        P.y += lift;
      }
      if (P.distanceToSquared(start) > 1e-8) {
        const wrist = H.worldToLocal(hand.getWorldPosition(_t2)).add(P.sub(start));
        const pole = fa.getWorldPosition(_r5).sub(ua.getWorldPosition(_t3));  // the elbow stays on its side
        this._reach(ua, fa, hand, H.localToWorld(_r4.copy(wrist)), pole);
      }
      if (!F) continue;
      // a forearm over the table rests on it, not through its edge: lift the whole forearm as far as its lowest point needs
      const E = H.worldToLocal(fa.getWorldPosition(_t1)), Wr = H.worldToLocal(hand.getWorldPosition(_t2));
      let lift = 0;
      for (let i = 0; i <= 6; i++) { const p = _t3.lerpVectors(E, Wr, i / 6); if (overSurface(F, p, 0.06)) lift = Math.max(lift, F.top + av.sit.sleeve + 0.025 - p.y); }  // the sleeve (and the bent elbow), not the bone, on it
      if (lift > 1e-4) {
        lift = Math.min(lift, 0.25); E.y += lift; Wr.y += lift;
        this._aim(ua, fa, H.localToWorld(E).sub(ua.getWorldPosition(_t3)).normalize(), 1);
        this._aim(fa, hand, H.localToWorld(Wr).sub(fa.getWorldPosition(_t3)).normalize(), 1);
      }
    }
  }

  // An arm's rest pose (T-pose, palm down) in the person's frame: bone rotations and frames along each bone.
  _armRest(holder, [ua, fa, hand], knuckle) {
    holder.updateMatrixWorld(true);
    const hq = holder.getWorldQuaternion(new THREE.Quaternion()).invert(), at = b => holder.worldToLocal(b.getWorldPosition(new THREE.Vector3()));
    const S = at(ua), E = at(fa), W = at(hand);
    const fwd = new THREE.Vector3(0, 0, 1), down = new THREE.Vector3(0, -1, 0);
    return {
      qU: hq.clone().multiply(ua.getWorldQuaternion(new THREE.Quaternion())), qF: hq.clone().multiply(fa.getWorldQuaternion(new THREE.Quaternion())),
      // upper arm: the elbow bends forward; forearm: the palm faces down
      mU: frame(new THREE.Matrix4(), E.clone().sub(S), fwd, down).transpose(), mF: frame(new THREE.Matrix4(), W.clone().sub(E), down, fwd).transpose(),
      a: S.distanceTo(E), b: E.distanceTo(W), hand: hand.quaternion.clone(),
      // hand: towards the knuckles, the palm down
      qH: hq.clone().multiply(hand.getWorldQuaternion(new THREE.Quaternion())), mH: knuckle ? frame(new THREE.Matrix4(), at(knuckle).sub(W), down, fwd).transpose() : null };
  }
  // Sets a bone's rotation (blended by w) so that its rest frame `mRestT` (transposed) turns into the frame along
  // `dir` towards `ref`; qRest is its rest rotation, both in the person's frame.
  _orient(H, bone, qRest, mRestT, dir, ref, alt, w) {
    _qa.setFromRotationMatrix(_ma.multiplyMatrices(frame(_mb, dir, ref, alt), mRestT)).multiply(qRest);   // in the person's frame
    _qa.premultiply(H.getWorldQuaternion(_qb));                                                             // world
    _qa.premultiply(bone.parent.getWorldQuaternion(_qb).invert());                                         // the bone's parent
    bone.quaternion.slerp(_qa, w); bone.updateMatrixWorld(true);
  }
  // Calling a robot over: the right hand up beside the head, palm forward, the forearm swaying side to side. The arm is
  // posed from its rest pose with a fixed elbow direction, never from the clip's pose, so it can't flip or twist over.
  _wave(av) {
    const [ua, fa, hand] = av.arms.r, H = av.holder, R0 = av.armRest.r, w = av.waveW, a = R0.a, b = R0.b, L = a + b;
    const S = H.worldToLocal(ua.getWorldPosition(_r1)), sw = Math.sin(av.t * 9);
    const T = _r4.set(S.x + (-0.22 + 0.16 * sw) * L, S.y + 0.76 * L, S.z + 0.22 * L);
    const u = _r6.subVectors(T, S), d = Math.min(u.length(), L * 0.999); u.normalize();
    const x = (a * a - b * b + d * d) / (2 * d), r = Math.sqrt(Math.max(0, a * a - x * x));
    const pole = _r5.set(-1, -0.4, 0.2).normalize(); pole.addScaledVector(u, -u.dot(pole)).normalize();  // elbow out and down
    const E = _r2.copy(S).addScaledVector(u, x).addScaledVector(pole, r), W = _r3.copy(S).addScaledVector(u, d);
    const dU = E.clone().sub(S), dF = W.clone().sub(E), fwd = _ve.set(0.25, 0, 1);  // palm forward, a little inwards
    this._orient(H, ua, R0.qU, R0.mU, dU, dF, fwd, w);
    this._orient(H, fa, R0.qF, R0.mF, dF, fwd, _vd.set(0, 1, 0), w);
    hand.quaternion.slerp(R0.hand, w); hand.updateMatrixWorld(true);
  }

  // Where _reach puts the elbow for a wrist at T: shoulder S, upper arm a, forearm b, bending towards `pole` (world).
  _elbow(S, a, b, T, pole) {
    const u = _r6.subVectors(T, S), L = Math.min(u.length(), (a + b) * 0.999); u.normalize();
    const x = (a * a - b * b + L * L) / (2 * L), r = Math.sqrt(Math.max(0, a * a - x * x));
    const p = pole.addScaledVector(u, -u.dot(pole)).normalize();
    return _r5.copy(S).addScaledVector(u, x).addScaledVector(p, r);
  }
  // Puts a hand's wrist on a point (world) by two-bone IK of upper arm and forearm, the elbow bending towards `pole`.
  // w < 1 blends from the animated pose (raising or lowering a hand).
  _reach(ua, fa, hand, target, pole, w = 1) {
    const S = ua.getWorldPosition(_r1), a = S.distanceTo(fa.getWorldPosition(_r2)), b = _r2.distanceTo(hand.getWorldPosition(_r3));
    const u = _r6.subVectors(target, S), L = Math.min(u.length(), (a + b) * 0.999); u.normalize();
    const x = (a * a - b * b + L * L) / (2 * L), r = Math.sqrt(Math.max(0, a * a - x * x));
    const p = pole.addScaledVector(u, -u.dot(pole)).normalize();
    _r2.copy(S).addScaledVector(u, x).addScaledVector(p, r).sub(S).normalize();  // shoulder -> elbow
    this._aim(ua, fa, _r2, w);
    fa.getWorldPosition(_r2);
    this._aim(fa, hand, _r3.subVectors(target, _r2).normalize(), w);
  }

  // ---------- stairs ----------
  // The legs in their rest pose (feet flat), in the person's frame: the ankle's and the ball's height above the sole,
  // how far the ball and the toes are ahead of the ankle and the heel behind it, the leg's length, each hip's side
  // offset and each foot's rotation. balls: the ball-of-foot bones.
  _legRest(holder, legs, balls, toe) {
    const ball = balls.l;
    holder.updateMatrixWorld(true);
    const hq = holder.getWorldQuaternion(new THREE.Quaternion()).invert(), at = b => holder.worldToLocal(b.getWorldPosition(new THREE.Vector3()));
    const [th, ca, ft] = legs.l, A = at(ft), toes = (toe ? at(toe) : at(ball)).z - A.z;
    return { ...legs, len: at(th).distanceTo(at(ca)) + at(ca).distanceTo(A), ankle: A.y, ball: at(ball).z - A.z, ballY: at(ball).y, toe: toes, heel: 0.3 * toes, balls,
      hip: { l: at(legs.l[0]).x, r: at(legs.r[0]).x },
      q: { l: hq.clone().multiply(ft.getWorldQuaternion(new THREE.Quaternion())), r: hq.clone().multiply(legs.r[2].getWorldQuaternion(new THREE.Quaternion())) } };
  }
  // Phase (0-1) of a walk clip where the left foot is furthest ahead of the right (its heel strike): the stair gait
  // starts each cycle there, so the clip's arms swing with the steps. The bones are put back afterwards.
  _strikePhase(root, holder, clip, legs) {
    const saved = []; root.traverse(o => { if (o.isBone) saved.push([o, o.quaternion.clone(), o.position.clone()]); });
    const mixer = new THREE.AnimationMixer(root); mixer.clipAction(clip).play();
    let best = -Infinity, ph = 0;
    for (let i = 0; i < 48; i++) {
      mixer.setTime(i / 48 * clip.duration); root.updateMatrixWorld(true);
      const d = holder.worldToLocal(legs.l[2].getWorldPosition(_va)).z - holder.worldToLocal(legs.r[2].getWorldPosition(_vb)).z;
      if (d > best) { best = d; ph = i / 48; }
    }
    mixer.stopAllAction(); mixer.uncacheRoot(root);
    for (const [o, q, p] of saved) { o.quaternion.copy(q); o.position.copy(p); }
    root.updateMatrixWorld(true);
    return ph;
  }
  // Height of the tread (or floor beyond the ends) of flight s under a point.
  _treadAt(s, x, z) { return stairTread(s, Math.floor(stairU(s, x, z) / stairSteps(s).run)); }
  // Where a person (or a humanoid robot) a is on a flight of stairs, before their clips run. Returns null off stairs,
  // else the flight, the gait's weight w (0 a metre before the flight, 1 from 0.3 m before it, and only when heading
  // along it), the direction (1 down, -1 up), the position u along the descent, and each foot's step and phase.
  // The feet take one tread each, in turn: a foot stands on its tread while the body passes over it (from 0.6 tread
  // before to 0.6 after), then swings two treads on; both stand together for a fifth of the cycle. The walk clip's
  // phase follows the left foot's (it is pulled there on the way in), so arms and legs stay in step.
  _stairState(a, av, x, z, vx, vz, dt) {
    // (a position that is not a number would set the walk clip's time to NaN, which it never recovers from)
    if (!this.env?.stairs?.length || !av.legs || av.seated || !av.A.walk || !Number.isFinite(x + z)) return null;
    const lv = a.lv ?? 0;
    for (const s of this.env.stairs) {
      const [x0, z0, x1, z1] = s.rect, [dx, dz] = s.dir;
      if (dx ? z < z0 || z > z1 : x < x0 || x > x1) continue;
      const u = stairU(s, x, z);
      if (u < -1 || u > s.len + 1 || (u < 0 ? lv !== s.top : u > s.len ? lv !== s.bottom : lv !== s.top && lv !== s.bottom)) continue;
      const sp = Math.hypot(vx, vz), along = vx * dx + vz * dz;
      if (Math.abs(along) > 0.05) av.stairDir = Math.sign(along);
      const sig = av.stairDir || (u < s.len / 2 ? 1 : -1);
      // off the flight, only for someone walking towards or away from it (not across the landing, nor standing there),
      // eased in and out over a fifth of a second
      const aligned = u >= 0 && u <= s.len ? 1 : sp > 0.1 ? smooth(0.5, 0.85, Math.abs(along) / sp) : 0;
      av.stairAlign += (aligned - av.stairAlign) * Math.min(1, dt * 5);
      // standing still on the flight: a foot in the air finishes its step
      av.stairStill += ((sp < 0.08 ? 1 : 0) - av.stairStill) * Math.min(1, dt * 4);
      const w = smooth(-1, -0.3, Math.min(u, s.len - u)) * av.stairAlign;
      if (w < 1e-3) return null;
      const { run } = stairSteps(s), tau = sig * (u / run - 0.5), feet = {};
      for (const [k, q] of [['l', 0], ['r', 1]]) {
        const rel = (tau - q + 0.6) / 2, m = Math.floor(rel), f = rel - m, J = 2 * m + q;
        const p = (f - 0.6) / 0.4;
        feet[k] = { j: sig * J, j2: sig * (J + 2), f, swing: f >= 0.6, p: p + (1 - p) * av.stairStill };
      }
      // the walk clip: at the left foot's phase, from its heel strike
      const W = av.A.walk, dur = W.getClip().duration, now = W.time / dur, want = ((av.base.strike ?? 0) + feet.l.f) % 1;
      const d = ((want - now + 1.5) % 1) - 0.5, pull = w > 0.99 ? 1 : 1 - Math.exp(-dt * 15 * w);
      W.time = (((now + d * pull) % 1 + 1) % 1) * dur;
      if (w > 0.99) W.timeScale = 0;
      return { s, w, sig, u, feet };
    }
    return null;
  }
  // Poses a person on stairs after their clips ran (see _stairState): the body follows the treads, lowered when a leg
  // would have to stretch further than it can; each foot is put on its tread by two-bone IK (thigh and calf, the knee
  // bending forward), flat while it stands and rolling onto the ball before it lifts; a swinging foot goes up before it
  // goes forward when climbing (clearing the step's edge) and forward before down when descending. The trunk leans
  // into the climb, the head looks down at the steps, and a hand near the rail holds it.
  _stairPose(a, av, S, dt) {
    const { s, w, sig, u, feet } = S, L = av.legs, H = av.holder, q = H.quaternion, { run } = stairSteps(s);
    const [dx, dz] = s.dir, up = sig < 0, side = _t1.set(1, 0, 0).applyQuaternion(q);   // the person's left
    // the ground under the body: straight between the middles of the treads, flat on the floors beyond the ends
    const t = u / run - 0.5, i0 = Math.floor(t), yg = stairTread(s, i0) + (stairTread(s, i0 + 1) - stairTread(s, i0)) * (t - i0);
    H.position.y += (yg - H.position.y) * w;
    // ankle on step j: going up, the toes 3 cm short of the next riser; going down, the heel against the riser behind
    const ankleU = j => (sig > 0 ? j * run : (j + 1) * run) + sig * (up ? Math.max(L.heel + 0.01, run - 0.03 - L.toe) : L.heel + 0.02);
    const ankleY = j => stairTread(s, j) + L.ankle;
    const tgt = _feet, pitch = _pitch;
    for (const k of ['l', 'r']) {
      const F = feet[k], push = up ? 0.55 : 0.35;
      let fu, fy, pt;
      if (!F.swing) {   // standing; the heel rises over the last part, the foot turning on its ball
        pt = push * smooth(0.42, 0.6, F.f); fu = ankleU(F.j); fy = ankleY(F.j) + L.ball * Math.sin(pt);
      } else {
        const p = F.p, h = up ? smooth(0.2, 1, p) : smooth(0, 0.7, p), v = up ? smooth(0, 0.5, p) : smooth(0.3, 1, p);
        fu = ankleU(F.j) + (ankleU(F.j2) - ankleU(F.j)) * h;
        fy = ankleY(F.j) + L.ball * Math.sin(push) * (1 - smooth(0, 0.3, p)) + (ankleY(F.j2) - ankleY(F.j)) * v + (up ? 0.06 : 0.05) * Math.sin(Math.PI * p);
        // toes up while climbing past the edge; going down, a little down before landing (forefoot first)
        pt = push * (1 - smooth(0, 0.3, p)) + (up ? -0.3 * Math.sin(Math.PI * p) : 0.25 * Math.sin(Math.PI * smooth(0.3, 1, p)));
      }
      const lat = 0.9 * L.hip[k];
      tgt[k].set(H.position.x + dx * (fu - u) + side.x * lat, fy, H.position.z + dz * (fu - u) + side.z * lat);
      pitch[k] = pt;
    }
    // lower the body when a foot is further from its hip than the leg reaches (fast), back up slowly
    H.updateMatrixWorld(true);
    let need = 0;
    for (const k of ['l', 'r']) {
      const hip = L[k][0].getWorldPosition(_s3), T = tgt[k], R = L.len * 0.97, dh = Math.hypot(hip.x - T.x, hip.z - T.z), dv = hip.y - T.y;
      need = Math.max(need, dh < R ? dv - Math.sqrt(R * R - dh * dh) : dv);
    }
    av.stairDrop = Math.max(need, av.stairDrop - dt * 0.4);
    H.position.y -= av.stairDrop * w; H.updateMatrixWorld(true);
    // trunk and head
    if (av.spine) this._turn(av.spine, _qc.setFromAxisAngle(side, w * (up ? 0.14 : 0.04)));
    av.stairLook = w * (up ? 0.2 : 0.35);
    // legs: knee forward (and a little out), then the foot's rotation: its rest pose turned by its pitch
    for (const k of ['l', 'r']) {
      const [th, ca, ft] = L[k];
      this._reach(th, ca, ft, tgt[k], _s2.set(Math.sign(L.hip[k]) * 0.15, 0, 1).normalize().applyQuaternion(q), w);
      _qa.copy(q).multiply(_qe.setFromAxisAngle(_t2.set(1, 0, 0), pitch[k])).multiply(L.q[k]);
      ft.quaternion.slerp(_qb.copy(ft.parent.getWorldQuaternion(_qc)).invert().multiply(_qa), w); ft.updateMatrixWorld(true);
      // Nothing under a step: part clip and part steps (w < 1, stepping on or off at an angle), a foot can end up
      // lower than the tread it is over. Lift it onto the tread, keeping how it is turned.
      const A = ft.getWorldPosition(_s3), B = L.balls[k].getWorldPosition(_s4);
      const lift = Math.max(this._treadAt(s, A.x, A.z) + L.ankle - A.y, this._treadAt(s, B.x, B.z) + L.ballY - B.y);
      if (lift > 0.002) {
        ft.getWorldQuaternion(_qe);   // (_reach uses _qa to _qc)
        this._reach(th, ca, ft, A.setY(A.y + lift), _s2.set(Math.sign(L.hip[k]) * 0.15, 0, 1).normalize().applyQuaternion(q), 1);
        ft.quaternion.copy(_qb.copy(ft.parent.getWorldQuaternion(_qc)).invert().multiply(_qe)); ft.updateMatrixWorld(true);
      }
    }
    // a hand on the nearer rail, a little ahead, when it is within reach (hands free, not a child)
    let hold = 0, rail = null;
    if (av.arms && av.canWave && !av.child && !a.wave) {
      const [x0, z0, x1, z1] = s.rect, tan = (s.yTop - s.yBot) / s.len, uh = clamp(u + sig * 0.25, 0.15, s.len - 0.15);
      const ox = dx > 0 ? x0 : x1, oz = dz > 0 ? z0 : z1, ry = s.yTop - uh * tan + Math.hypot(1, tan) + 0.05;   // rail top + wrist
      const lateral = dx ? H.position.z : H.position.x, lo = (dx ? z0 : x0) + 0.07, hi = (dx ? z1 : x1) - 0.07;
      const rl = lateral - lo < hi - lateral ? lo : hi;   // the nearer rail (wrist a little inside it)
      rail = dx ? _s4.set(ox + dx * uh, ry, rl) : _s4.set(rl, ry, oz + dz * uh);
      if (!av.railK || av.railW < 0.05) {   // the hand on that side
        const dl = av.arms.l[0].getWorldPosition(_s3).distanceTo(rail), dr = av.arms.r[0].getWorldPosition(_s3).distanceTo(rail);
        av.railK = dl < dr ? 'l' : 'r';
      }
      const R0 = av.armRest[av.railK], d = av.arms[av.railK][0].getWorldPosition(_s3).distanceTo(rail);
      hold = d < 0.92 * (R0.a + R0.b) ? w : 0;
    }
    av.railW += (hold - av.railW) * Math.min(1, dt * 4);
    if (av.railW > 0.01 && rail) {
      const sg = av.railK === 'l' ? 1 : -1;
      this._reach(...av.arms[av.railK], rail, _s2.set(sg * 0.7, -1, -0.2).normalize().applyQuaternion(q), av.railW);
    }
  }

  // Create 3D objects for new people and robots and remove those that left. Robots get a body (procedural model,
  // humanoid avatar, or URDF model loaded in the background), a dashed path line, a goal marker and a trail.
  sync(sim) {
    this._poseRev = (this._poseRev || 0) + 1;   // (see _sensorBegin)
    const seenH = new Set(), seenR = new Set();
    for (const h of sim.humans) {
      seenH.add(h);
      if (!this.avatars.has(h)) {
        const av = this._avatar(h.model, h); av.holder.userData.human = h; this.dyn.add(av.holder);
        av.space = new THREE.Mesh(this.spaceGeo, this.spaceMat.clone()); av.space.renderOrder = 2; this.overlay.add(av.space);
        this.avatars.set(h, av);
      }
    }
    for (const [h, av] of this.avatars) if (!seenH.has(h)) { this.dyn.remove(av.holder, ...av.extra); this.overlay.remove(av.space); av.mixer.stopAllAction(); av.owned.forEach(m => m.dispose()); this.avatars.delete(h); }
    for (const r of sim.robots) {
      seenR.add(r);
      if (!this.robotMeshes.has(r)) {
        let obj;
        if (r.type === 'humanoid') { obj = this._avatar('xbot', { height: 1, tint: 0.1 }, true); obj.mesh = obj.holder; }
        else if (/^urdf:/.test(r.type)) {
          obj = { mesh: new THREE.Group(), urdf: null };
          const name = r.type.slice(5);
          instantiate(name).then(inst => { obj.mesh.add(inst.object); obj.urdf = inst; })
            .catch(e => { obj.mesh.add(makeRobot('base')); this.onWarn?.(`URDF robot "${name}" could not be shown (${e.message}). Import it from Robots → Import URDF.`); });
        }
        else obj = { mesh: makeRobot(r.type) };
        obj.mesh.userData.robot = r; this.dyn.add(obj.mesh);
        obj.path = new THREE.Line(new THREE.BufferGeometry().setAttribute('position', new THREE.BufferAttribute(new Float32Array(3 * 80), 3)), new THREE.LineDashedMaterial({ color: 0x35d6ff, dashSize: 0.25, gapSize: 0.15, transparent: true, opacity: 0.9, depthTest: false }));
        obj.path.renderOrder = 5; obj.path.frustumCulled = false;
        obj.goal = this._goalMarker(); obj.trail = new THREE.Line(new THREE.BufferGeometry().setAttribute('position', new THREE.BufferAttribute(new Float32Array(3 * 600), 3)), new THREE.LineBasicMaterial({ color: 0xffa13d, transparent: true, opacity: 0.8 }));
        obj.trail.frustumCulled = false; obj.trailN = 0; obj.trailT = 0;
        this.overlay.add(obj.path, obj.goal, obj.trail);
        this.robotMeshes.set(r, obj);
      }
    }
    for (const [r, obj] of this.robotMeshes) if (!seenR.has(r)) { this.dyn.remove(obj.mesh); this.overlay.remove(obj.path, obj.goal, obj.trail); this.robotMeshes.delete(r); }
    if (this.selected && !seenH.has(this.selected) && !seenR.has(this.selected)) this.selected = null;
    this._groupOverlays(sim);
  }

  // Remove every person and robot from the scene (before a new Sim is shown).
  clearAgents() {
    for (const [, av] of this.avatars) { this.dyn.remove(av.holder, ...av.extra); this.overlay.remove(av.space); av.owned.forEach(m => m.dispose()); }
    for (const [, o] of this.robotMeshes) { this.dyn.remove(o.mesh); this.overlay.remove(o.path, o.goal, o.trail); }
    this.avatars.clear(); this.robotMeshes.clear(); this.selected = null;
  }

  // Shared overlay pieces: the personal-space disc (a radial gradient ring), the selection ring, and the layers for
  // regions, groups / queues and conversation links.
  _initOverlayAssets() {
    const c = document.createElement('canvas'); c.width = c.height = 128; const g = c.getContext('2d');
    const gr = g.createRadialGradient(64, 64, 0, 64, 64, 64);
    gr.addColorStop(0, 'rgba(255,255,255,0.0)'); gr.addColorStop(0.55, 'rgba(255,255,255,0.10)'); gr.addColorStop(0.92, 'rgba(255,255,255,0.55)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = gr; g.fillRect(0, 0, 128, 128);
    const t = new THREE.CanvasTexture(c);
    this.spaceGeo = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
    this.spaceMat = new THREE.MeshBasicMaterial({ map: t, color: 0x3ad1c4, transparent: true, depthWrite: false, opacity: 0.8, polygonOffset: true, polygonOffsetFactor: -2 });
    this.selRing = new THREE.Mesh(new THREE.RingGeometry(0.5, 0.56, 48).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: 0xffd23f, transparent: true, depthWrite: false }));
    this.selRing.visible = false; this.selRing.renderOrder = 4; this.overlay.add(this.selRing);
    this.regionGroup = new THREE.Group(); this.overlay.add(this.regionGroup);
    this.groupLayer = new THREE.Group(); this.overlay.add(this.groupLayer);
    this.talkLayer = new THREE.Group(); this.overlay.add(this.talkLayer); this.talkLines = [];
    this.ghost = null;
    this.sensorLayer = new THREE.Group(); this.sensorLayer.visible = false; this.overlay.add(this.sensorLayer);
    this.sensorVis = new Map();   // robot id + sensor id -> { group, geometry, res (the result drawn) }
  }

  // A dashed line on the floor between a robot and the person it is in a conversation with, coloured by phase.
  _talkLinks(sim, alpha) {
    const list = sim.talk?.list || [], on = this.show.talk !== false;
    while (this.talkLines.length < list.length) {
      const ln = new THREE.Line(new THREE.BufferGeometry().setAttribute('position', new THREE.BufferAttribute(new Float32Array(6), 3)),
        new THREE.LineDashedMaterial({ color: 0xb37dff, dashSize: 0.16, gapSize: 0.1, transparent: true, opacity: 0.9, depthTest: false }));
      ln.renderOrder = 5; ln.frustumCulled = false; this.talkLayer.add(ln); this.talkLines.push(ln);
    }
    this.talkLines.forEach((ln, i) => {
      const I = list[i]; ln.visible = on && !!I;
      if (!ln.visible) return;
      const p = ln.geometry.attributes.position, lerp = (o, prev, now) => o[now] + ((o[prev] ?? o[now]) - o[now]) * (1 - alpha);
      for (const [k, o] of [[0, I.robot], [1, I.human]]) p.setXYZ(k, lerp(o, 'px', 'x'), 0.04, lerp(o, 'pz', 'z'));
      p.needsUpdate = true; ln.computeLineDistances();
      ln.material.color.set({ approach: 0xffb02e, asking: 0xffb02e, declining: 0xff5a5a, joining: 0x35d6ff, talking: 0xb37dff }[I.phase] ?? 0xb37dff);
    });
  }

  // What a person's voice should sound like: gender from their character (file names say man_ / woman_ / boy / girl).
  voiceInfo(h) {
    const f = (this.avatars.get(h)?.base?.file || '').toLowerCase();
    return { gender: /woman|girl|female/.test(f) ? 'f' : /man|boy|male/.test(f) ? 'm' : null, body: f };
  }

  // A robot's goal: a ring on the floor with a thin beam.
  _goalMarker() {
    const g = new THREE.Group();
    const ring = new THREE.Mesh(new THREE.RingGeometry(0.22, 0.3, 40).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: 0x35d6ff, transparent: true, opacity: 0.95, depthWrite: false }));
    ring.position.y = 0.01; g.add(ring);
    const beam = new THREE.Mesh(new THREE.CylinderGeometry(0.015, 0.015, 1.6, 8), new THREE.MeshBasicMaterial({ color: 0x35d6ff, transparent: true, opacity: 0.6 }));
    beam.position.y = 0.8; g.add(beam);
    return g;
  }

  // Orange rings around conversation circles and a faint strip along each queue.
  _groupOverlays(sim) {
    this.groupLayer.clear();
    const mat = new THREE.MeshBasicMaterial({ color: 0xff9f43, transparent: true, opacity: 0.55, depthWrite: false });
    for (const c of sim.chats) { const m = new THREE.Mesh(new THREE.RingGeometry(c.ro + 0.38, c.ro + 0.45, 48).rotateX(-Math.PI / 2), mat); m.position.set(c.x, (c.y || 0) + 0.012, c.z); this.groupLayer.add(m); }
    for (const Q of sim.queues) {
      const n = Math.max(1, Q.order.length), len = Q.spacing * (n - 0.5);
      const m = new THREE.Mesh(new THREE.PlaneGeometry(0.9, len).rotateX(-Math.PI / 2), mat);
      m.position.set(Q.x + Math.sin(Q.dir) * len / 2, (Q.lv || 0) * (this.env?.storey || 0) + 0.012, Q.z + Math.cos(Q.dir) * len / 2); m.rotation.y = Q.dir; m.material = mat.clone(); m.material.opacity = 0.18; this.groupLayer.add(m);
    }
  }

  // Draw regions on the floor: { reg: {x, z, r} or {x, z, w, d}, optional path (waypoints), color }.
  setRegions(list) {
    this.regionGroup.clear();
    for (const { reg, color, label } of list) {
      if (!reg) continue;
      const mat = new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.22, depthWrite: false });
      const edge = new THREE.LineBasicMaterial({ color, transparent: true, opacity: 0.9 });
      let geo;
      if (reg.w != null || reg.d != null) geo = new THREE.PlaneGeometry(reg.w ?? 1, reg.d ?? 1).rotateX(-Math.PI / 2);
      else geo = new THREE.CircleGeometry(Math.max(0.25, reg.r ?? 0.3), 40).rotateX(-Math.PI / 2);
      const ry = (reg.level || 0) * (this.env?.storey || 0);   // a region's floor
      const m = new THREE.Mesh(geo, mat); m.position.set(reg.x, ry + 0.015, reg.z); m.renderOrder = 3;
      const e = new THREE.LineSegments(new THREE.EdgesGeometry(geo), edge); e.position.copy(m.position);
      this.regionGroup.add(m, e);
      if (reg.path) {
        const pts = reg.path.map(p => new THREE.Vector3(p[0], (p[2] ?? reg.level ?? 0) * (this.env?.storey || 0) + 0.03, p[1])); if (reg.loop) pts.push(pts[0].clone());
        this.regionGroup.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), edge));
      }
    }
  }

  // Translucent preview of the obstacle being placed, following the pointer (moveGhost).
  setGhost(type, o) {
    if (this.ghost) { this.overlay.remove(this.ghost); this.ghost = null; }
    if (!type) return;
    this.ghost = makeObstacle(o, false);
    this.ghost.traverse(m => { if (m.isMesh) { m.material = new THREE.MeshBasicMaterial({ color: 0x35d6ff, transparent: true, opacity: 0.35, depthWrite: false }); m.castShadow = false; } });
    this.overlay.add(this.ghost);
  }
  moveGhost(x, z) { if (this.ghost) this.ghost.position.set(x, 0, z); }

  // ---------- per-frame ----------
  // Pose everything for this frame. alpha (0-1) interpolates between the previous and current simulation step, so
  // motion is smooth whatever the frame rate; dt is the simulated time since the last frame (0 while paused).
  update(sim, alpha, dt) {
    this._poseRev = (this._poseRev || 0) + 1;   // (see _sensorBegin)
    const show = this.show;
    // Several floors: what is above the floor being viewed is hidden (people and robots by their height).
    const multi = this.env?.floors?.length > 1, vY = this.viewLevel != null && multi ? this.viewLevel * this.env.storey + 1.6 : Infinity;
    // (a sim that has not stepped yet, e.g. just restarted while paused, has no previous position: the current one)
    const lerpX = a => (a.px ?? a.x) + (a.x - (a.px ?? a.x)) * alpha, lerpZ = a => (a.pz ?? a.z) + (a.z - (a.pz ?? a.z)) * alpha;
    const lerpY = a => (a.py ?? a.y ?? 0) + ((a.y ?? 0) - (a.py ?? a.y ?? 0)) * alpha;
    for (const [lv, g] of this.levelGroups) g.visible = this.viewLevel == null || lv <= this.viewLevel;
    this._animateDoors(sim);
    for (const [h, av] of this.avatars) {
      const vis = h.active && (h.y ?? 0) <= vY; av.holder.visible = vis && !(this.camMode === 'human' && this.selected === h);
      av.space.visible = vis && show.space;
      if (!vis) continue;
      const x = lerpX(h), z = lerpZ(h), yaw = lerpAngle(h.pyaw ?? h.yaw, h.yaw, alpha);
      const y = lerpY(h);
      av.holder.position.set(x, y, z); av.holder.rotation.y = yaw;
      if (av.seated && !h.seat) {  // stood up (a new goal): the standing idle instead, on their own feet
        av.seated = av.typing = false; av.root.position.z -= av.sit.dz; av.root.position.y -= av.sit.dy;
        const a = av.mixer.clipAction(av.base.clips.idle); a.play(); a.setEffectiveWeight(av.A.idle.getEffectiveWeight()); av.A.idle.stop(); av.A.idle = a;
        av.A.speak?.stop(); av.A.speak = null;
        if (av.base.clips.talk) { av.A.speak = av.mixer.clipAction(av.base.clips.talk); av.A.speak.play(); av.A.speak.setEffectiveWeight(0); }
      }
      // Blend the clips by smoothed speed: idle (or speaking) when standing, walk, run from ~1.75 m/s, fast above 3 m/s.
      // Clip playback speed follows the walking speed so the feet don't slide.
      const sp = Math.hypot(h.vx, h.vz); av.speed += (sp - av.speed) * Math.min(1, dt * 6);
      const s = av.speed, run = clamp((s - 1.75) / 0.5, 0, 1), move = clamp((s - 0.05) / 0.25, 0, 1);
      const A = av.A;
      const fast = A.fast ? clamp((s - 3.0) / 0.6, 0, 1) : 0;  // jog, then a full run above about 3 m/s
      // speaking: the talking clip (standing or seated) fades in while their line plays
      av.talkW += ((A.speak && sim.speaking(h) ? 1 : 0) - av.talkW) * Math.min(1, dt * 4);
      A.idle?.setEffectiveWeight((1 - move) * (1 - av.talkW)); A.speak?.setEffectiveWeight((1 - move) * av.talkW); A.walk?.setEffectiveWeight(move * (1 - run));
      A.run?.setEffectiveWeight(move * run * (1 - fast)); A.fast?.setEffectiveWeight(move * run * fast);
      // (someone stepping back while they face one way, as a door holder pulling the door open: the walk played backwards)
      const back = h.faceLock && sp > 0.05 && h.vx * Math.sin(h.yaw) + h.vz * Math.cos(h.yaw) < -0.4 * sp;
      if (A.walk) A.walk.timeScale = clamp(s / (av.base.walkSpeed * av.k), 0.45, 1.8) * (back ? -1 : 1);
      if (A.run) A.run.timeScale = clamp(s / (av.base.runSpeed * av.k), 0.6, 1.5);
      if (A.fast) A.fast.timeScale = clamp(s / (av.base.fastSpeed * av.k), 0.6, 1.5);
      const stair = this._stairState(h, av, x, z, h.vx, h.vz, dt);   // on stairs: the walk clip follows the steps
      // The overlay below turns some bones on top of the animation. The mixer only writes a bone when its animated
      // value changed, so on a frame where the pose is static (paused, trial ended) it would keep last frame's
      // turn and the next turn would stack on top: the head spins. Put the clean pose back before the mixer runs.
      for (const [b, q] of av.pose) b.quaternion.copy(q);
      av.mixer.update(dt);
      for (const [b, q] of av.pose) q.copy(b.quaternion);
      // Bones are lazy from here (see boneFresh): the holder and what else is not a bone is brought up to date now.
      _posing = this.lazyBones !== false;
      try {
        av.holder.updateMatrixWorld(true);
        if (stair) this._stairPose(h, av, stair, dt); else { av.stairLook = 0; av.railW = 0; av.stairDrop = 0; }
        this._overlay(h, av, dt);
      } finally { _posing = false; }
      // personal space: ellipse elongated in walking direction, red when a robot intrudes
      let near = 9; for (const r of sim.robots) if (Math.abs((r.y || 0) - (h.y || 0)) < 1.6) near = Math.min(near, Math.hypot(r.x - h.x, r.z - h.z) - r.r - h.r);
      const front = 1.0 + 0.6 * s;
      av.space.scale.set(1.5, 1, 1.5 + front * 0.6); av.space.position.set(x + Math.sin(yaw) * front * 0.18, y + 0.01, z + Math.cos(yaw) * front * 0.18); av.space.rotation.y = yaw;
      av.space.material.color.set(near < 0.45 ? 0xff4d4d : near < 1.2 ? 0xffb02e : 0x3ad1c4);
      av.space.material.opacity = near < 1.2 ? 0.95 : 0.55;
    }
    // Robots: interpolated pose, status (for the light and the inspector), moving parts, the planned path from the
    // current waypoint on, the goal marker, and the trail (a point every 0.2 s, the last 600 kept).
    for (const [r, obj] of this.robotMeshes) {
      const x = lerpX(r), z = lerpZ(r), yaw = lerpAngle(r.pyaw ?? r.yaw, r.yaw, alpha);
      const y = lerpY(r), sY = this.env?.storey || 0;
      obj.mesh.position.set(x, y, z); obj.mesh.rotation.y = yaw;
      obj.mesh.visible = !(this.camMode === 'pov' && this.selected === r) && (r.y ?? 0) <= vY;
      const u = obj.mesh.userData;
      let state = 'move';
      if (r.done) state = 'done'; else if (Math.abs(r.v) < 0.05) state = 'wait';
      const partner = sim.talk.partnerOf(r), speaking = sim.speaking(r);
      let near = 9; for (const h of sim.humans) if (h.active && h !== partner && Math.abs((h.y || 0) - (r.y || 0)) < 1.6) near = Math.min(near, Math.hypot(h.x - r.x, h.z - r.z) - h.r - r.r);
      if (near < 0.45) state = 'close';
      if ((partner || speaking) && state !== 'close') state = 'talk';
      r.vizState = state;
      if (u.led) {
        const c = { move: 0x00d0ff, wait: 0xffb000, close: 0xff3b3b, done: 0x37e06b, talk: 0xb37dff }[state]; u.led.color.set(c); u.led.emissive.set(c);
        // pulses with the voice while it speaks (the audio level when it is playing, else a steady pulse)
        u.led.emissiveIntensity = speaking ? 1.2 + 4.5 * (this.levelOf?.(r) ?? (0.5 + 0.5 * Math.sin(performance.now() / 55))) : 2.5;
      }
      for (const w of u.wheels || []) w.rotation.x = r.legT / 0.12;
      if (u.lidar) u.lidar.rotation.y += dt * 20;
      if (u.flag) u.flag.rotation.y = Math.sin(performance.now() / 300) * 0.3;
      if (u.head) {
        let tgt = 0, bd = 4;
        if (partner) { const rel = Math.atan2(partner.x - r.x, partner.z - r.z) - r.yaw; tgt = Math.atan2(Math.sin(rel), Math.cos(rel)); }
        else for (const h of sim.humans) { if (!h.active) continue; const d = Math.hypot(h.x - r.x, h.z - r.z); if (d < bd) { const rel = Math.atan2(h.x - r.x, h.z - r.z) - r.yaw; const w = Math.atan2(Math.sin(rel), Math.cos(rel)); if (Math.abs(w) < 1.6) { bd = d; tgt = w; } } }
        u.head.rotation.y += (clamp(tgt, -1, 1) - u.head.rotation.y) * Math.min(1, dt * 3);
      }
      if (obj.urdf && dt > 0) spinWheels(obj.urdf, r.v, r.w, dt);
      if (obj.mixer) {
        const s = Math.abs(r.v), move = clamp(s / 0.25, 0, 1);
        obj.talkW += ((obj.A.speak && speaking ? 1 : 0) - obj.talkW) * Math.min(1, dt * 4);
        obj.A.idle.setEffectiveWeight((1 - move) * (1 - obj.talkW)); obj.A.speak?.setEffectiveWeight((1 - move) * obj.talkW);
        obj.A.walk.setEffectiveWeight(move); obj.A.run.setEffectiveWeight(0);
        obj.A.walk.timeScale = clamp(s / (obj.base.walkSpeed * obj.k), 0.4, 1.6);
        // on stairs, the humanoid steps from tread to tread like people (see _stairState)
        const stair = this._stairState(r, obj, x, z, Math.sin(r.yaw) * r.v, Math.cos(r.yaw) * r.v, dt);
        for (const [b, q] of obj.pose) b.quaternion.copy(q);
        obj.mixer.update(dt);
        for (const [b, q] of obj.pose) q.copy(b.quaternion);
        if (stair) this._stairPose(r, obj, stair, dt); else obj.stairDrop = 0;
      }
      // path + goal
      const pos = obj.path.geometry.attributes.position; let n = 0;
      if (show.paths && r.path && !r.done) {
        pos.setXYZ(n++, x, y + 0.05, z);
        for (let i = r.pi; i < r.path.length && n < 80; i++) pos.setXYZ(n++, r.path[i][0], (r.path[i][2] ?? r.lv ?? 0) * sY + 0.05, r.path[i][1]);
      }
      obj.path.geometry.setDrawRange(0, n); pos.needsUpdate = true; obj.path.computeLineDistances(); obj.path.visible = n > 1;
      obj.goal.visible = show.paths && !!r.goal && !r.done && ((r.goal[2] ?? 0) * sY <= vY); if (r.goal) obj.goal.position.set(r.goal[0], (r.goal[2] ?? r.lv ?? 0) * sY, r.goal[1]);
      // trail
      obj.trailT -= dt;
      if (obj.trailT <= 0) {
        obj.trailT = 0.2; const tp = obj.trail.geometry.attributes.position;
        if (obj.trailN >= 600) { tp.array.copyWithin(0, 3); obj.trailN = 599; }
        tp.setXYZ(obj.trailN++, x, y + 0.03, z); tp.needsUpdate = true; obj.trail.geometry.setDrawRange(0, obj.trailN);
      }
      obj.trail.visible = show.trails;
    }
    this._talkLinks(sim, alpha);
    this.groupLayer.visible = show.groups; this.regionGroup.visible = show.regions;
    // Cutaway: lower the indoor walls in the orbit and top views, restore them in the robot and person views.
    // Only while the camera is above the ceiling of the (highest shown) floor: from inside a room, at eye level, the
    // walls reach the ceiling.
    const cut = this.cutaway && (this.camMode === 'orbit' || this.camMode === 'top') && this.env && !this.env.outdoor &&
      (this.camMode === 'top' || this.camera.position.y > this._ceilingY() - 0.15);
    if (cut !== this._cutState) {
      this._cutState = cut;
      for (const m of this.cut) m.scale.y = cut ? (m.userData.cutH ?? 1.15) / (m.userData.fullH ?? this.env?.ceiling ?? 3) : 1;
      for (const m of this.cutHide) m.visible = !cut;
    }
    if (sim.queues.length || sim.chats.length) { this._qT = (this._qT || 0) - dt; if (this._qT <= 0) { this._qT = 1; this._groupOverlays(sim); } }
    // selection
    const sel = this.selected;
    if (sel && (sel.kind === 'robot' || sel.active)) { this.selRing.visible = true; this.selRing.position.set(sel.x, (sel.y || 0) + 0.02, sel.z); const k = sel.kind === 'robot' ? sel.r / 0.32 + 0.3 : 0.75; this.selRing.scale.setScalar(k); }
    else this.selRing.visible = false;
    this._drawSensors(sim);
    this._camera(dt);
  }

  // ---------- sensors ----------
  // The sensor-ray overlay: 2D lidar rays (amber) and every return (red), every 3D lidar return (coloured by height:
  // blue at the floor, through green and yellow, to red at 3 m and above), and the field of view of
  // cameras (cyan) and RGB-D cameras (green) as a frustum. Lidars are drawn from the hub's latest result, posed where
  // the sensor was when it measured; frustums follow the robot every frame.
  _drawSensors(sim) {
    const on = this.show.sensors === true && !!this.sensors;
    this.sensorLayer.visible = on;
    if (!on) return;
    const seen = new Set();
    for (const r of sim.robots) for (const s of r.sensors || []) {
      if (!s.enabled) continue;
      const k = r.id + '\u0000' + s.id;
      seen.add(k);
      let v = this.sensorVis.get(k);
      if (!v || v.type !== s.type) { if (v) this._dropSensorVisual(k); v = this._sensorVisual(s); this.sensorLayer.add(v.group); this.sensorVis.set(k, v); }
      if (s.type === 'camera' || s.type === 'rgbd') { this._frustum(v, r, s); continue; }
      const res = this.sensors.last.get(k);
      v.group.visible = !!res;
      if (!res || res === v.res) continue;
      v.res = res;
      if (s.type === 'lidar2d') this._fillScan(v, res); else this._fillCloud(v, res);
    }
    for (const k of [...this.sensorVis.keys()]) if (!seen.has(k)) this._dropSensorVisual(k);
  }
  _sensorVisual(s) {
    const g = new THREE.Group(), geo = n => new THREE.BufferGeometry().setAttribute('position', new THREE.BufferAttribute(new Float32Array(n * 3), 3));
    const v = { type: s.type, group: g, res: null };
    if (s.type === 'lidar2d') {
      v.lines = new THREE.LineSegments(geo(s.samples * 2), new THREE.LineBasicMaterial({ color: 0xffb02e, transparent: true, opacity: 0.35, depthWrite: false }));
      v.points = new THREE.Points(geo(s.samples), new THREE.PointsMaterial({ color: 0xff5a5a, size: 0.045, depthWrite: false }));
      g.add(v.lines, v.points);
    } else if (s.type === 'lidar3d') {
      v.points = new THREE.Points(geo(s.samples * s.channels), new THREE.PointsMaterial({ vertexColors: true, size: 0.035, depthWrite: false }));
      v.points.geometry.setAttribute('color', new THREE.BufferAttribute(new Float32Array(s.samples * s.channels * 3), 3));
      g.add(v.points);
    } else {
      v.lines = new THREE.LineSegments(geo(16), new THREE.LineBasicMaterial({ color: s.type === 'rgbd' ? 0x3ee07a : 0x35d6ff, transparent: true, opacity: 0.9 }));
      g.add(v.lines);
    }
    g.traverse(o => { o.frustumCulled = false; o.renderOrder = 6; });
    return v;
  }
  _dropSensorVisual(k) {
    const v = this.sensorVis.get(k); if (!v) return;
    this.sensorLayer.remove(v.group);
    v.group.traverse(o => { o.geometry?.dispose(); o.material?.dispose(); });
    this.sensorVis.delete(k);
  }
  // A dot at every return, and rays to them (every few rays when there are many, at most about 360 lines).
  _fillScan(v, res) {
    const lp = v.lines.geometry.attributes.position, pp = v.points.geometry.attributes.position, n = res.ranges.length;
    const step = Math.max(1, Math.ceil(n / 360)), [ox, oy, oz] = res.pose.o;
    let nl = 0, np = 0;
    for (let i = 0; i < n; i++) {
      const t = res.ranges[i]; if (!Number.isFinite(t)) continue;
      const a = res.angleMin + i * res.angleInc, w = toWorld(res.pose, [Math.cos(a) * t, Math.sin(a) * t, 0]);
      pp.setXYZ(np++, w[0], w[1], w[2]);
      if (i % step === 0) { lp.setXYZ(nl++, ox, oy, oz); lp.setXYZ(nl++, w[0], w[1], w[2]); }
    }
    v.lines.geometry.setDrawRange(0, nl); v.points.geometry.setDrawRange(0, np);
    lp.needsUpdate = pp.needsUpdate = true;
  }
  _fillCloud(v, res) {
    const pp = v.points.geometry.attributes.position, cp = v.points.geometry.attributes.color, p = res.points, n = Math.min(p.length / 3, pp.count);
    for (let i = 0; i < n; i++) {
      const w = toWorld(res.pose, [p[i * 3], p[i * 3 + 1], p[i * 3 + 2]]), u = Math.max(0, Math.min(1, w[1] / 3));
      pp.setXYZ(i, w[0], w[1], w[2]);
      cp.setXYZ(i, Math.min(1, Math.max(0, 1.5 - Math.abs(4 * u - 3))), Math.min(1, Math.max(0, 1.5 - Math.abs(4 * u - 2))), Math.min(1, Math.max(0, 1.5 - Math.abs(4 * u - 1))));
    }
    v.points.geometry.setDrawRange(0, n); pp.needsUpdate = cp.needsUpdate = true;
  }
  // A camera's field of view as a pyramid: 2 m deep (RGB-D: up to its depth range, at most 3 m).
  _frustum(v, r, s) {
    const pose = sensorWorld(r, s), L = s.type === 'rgbd' ? Math.min(3, s.depthMax) : 2;
    const tw = Math.tan(s.hfov * Math.PI / 360), th = Math.tan(cameraIntrinsics(s).vfov * Math.PI / 360);
    const c = [[1, tw, th], [1, -tw, th], [1, -tw, -th], [1, tw, -th]].map(q => toWorld(pose, q.map(x => x * L)));
    const p = v.lines.geometry.attributes.position; let k = 0;
    for (let i = 0; i < 4; i++) { p.setXYZ(k++, ...pose.o); p.setXYZ(k++, ...c[i]); p.setXYZ(k++, ...c[i]); p.setXYZ(k++, ...c[(i + 1) % 4]); }
    p.needsUpdate = true;
  }

  // The camera the POV view of robot r looks through: the one picked with "View" in the Robots window, else its first
  // enabled camera. null: the robot has none (the POV then uses a fixed eye height).
  povCameraOf(r) {
    const cams = (r.sensors || []).filter(s => s.enabled && (s.type === 'camera' || s.type === 'rgbd'));
    return cams.find(s => s.id === this.povSensor) || cams[0] || null;
  }

  // Render what a robot's camera sees. Returns { w, h, rgb (Uint8Array, rgb8, rows top to bottom), depth (Float32Array
  // of metres along the optical axis, NaN outside depthMin..depthMax; RGB-D only) }.
  // The colour image goes through the same tone mapping and sRGB output as the screen (OutputPass), without the
  // screen's ambient occlusion and bloom. Overlays and the robot's own body are hidden while it renders, and the sun's
  // shadow map from the last frame is reused.
  // Camera s of robot r for ROS, read back without waiting for the GPU. want: the forms wanted, so nothing is read
  // back or converted for a stream nobody takes. raw: rgb (rgb8, image row order), jpeg: rgba (opaque, image row
  // order, for a canvas to encode), depth: depth (32FC1 metres, NaN outside the depth range; RGB-D only).
  // done({ w, h, rgb, rgba, depth }) is called from pollReads() once all of them are back. The arrays are only good
  // during that call (see _readAsync): ros.js copies them into its messages.
  captureCameraAsync(r, s, want, done) {
    const depth = s.type === 'rgbd' && !!want.depth, T = this._renderCamera(r, s, { depth }), { w, h } = T;
    const img = { w, h, rgb: null, rgba: null, depth: null }, tight = (w * 3) % 4 === 0;
    let left = 0;
    // its reads in one batch: they are handed over together
    this._readRoom(w * h * ((want.raw && tight ? 3 : 0) + (want.jpeg || (want.raw && !tight) ? 4 : 0) + (depth ? 4 : 0)));
    const read = (rt, set) => { left++; this._readAsync(rt, b => { set(b); if (--left === 0) done(img); }); };
    if (want.raw && tight) read(this._pack('rgb', T.ldr.texture, w, h), b => { img.rgb = b; });
    if (want.jpeg || (want.raw && !tight)) read(this._pack('rgba', T.ldr.texture, w, h), b => {
      if (want.jpeg) img.rgba = new Uint8ClampedArray(b.buffer, b.byteOffset, b.length);
      if (want.raw && !tight) { const rgb = img.rgb = new Uint8Array(w * h * 3); for (let k = 0, n = w * h; k < n; k++) { rgb[k * 3] = b[k * 4]; rgb[k * 3 + 1] = b[k * 4 + 1]; rgb[k * 3 + 2] = b[k * 4 + 2]; } }
    });
    if (depth) read(this._pack('float', T.depth.texture, w, h, { flip: 1, range: 1, lo: s.depthMin, hi: s.depthMax }), b => { img.depth = new Float32Array(b.buffer, b.byteOffset, b.length >> 2); });
    if (!left) done(img);
  }
  // The same, waiting for the result (scripts and tests).
  captureCamera(sim, r, s, want = { raw: true, depth: true }) {
    let out = null;
    this.captureCameraAsync(r, s, want, img => { out = { ...img, rgb: img.rgb?.slice() ?? null, rgba: img.rgba?.slice() ?? null, depth: img.depth?.slice() ?? null }; });
    this.pollReads(true);
    return out;
  }

  // Pack texture src (w x h) for read-back (see PACK_FRAG) into a target of this mode and size, and return it.
  _pack(mode, src, w, h, u = {}) {
    const R3 = this.renderer, ow = mode === 'rgb' ? w * 3 / 4 : w, key = `${mode} ${w}x${h}`;
    this._packRT ??= new Map();
    let rt = this._packRT.get(key);
    if (!rt) {
      if (this._packRT.size >= 16) { const [k0, r0] = this._packRT.entries().next().value; r0.dispose(); this._packRT.delete(k0); }
      rt = new THREE.WebGLRenderTarget(ow, h, { minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, depthBuffer: false, generateMipmaps: false });
      this._packRT.set(key, rt);
    }
    this._packQuad ??= {};
    const q = this._packQuad[mode] ??= new FullScreenQuad(new THREE.ShaderMaterial({ vertexShader: PACK_VERT, fragmentShader: PACK_FRAG[mode],
      uniforms: { tSrc: { value: null }, flip: { value: 0 }, range: { value: 0 }, lo: { value: 0 }, hi: { value: 0 } }, depthTest: false, depthWrite: false }));
    const U = q.material.uniforms;
    U.tSrc.value = src; U.flip.value = u.flip ? 1 : 0; U.range.value = u.range ? 1 : 0; U.lo.value = u.lo ?? 0; U.hi.value = u.hi ?? 0;
    const prev = R3.getRenderTarget();
    R3.setRenderTarget(rt); q.render(R3); R3.setRenderTarget(prev);
    return rt;
  }
  // Read render target rt (RGBA8) into a pixel buffer; done(Uint8Array) once the GPU has written it (pollReads).
  // The read is queued after everything drawn so far, so rt can be drawn into again at once.
  // Reads are batched: every read until flushReads() goes into one pixel buffer, one after the other, under one
  // fence, and pollReads() copies the whole batch back at once. Each copy out of a pixel buffer is a round trip to
  // the browser's GPU process whatever its size, so a step with two lidars and a colour and depth image makes one
  // instead of four. done() gets a view into memory that the next batch is copied into as well (allocating and
  // clearing megabytes for every image costs as much again): mind byteOffset, and copy what is to be kept.
  _readAsync(rt, done) {
    const R3 = this.renderer, gl = R3.getContext(), w = rt.width, h = rt.height, bytes = w * h * 4;
    if (!this._pbo) { this._pbo = new Map(); this._reads = []; }
    this._readRoom(bytes);
    let b = this._batch;
    const prev = R3.getRenderTarget();
    R3.setRenderTarget(rt);
    if (!b) {
      const cap = Math.max(READ_BATCH, this._readNeed), buf = this._pbo.get(cap)?.pop() || gl.createBuffer();
      b = this._batch = { buf, cap, used: 0, items: [], sync: null }; this._readNeed = 0;
      gl.bindBuffer(gl.PIXEL_PACK_BUFFER, buf);
      gl.bufferData(gl.PIXEL_PACK_BUFFER, cap, gl.STREAM_READ);
    } else gl.bindBuffer(gl.PIXEL_PACK_BUFFER, b.buf);
    gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, b.used);
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
    R3.setRenderTarget(prev);
    b.items.push({ at: b.used, bytes, done }); b.used += bytes;
  }
  // Make sure the reads that follow, `bytes` in all, go into one batch: close the open one if they don't fit.
  _readRoom(bytes) {
    if (this._batch && this._batch.used + bytes > this._batch.cap) this.flushReads();
    if (!this._batch) this._readNeed = Math.max(this._readNeed || 0, bytes);   // (the new batch will hold them)
  }
  // Close the batch of reads made so far and send it to the GPU. Call it when a frame's sensors are done (and before
  // the view is drawn, so the fence does not wait for that): pollReads() hands the batch over once the GPU is through.
  flushReads() {
    const b = this._batch; if (!b) return;
    const gl = this.renderer.getContext();
    this._batch = null;
    b.sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
    gl.flush();
    this._reads.push(b);
  }
  // Hand over the reads the GPU has finished, in the order they were made. wait: all of them, waiting if need be.
  // A browser only signals fences between tasks, so a read made in this task is ready in a later one.
  pollReads(wait = false) {
    if (wait) this.flushReads();
    const reads = this._reads; if (!reads?.length) return;
    const gl = this.renderer.getContext();
    while (reads.length) {
      const b = reads[0];
      if (!wait && gl.clientWaitSync(b.sync, 0, 0) === gl.TIMEOUT_EXPIRED) break;
      reads.shift();
      gl.deleteSync(b.sync);
      if (!this._readOut || this._readOut.length < b.used) this._readOut = new Uint8Array(Math.max(b.used, READ_BATCH));
      const out = this._readOut;
      gl.bindBuffer(gl.PIXEL_PACK_BUFFER, b.buf);
      gl.getBufferSubData(gl.PIXEL_PACK_BUFFER, 0, out, 0, b.used);
      gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
      const pool = this._pbo.get(b.cap) || []; if (pool.length < 4) pool.push(b.buf); else gl.deleteBuffer(b.buf); this._pbo.set(b.cap, pool);
      for (const it of b.items) try { it.done(out.subarray(it.at, it.at + it.bytes)); } catch (e) { console.warn('Sensor read-back failed:', e); }
    }
  }

  // Render camera s of robot r into the sensor targets, on the GPU: the tone-mapped colour image in T.ldr and, for
  // RGB-D, the depth image in T.depth. The targets remember whose image they hold and in which frame, so the
  // preview can reuse an image just rendered for ROS.
  _renderCamera(r, s, { depth = true } = {}) {
    const R3 = this.renderer, w = s.width, h = s.height, pose = sensorWorld(r, s);
    const cam = this._sensorCam ??= new THREE.PerspectiveCamera(); cam.layers.enable(DETAIL);
    cam.fov = cameraIntrinsics(s).vfov; cam.aspect = w / h; cam.near = s.near || 0.05; cam.far = Math.max(s.far || 60, s.depthMax || 0);
    cam.position.set(...pose.o); cam.up.set(pose.R[2], pose.R[5], pose.R[8]);
    cam.lookAt(pose.o[0] + pose.R[0], pose.o[1] + pose.R[3], pose.o[2] + pose.R[6]);
    cam.updateProjectionMatrix(); cam.updateMatrixWorld();
    let T = this._sensorRT;
    if (!T || T.w !== w || T.h !== h) {
      if (T) for (const k of ['hdr', 'ldr', 'depth']) T[k].dispose();
      T = this._sensorRT = { w, h, hdr: new THREE.WebGLRenderTarget(w, h, { type: THREE.HalfFloatType }), ldr: new THREE.WebGLRenderTarget(w, h),
        depth: new THREE.WebGLRenderTarget(w, h, { type: THREE.FloatType, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter }) };
    }
    this._sensorOut ??= new OutputPass();
    const st = this._sensorBegin(r, pose.o, cam.far);
    R3.setRenderTarget(T.hdr); R3.clear(); R3.render(this.scene, cam);
    this._sensorOut.render(R3, T.ldr, T.hdr);
    if (s.type === 'rgbd' && depth) {
      const sc = this.scene, bg = sc.background, fog = sc.fog, cc = R3.getClearColor(new THREE.Color()), ca = R3.getClearAlpha();
      sc.background = null; sc.fog = null; sc.overrideMaterial = this._depthMat ??= depthMaterial(); R3.setClearColor(0x000000, 0);
      cam.layers.disable(DETAIL);
      this._rangeSwap(true);
      R3.setRenderTarget(T.depth); R3.clear(); R3.render(sc, cam);
      this._rangeSwap(false);
      sc.background = bg; sc.fog = fog; sc.overrideMaterial = null; R3.setClearColor(cc, ca);
    }
    this._sensorEnd(st);
    T.owner = depth ? r.id + '/' + s.id + '/' + s.type : ''; T.frame = this._frameNo || 0;   // without depth: not for the preview to reuse
    return T;
  }

  // Live preview of camera s of robot r in two 2D canvases (colour, and depth for RGB-D), without reading pixels
  // back to the CPU: the images are drawn into a corner of the page's WebGL canvas (depth through the turbo colour
  // map in a shader), copied from there into the canvases with drawImage (a GPU copy in the browser), and the scene
  // is drawn over that corner afterwards by render(). Call it between update() and render(). Reuses the image
  // rendered for ROS in this frame when there is one.
  previewCamera(r, s, rgbCanvas, depthCanvas) {
    const R3 = this.renderer, T0 = this._sensorRT;
    const T = T0 && T0.frame === (this._frameNo || 0) && T0.owner === r.id + '/' + s.id + '/' + s.type && T0.w === s.width && T0.h === s.height ? T0 : this._renderCamera(r, s);
    const buf = R3.getDrawingBufferSize(new THREE.Vector2()), pr = R3.getPixelRatio();
    const two = !!depthCanvas && s.type === 'rgbd';
    // Size in the drawing buffer: the image's own size, smaller if the page's canvas can't hold it (twice for RGB-D).
    const k = Math.min(1, buf.x / (T.w * (two ? 2 : 1)), buf.y / T.h), pw = Math.max(1, Math.floor(T.w * k)), ph = Math.max(1, Math.floor(T.h * k));
    const vp = R3.getViewport(new THREE.Vector4()), sc = R3.getScissor(new THREE.Vector4()), st = R3.getScissorTest();
    this._copyQuad ??= new FullScreenQuad(new THREE.ShaderMaterial({ uniforms: { tMap: { value: null } }, depthTest: false, depthWrite: false,
      vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }',
      fragmentShader: 'uniform sampler2D tMap; varying vec2 vUv; void main() { gl_FragColor = vec4(texture2D(tMap, vUv).rgb, 1.0); }' }));
    this._turboQuad ??= new FullScreenQuad(new THREE.ShaderMaterial({ uniforms: { tDepth: { value: null }, dMin: { value: 0 }, dMax: { value: 1 } }, depthTest: false, depthWrite: false,
      vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }',
      // Turbo colour map (Google's polynomial fit), reversed so near is red and far is blue; black: no reading.
      fragmentShader: `uniform sampler2D tDepth; uniform float dMin, dMax; varying vec2 vUv;
        vec3 turbo(float x) {
          const vec4 kR4 = vec4(0.13572138, 4.61539260, -42.66032258, 132.13108234); const vec2 kR2 = vec2(-152.94239396, 59.28637943);
          const vec4 kG4 = vec4(0.09140261, 2.19418839, 4.84296658, -14.18503333); const vec2 kG2 = vec2(4.27729857, 2.82956604);
          const vec4 kB4 = vec4(0.10667330, 12.64194608, -60.58204836, 110.36276771); const vec2 kB2 = vec2(-89.90310912, 27.34824973);
          vec4 v4 = vec4(1.0, x, x * x, x * x * x); vec2 v2 = v4.zw * v4.z;
          return vec3(dot(v4, kR4) + dot(v2, kR2), dot(v4, kG4) + dot(v2, kG2), dot(v4, kB4) + dot(v2, kB2));
        }
        void main() {
          float d = texture2D(tDepth, vUv).r;
          gl_FragColor = d < dMin || d > dMax || d <= 0.0 ? vec4(0.0, 0.0, 0.0, 1.0) : vec4(clamp(turbo(1.0 - (d - dMin) / (dMax - dMin)), 0.0, 1.0), 1.0);
        }` }));
    const blit = (quad, x, canvas) => {
      R3.setRenderTarget(null); R3.setScissorTest(false);
      R3.setViewport(x / pr, 0, pw / pr, ph / pr);
      quad.render(R3);
      if (canvas.width !== pw || canvas.height !== ph) { canvas.width = pw; canvas.height = ph; }
      canvas.getContext('2d').drawImage(R3.domElement, x, buf.y - ph, pw, ph, 0, 0, pw, ph);   // canvas rows run top down
    };
    this._copyQuad.material.uniforms.tMap.value = T.ldr.texture;
    blit(this._copyQuad, 0, rgbCanvas);
    if (two) {
      Object.assign(this._turboQuad.material.uniforms, { tDepth: { value: T.depth.texture }, dMin: { value: s.depthMin }, dMax: { value: s.depthMax } });
      blit(this._turboQuad, pw, depthCanvas);
    }
    R3.setViewport(vp); R3.setScissor(sc); R3.setScissorTest(st);
  }

  // Set the scene up for a sensor of robot r, and put it back afterwards: overlays and the robot's own body are hidden,
  // indoor walls cut down for the orbit view are restored (a sensor sees them whole), and the sun's shadow map from the
  // last frame is reused. The scene's world matrices are brought up to date here instead of in every render (a lidar
  // renders the scene several times, and the walk through every person's skeleton adds up), and only once for all
  // the sensors measuring at the same pose: _poseRev counts the changes to the scene (update, sync, the view's
  // render), _matRev is the one the matrices were last brought up to date for. Walls cut down for the view were
  // already full height then: a sensor always restores them before this.
  // People and robots are shown as the sensor sees them, whatever the view shows: every person about (the view hides
  // those above the floor it shows, and the one it looks through), every robot but this one. People further than
  // `reach` (metres, along the floor) from the sensor at o, beyond its far plane, are left out: rendering walks
  // through each person's parts in every lidar sector to find that out.
  _sensorBegin(r, o = null, reach = Infinity) {
    const R3 = this.renderer;
    const st = { vis: [], ov: this.overlay.visible, au: R3.shadowMap.autoUpdate, prev: R3.getRenderTarget(), cut: this._cutState,
      mau: this.scene.matrixWorldAutoUpdate };
    const show = (x, v) => { if (x.visible !== v) { st.vis.push([x, x.visible]); x.visible = v; } };
    for (const [h, av] of this.avatars) { const p = av.holder.position; show(av.holder, !!h.active && (!o || Math.hypot(p.x - o[0], p.z - o[2]) <= reach + 1)); }
    for (const [rb, obj] of this.robotMeshes) show(obj.mesh, rb !== r);
    this.overlay.visible = false; R3.shadowMap.autoUpdate = false;
    if (st.cut) { for (const m of this.cut) m.scale.y = 1; for (const m of this.cutHide) m.visible = true; }
    // a sensor sees every floor, whatever floor the view shows
    st.lv = [...this.levelGroups.values()].map(g => [g, g.visible]); for (const [g] of st.lv) g.visible = true;
    st.cars = [...this.liftCars.values()].map(c => [c, c.visible]); for (const [c] of st.cars) c.visible = true;
    if (this._matRev !== this._poseRev || this._poseRev == null) { this.scene.updateMatrixWorld(); this._matRev = this._poseRev; }
    this.scene.matrixWorldAutoUpdate = false;
    return st;
  }
  _sensorEnd(st) {
    const R3 = this.renderer;
    R3.setRenderTarget(st.prev);
    if (st.cut) { for (const m of this.cut) m.scale.y = (m.userData.cutH ?? 1.15) / (m.userData.fullH ?? this.env?.ceiling ?? 3); for (const m of this.cutHide) m.visible = false; }
    for (const [g, v] of st.lv || []) g.visible = v;
    for (const [c, v] of st.cars || []) c.visible = v;
    for (const [x, v] of st.vis) x.visible = v;
    this.overlay.visible = st.ov; R3.shadowMap.autoUpdate = st.au; this.scene.matrixWorldAutoUpdate = st.mau;
  }

  // A lidar sweep measured against the rendered 3D scene, the way Gazebo's GPU lidar works, with the same result as
  // sensors.js scan2d / scan3d. The lidar's field of view is split into horizontal sectors of at most 90°; each is
  // rendered from the sensor with rangeMaterial (distance from the sensor per pixel) through a camera whose frustum
  // just covers the sector and the lidar's elevation range, at about 1.5 pixels per ray. Each ray then reads the
  // distance where it passes through the image (see sampleDepth: exact on flat surfaces, nothing blended across edges).
  // So lidars see the actual shapes: people's legs and arms in their current pose, furniture, trees, the floor, the
  // ceiling and imported world meshes.
  // The rays are resolved on the GPU too (_resolveRays), so what is read back is one range per ray. gpuRays = false
  // reads the atlas back and resolves them on the page instead (_rayRanges): the reference the shader is checked
  // against, and what a lidar with more rays across than a texture is wide uses.
  // done: read back without waiting for the GPU, and hand the result to done() from pollReads(); lidarScan then
  // returns true. Without it the result is returned at once (scripts and tests).
  lidarScan(sim, r, s, done = null) {
    const R3 = this.renderer, pose = sensorWorld(r, s), g = lidarGrid(s), plan = this._lidarPlan(s, g);
    const mat = this._rangeMat ??= rangeMaterial();
    const cam = this._lidarCam ??= new THREE.PerspectiveCamera();
    const near = Math.min(0.05, Math.max(0.01, s.rangeMin * 0.5)), far = s.rangeMax * 1.05;
    const dir = v => { const w = toWorld(pose, v); return [w[0] - pose.o[0], w[1] - pose.o[1], w[2] - pose.o[2]]; };
    const up = dir([0, 0, 1]);
    const sc = this.scene, bg = sc.background, fog = sc.fog, cc = R3.getClearColor(new THREE.Color()), ca = R3.getClearAlpha();
    const st = this._sensorBegin(r, pose.o, far);
    sc.background = null; sc.fog = null; sc.overrideMaterial = mat; R3.setClearColor(0x000000, 0);
    this._rangeSwap(true);
    const rt = plan.rt;
    let res = null;
    try {
      rt.scissorTest = false; rt.viewport.set(0, 0, plan.W, plan.h); R3.setRenderTarget(rt); R3.clear();
      for (const q of plan.sectors) {   // each sector into its own columns of the atlas
        const f = dir([Math.cos(q.center), Math.sin(q.center), 0]);
        cam.position.set(...pose.o); cam.up.set(...up);
        cam.lookAt(pose.o[0] + f[0], pose.o[1] + f[1], pose.o[2] + f[2]); cam.updateMatrixWorld();
        cam.projectionMatrix.makePerspective(q.left * near, q.right * near, q.top * near, q.bottom * near, near, far);
        cam.projectionMatrixInverse.copy(cam.projectionMatrix).invert();
        rt.viewport.set(q.x0, 0, q.w, q.h); rt.scissor.copy(rt.viewport); rt.scissorTest = true;
        R3.setRenderTarget(rt); R3.render(sc, cam);
      }
      const cap = R3.capabilities.maxTextureSize;
      if (this.gpuRays !== false && g.n <= cap && g.m <= cap) {
        const out = this._resolveRays(g, plan);   // one read for the whole sweep, 4 bytes a ray
        if (done) this._readAsync(out, b => done(this._lidarResult(s, pose, g, new Float32Array(b.buffer, b.byteOffset, b.length >> 2))));
        else { const y = plan.rays; R3.readRenderTargetPixels(out, 0, 0, g.n, g.m, y.bytes); res = this._lidarResult(s, pose, g, y.buf); }
      } else {
        const packed = this._pack('float', rt.texture, plan.W, plan.h);   // the whole atlas, 4 bytes a pixel
        if (done) this._readAsync(packed, b => done(this._lidarResult(s, pose, g, this._rayRanges(g, plan, new Float32Array(b.buffer, b.byteOffset, b.length >> 2)))));
        else { R3.readRenderTargetPixels(packed, 0, 0, plan.W, plan.h, plan.bytes); res = this._lidarResult(s, pose, g, this._rayRanges(g, plan, plan.buf)); }
      }
    } finally {
      rt.scissorTest = false;
      sc.background = bg; sc.fog = fog; sc.overrideMaterial = null; R3.setClearColor(cc, ca);
      this._rangeSwap(false);
      this._sensorEnd(st);
    }
    return done ? true : res;
  }
  // Where the rays of a sweep cross the sector images. Rays: azimuth a and elevation e in the sensor frame. In a sector
  // camera looking at azimuth c, the ray crosses the image plane at x = -tan(a - c) (azimuth grows to the left, image
  // x to the right), y = tan(e) / cos(a - c). The depth there comes from sampleDepth (exact on flat surfaces, no points
  // floating between a person and the wall behind). Range = depth · |(x, y, 1)|.
  // What depends on the azimuth only is worked out once per column, here: its sector (q), x, 1 / cos(a - c) (ic) and
  // the image column (fx, in pixels). A 3D lidar has thousands of rays per row.
  _rayColumns(g, plan) {
    const { n, inc, a0 } = g, q = new Int32Array(n), x = new Float64Array(n), ic = new Float64Array(n), fx = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      const a = a0 + i * inc, qi = Math.min(plan.sectors.length - 1, Math.max(0, Math.floor((a - plan.a0) / plan.width)));
      const sq = plan.sectors[qi], l = a - sq.center;
      q[i] = qi; x[i] = -Math.tan(l); ic[i] = 1 / Math.cos(l); fx[i] = (x[i] - sq.left) / (sq.right - sq.left) * sq.w - 0.5;
    }
    return { q, x, ic, fx };
  }
  // Resolve the rays of the sweep just drawn into plan.rt on the GPU (PACK_FRAG.rays), and return the target that
  // holds them: g.n x g.m pixels, a ray's range as a float in each, rows of elevations from the lowest. The table of
  // ray positions (tRay) is uploaded again only when the grid moved (each sweep of a 'nonrepetitive' lidar).
  _resolveRays(g, plan) {
    const R3 = this.renderer, { n, m } = g;
    let y = plan.rays;
    if (!y) {
      const W = Math.max(n, m), opt = { minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, depthBuffer: false, generateMipmaps: false };
      y = plan.rays = { data: new Float32Array(W * 2 * 4), W, a0: NaN, e0: NaN, rt: new THREE.WebGLRenderTarget(n, m, opt), bytes: new Uint8Array(n * m * 4) };
      y.tex = new THREE.DataTexture(y.data, W, 2, THREE.RGBAFormat, THREE.FloatType);
      y.buf = new Float32Array(y.bytes.buffer);
    }
    if (y.a0 !== g.a0 || y.e0 !== g.e0) {
      const c = this._rayColumns(g, plan), d = y.data, r1 = y.W * 4;
      for (let i = 0; i < n; i++) { d[i * 4] = c.fx[i]; d[i * 4 + 1] = c.x[i]; d[i * 4 + 2] = c.ic[i]; d[i * 4 + 3] = plan.sectors[c.q[i]].x0; }
      for (let j = 0; j < m; j++) d[r1 + j * 4] = Math.tan(g.e0 + j * g.einc);
      y.a0 = g.a0; y.e0 = g.e0; y.tex.needsUpdate = true;
    }
    const quad = this._rayQuad ??= new FullScreenQuad(new THREE.ShaderMaterial({ vertexShader: PACK_VERT, fragmentShader: PACK_FRAG.rays,
      uniforms: { tSrc: { value: null }, tRay: { value: null }, size: { value: new THREE.Vector2() }, bottom: { value: 0 }, top: { value: 0 } }, depthTest: false, depthWrite: false }));
    const U = quad.material.uniforms, q0 = plan.sectors[0];
    U.tSrc.value = plan.rt.texture; U.tRay.value = y.tex; U.size.value.set(q0.w, q0.h); U.bottom.value = q0.bottom; U.top.value = q0.top;
    const prev = R3.getRenderTarget();
    R3.setRenderTarget(y.rt); quad.render(R3); R3.setRenderTarget(prev);
    return y.rt;
  }
  // The same on the page: the range of every ray (0: nothing there) from the sweep's depth atlas buf, one float a pixel.
  _rayRanges(g, plan, buf) {
    const { n, m, e0, einc } = g, c = this._rayColumns(g, plan), out = new Float64Array(n * m);
    for (let j = 0, k = 0; j < m; j++) {
      const te = Math.tan(e0 + j * einc);
      for (let i = 0; i < n; i++, k++) {
        const q = plan.sectors[c.q[i]], x = c.x[i], y = te * c.ic[i];
        const fy = (y - q.bottom) / (q.top - q.bottom) * q.h - 0.5;
        out[k] = sampleDepth(buf, plan.W, q.x0, q.w, q.h, c.fx[i], fy) * Math.sqrt(1 + x * x + y * y);
      }
    }
    return out;
  }
  // A sweep's result from the ranges d of its rays (row after row of elevations), measured from pose with the grid g:
  // those within the lidar's range, with its noise, as a scan (2D) or as points in the sensor frame (3D).
  _lidarResult(s, pose, g, d) {
    const { n, m, inc, a0, e0, einc } = g, two = s.type === 'lidar2d', noise = s.noise || 0, lo = s.rangeMin, hi = s.rangeMax;
    const jit = () => noise * (Math.random() + Math.random() + Math.random() - 1.5);
    if (two) {
      const ranges = new Array(n);
      for (let i = 0; i < n; i++) { const v = d[i]; ranges[i] = v > lo && v <= hi ? Math.max(lo, noise ? v + jit() : v) : Infinity; }
      return { kind: 'scan', pose, ranges, angleMin: a0, angleInc: inc, rangeMin: lo, rangeMax: hi };
    }
    const pts = new Float32Array(n * m * 3), ca = new Float64Array(n), sa = new Float64Array(n);
    for (let i = 0; i < n; i++) { const a = a0 + i * inc; ca[i] = Math.cos(a); sa[i] = Math.sin(a); }
    let k = 0;
    for (let j = 0, r = 0; j < m; j++) {
      const e = e0 + j * einc, ce = Math.cos(e), se = Math.sin(e);
      for (let i = 0; i < n; i++, r++) {
        let v = d[r];
        if (!(v > lo && v <= hi)) continue;
        if (noise) v += jit();
        pts[k++] = ce * ca[i] * v; pts[k++] = ce * sa[i] * v; pts[k++] = se * v;
      }
    }
    return { kind: 'points', pose, points: pts.subarray(0, k) };
  }
  // The sectors of a lidar (cached per configuration): k sectors of hfov / k each, widened by one ray on either side
  // (for the 'nonrepetitive' shift), vertical extent covering the elevation range at the sector's edges (2D lidars get
  // a thin band around the horizon), elevations clamped to ±80°. The sectors are drawn side by side into one float
  // render target (the atlas).
  _lidarPlan(s, g) {
    const key = [s.type, s.hfov, s.samples, s.channels, s.vfov?.join(','), s.pattern].join('|');
    this._lidarPlans ??= new Map();
    let p = this._lidarPlans.get(key);
    if (p) return p;
    const D = Math.PI / 180, k = Math.max(1, Math.ceil(s.hfov / 90 - 1e-9)), span = g.full ? 2 * Math.PI : s.hfov * D;
    const width = span / k, half = Math.min(85 * D, width / 2 + g.inc), tH = Math.tan(half), cH = Math.cos(half);
    const is3d = s.type === 'lidar3d', lim = 80 * D;
    const vmin = Math.max(-lim, is3d ? s.vfov[0] * D : -0.25 * D), vmax = Math.min(lim, is3d ? s.vfov[1] * D + g.einc : 0.25 * D);
    const top = vmax >= 0 ? Math.tan(vmax) / cH : Math.tan(vmax), bottom = vmin <= 0 ? Math.tan(vmin) / cH : Math.tan(vmin);
    const vres = is3d && g.m > 1 ? g.einc : 0.5 * D;
    const maxW = Math.floor(Math.min(8192, this.renderer.capabilities.maxTextureSize) / k) - 4;   // atlas width limit
    let w = Math.min(maxW, Math.max(16, Math.ceil(1.5 * 2 * tH / g.inc))), h = Math.min(2048, Math.max(2, Math.ceil(1.5 * (top - bottom) / vres)));
    // Two more pixels on every side, so rays at the corners of a sector still have pixel centres around them to
    // interpolate between (without them the steepest rays fell back to the nearest pixel: centimetres off on a floor).
    const mx = 2 * (2 * tH) / w, my = 2 * (top - bottom) / h;
    w += 4; h += 4;
    p = { a0: g.full ? -Math.PI : -s.hfov * D / 2, width, sectors: [], W: k * w, h };
    for (let q = 0; q < k; q++) p.sectors.push({ center: p.a0 + (q + 0.5) * width, left: -tH - mx, right: tH + mx, top: top + my, bottom: bottom - my, w, h, x0: q * w });
    p.rt = new THREE.WebGLRenderTarget(p.W, h, { type: THREE.FloatType, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter });
    p.bytes = new Uint8Array(p.W * h * 4); p.buf = new Float32Array(p.bytes.buffer);   // packed: one float a pixel
    if (this._lidarPlans.size >= 16) {   // sensors edited many times: drop the oldest plan
      const [old, op] = this._lidarPlans.entries().next().value; op.rt.dispose(); op.rays?.rt.dispose(); op.rays?.tex.dispose(); this._lidarPlans.delete(old);
    }
    this._lidarPlans.set(key, p);
    return p;
  }

  // Switch camera mode. Only orbit is user-controlled; the others are placed every frame by _camera. The orbit
  // position is remembered and restored when coming back to it.
  setCamera(mode) {
    this.camMode = mode;
    this.controls.enabled = mode === 'orbit';
    this.camera.fov = mode === 'pov' || mode === 'human' ? 72 : 50; this.camera.updateProjectionMatrix();
    this.camera.up.set(0, 1, 0);   // a robot camera may have been tilted or rolled
    if (mode === 'orbit' && this._savedOrbit) { this.camera.position.copy(this._savedOrbit.p); this.controls.target.copy(this._savedOrbit.t); }
    this._snap = true;
  }

  // top: looks straight down at the whole world; follow: 4.2 m behind and 2.8 m above the selected robot, looking ahead;
  // pov / human: at the robot's sensor height or the person's eye height, looking where they face.
  _camera(dt) {
    const c = this.camera, m = this.camMode, sel = this.selected;
    if (m === 'orbit') { this.controls.update(); this._savedOrbit = { p: c.position.clone(), t: this.controls.target.clone() }; return; }
    const k = this._snap ? 1 : Math.min(1, dt * 4); this._snap = false;
    if (m === 'top') {
      const [x0, z0, x1, z1] = this.env.bounds, cx = (x0 + x1) / 2, cz = (z0 + z1) / 2;
      const span = Math.max((x1 - x0) / c.aspect, z1 - z0) + 2, H = span / 2 / Math.tan(c.fov * Math.PI / 360);
      const vy = this.viewY();   // (the floor shown, on a world with several)
      c.position.lerp(new THREE.Vector3(cx, vy + H, cz + 0.001), k); c.lookAt(cx, vy, cz); return;
    }
    const target = sel && (sel.kind === 'robot' ? true : sel.active) ? sel : null;
    if (!target) return;
    // ty: the height of the floor (or stair, or elevator car) the robot or person is on
    const yaw = target.yaw, fx = Math.sin(yaw), fz = Math.cos(yaw), ty = target.y || 0;
    if (m === 'follow') {
      // 4.2 m behind and 2.5 m up (under the ceiling of a lower floor). Indoors, closer and lower when a wall is
      // nearer behind: the camera stays inside the walkable area of the robot's floor instead of in the wall.
      // Then pulled in front of door lintels, glass walls and tall furniture in the way, and, as it trails behind
      // (catching up over a quarter of a second), kept from cutting through them or a wall's corner: a camera passing
      // through a surface flashes it across the whole view.
      // In an elevator car (which nothing reaches but the car), from the top corner of the car farthest from them,
      // under its ceiling and its doors' lintel, riding with it: behind them it would be left on the landing as the
      // doors close and the car leaves, and sink through the floor with it.
      let back = 4.2, area = null;
      if (!this.env.outdoor) area = (this.env.floors?.length ? floorOf(this.env, target.lv ?? 0) : null)?.area || this.env.walk;
      const car = this.env.lifts?.find(l => inRects([l.cab], target.x, target.z));
      const want = _vb, look = _va;
      if (car) {
        const [x0, z0, x1, z1] = car.cab, i = 0.3;
        want.set(target.x - x0 > x1 - target.x ? x0 + i : x1 - i, ty + 2.1, target.z - z0 > z1 - target.z ? z0 + i : z1 - i);
        look.set(target.x, ty + 0.7, target.z);
      } else {
        if (area) for (let d = 0.3; d <= 4.2; d += 0.15) if (!inRects(area, target.x - fx * d, target.z - fz * d)) { back = Math.max(0.8, d - 0.35); break; }
        want.set(target.x - fx * back, ty + 1.2 + back * 0.31, target.z - fz * back);
        this._followClear(target, ty, want, area);
        look.set(target.x + fx * 2, ty + 0.6, target.z + fz * 2);
      }
      c.position.lerp(want, k); this._followClear(target, ty, c.position, area);
      if (car) c.position.y = Math.min(c.position.y, ty + 2.2);
      // (the point looked at moves as smoothly as the camera, so going into or out of a car does not jerk the view)
      this._followLook = k >= 1 || !this._followLook ? look.clone() : this._followLook.lerp(look, k);
      c.lookAt(this._followLook);
    } else if (target.kind === 'robot' && this.povCameraOf(target)) {
      // Through the robot's camera: its mount position and orientation, and its vertical field of view.
      const s = this.povCameraOf(target), p = sensorWorld(target, s), vf = cameraIntrinsics(s).vfov;
      c.position.set(...p.o); c.up.set(p.R[2], p.R[5], p.R[8]);
      c.lookAt(p.o[0] + p.R[0], p.o[1] + p.R[3], p.o[2] + p.R[6]);
      if (Math.abs(c.fov - vf) > 1e-3) { c.fov = vf; c.updateProjectionMatrix(); }
    } else {
      c.up.set(0, 1, 0);
      const eye = target.kind === 'robot' ? ({ delivery: 0.62, service: 1.25, base: 0.42, humanoid: 1.55 }[target.type] ?? Math.max(0.3, (modelMeta(target.type.slice(5))?.height || 0.5) * 0.9)) : 1.62 * (target.height || 1);
      c.position.set(target.x + fx * (target.r || 0.2), ty + eye, target.z + fz * (target.r || 0.2));
      c.lookAt(target.x + fx * 6, ty + eye * 0.85, target.z + fz * 6);
    }
  }

  // Moves a follow camera position P (in place) towards the point 1.2 m above the followed robot or person, to
  // where the straight line between them leaves the walkable area of their floor (less 0.35 m, as in _camera), or
  // enters an obstacle's box (_camColliders), whichever comes first; and below their floor's ceiling.
  _followClear(target, ty, P, area) {
    const O = _vc.set(target.x, ty + 1.2, target.z), dir = _vd.subVectors(P, O), len = dir.length();
    if (len < 1e-3) return P;
    let t = len;
    if (area) {
      const h = Math.hypot(dir.x, dir.z);
      for (let s = 0.1; s <= h; s += 0.1) if (!inRects(area, O.x + dir.x * s / h, O.z + dir.z * s / h)) { t = Math.min(t, (s - 0.35) / h * len); break; }
    }
    dir.divideScalar(len);
    const ray = this._camRay ??= new THREE.Ray();
    ray.set(O, dir);
    for (const b of this.camBoxes.get(target.lv ?? 0) || []) {
      if (b.containsPoint(O) || !ray.intersectsBox(b)) continue;
      const hit = ray.intersectBox(b, _ve); if (hit) t = Math.min(t, hit.distanceTo(O));
    }
    P.copy(O).addScaledVector(dir, Math.max(0.3, t));
    const E = this.env, top = !(E.floors?.length > 1) || (target.lv ?? 0) >= E.floors[E.floors.length - 1].level;
    P.y = Math.min(P.y, ty + (top ? E.ceiling || 3 : E.storey - SLAB) - 0.2);
    return P;
  }

  render() { this.composer.render(); this._frameNo = (this._frameNo || 0) + 1; this._poseRev = (this._poseRev || 0) + 1; }

  // Wheel joint angles of a URDF robot, for /joint_states.
  jointState(r) {
    const obj = this.robotMeshes.get(r);
    if (!obj?.urdf) return null;
    return { names: obj.urdf.wheels.map(w => w.name), positions: obj.urdf.wheels.map(w => +w.angle.toFixed(4)) };
  }

  // ---------- picking ----------
  // The floor point (y = 0) under a screen position, or null when the ray misses the floor.
  // Doors swing and elevator doors slide towards the simulation's state; elevator cars follow theirs. Real time, so a
  // door opened while paused still moves.
  _animateDoors(sim) {
    const now = performance.now(), rdt = Math.min(0.1, (now - (this._doorT ?? now)) / 1000); this._doorT = now;
    for (const [id, m] of this.doorMeshes) {
      const u = m.userData, tgt = sim.doorOpen(id);
      u.k ??= tgt; if (u.k === tgt) { if (!u.set) { u.set = true; u.pose?.(u.k); } continue; }
      u.k += Math.sign(tgt - u.k) * Math.min(Math.abs(tgt - u.k), rdt * (u.slide ? 1.0 : 0.9)); u.pose?.(u.k);
    }
    const vY = this.viewLevel != null && this.env?.floors?.length > 1 ? this.viewLevel * this.env.storey + 1 : Infinity;
    for (const L of sim.lifts || []) { const c = this.liftCars.get(L.id); if (c) { c.position.y = L.y; c.visible = L.y <= vY; } }
  }
  // Height of the ceiling of the highest floor shown.
  _ceilingY() {
    const env = this.env; if (!env) return 3;
    if (!(env.floors?.length > 1)) return env.ceiling || 3;
    const topLv = env.floors[env.floors.length - 1].level, lv = this.viewLevel ?? topLv;
    return lv * env.storey + (lv >= topLv ? env.ceiling : env.storey - SLAB);
  }
  // The door (or elevator landing door) nearest a floor point, within 1 m, on the floors shown. Returns its id.
  pickDoor(x, z) {
    let best = null, bd = 1.0;
    for (const [id, m] of this.doorMeshes) {
      const o = m.userData.obstacle; if (this.viewLevel != null && (o.level || 0) !== this.viewLevel) continue;
      const d = Math.hypot(o.x - x, o.z - z); if (d < bd) { bd = d; best = o; }
    }
    return best;
  }
  ground(clientX, clientY) {
    const rect = this.renderer.domElement.getBoundingClientRect();
    const v = new THREE.Vector2((clientX - rect.left) / rect.width * 2 - 1, -((clientY - rect.top) / rect.height) * 2 + 1);
    const ray = new THREE.Raycaster(); ray.setFromCamera(v, this.camera);
    const p = new THREE.Vector3();
    // (the floor of the lowest shown level when showing one floor)
    return ray.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 1, 0), -this.viewY()), p) ? { x: p.x, z: p.z } : null;
  }
  // The robot or person nearest a floor point, within 0.9 m (robots are favoured by half their radius).
  pick(sim, x, z) {
    let best = null, bd = 0.9; const y = this.viewY(), here = a => this.viewLevel == null || Math.abs((a.y || 0) - y) < 1.6;
    for (const r of sim.robots) { if (!here(r)) continue; const d = Math.hypot(r.x - x, r.z - z) - r.r * 0.5; if (d < bd) { bd = d; best = r; } }
    for (const h of sim.humans) if (h.active && here(h)) { const d = Math.hypot(h.x - x, h.z - z); if (d < bd) { bd = d; best = h; } }
    return best;
  }
  // Screen position (CSS pixels) of a world point, for labels and speech bubbles; behind: it is behind the camera.
  screen(x, y, z) {
    const v = new THREE.Vector3(x, y, z).project(this.camera);
    return { x: (v.x + 1) / 2 * this.w, y: (1 - v.y) / 2 * this.h, behind: v.z > 1 };
  }
}
