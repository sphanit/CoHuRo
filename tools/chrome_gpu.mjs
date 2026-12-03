// Which GPU the tools' headless Chrome renders on, from the GPU variable (shared by bench_render, bench_sensors,
// check_animation and docs_screenshots):
//   auto (default)  the NVIDIA GPU when there is one (nvidia-smi lists it and its EGL driver is installed), else the
//                   tool's fallback: the browser's own GPU for the benchmarks, software WebGL for the others
//   nvidia          the NVIDIA GPU, also on a laptop whose desktop runs on the integrated GPU (PRIME on-demand)
//   default         the GPU Chrome picks by itself
//   swiftshader     software WebGL: needs no GPU, runs anywhere, slowly
// NVIDIA: ANGLE on EGL with EGL pointed at NVIDIA's glvnd driver, the same as the launch file and serve.py
// (cohuro_bridge/browser.py), which works headless and in a window alike.
import { existsSync, readdirSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';

const EGL_DIRS = ['/usr/share/glvnd/egl_vendor.d', '/etc/glvnd/egl_vendor.d', '/usr/local/share/glvnd/egl_vendor.d'];

// NVIDIA's glvnd EGL vendor file, or null.
export function nvidiaEgl() {
  for (const d of EGL_DIRS) {
    try { const f = readdirSync(d).filter(n => /nvidia.*\.json$/.test(n)).sort()[0]; if (f) return join(d, f); } catch {}
  }
  return null;
}
// An NVIDIA GPU with its driver loaded.
export function hasNvidia() {
  try { execFileSync('nvidia-smi', ['-L'], { stdio: 'ignore', timeout: 5000 }); return true; } catch { return false; }
}
// The Chrome or Chromium to start (CHROME overrides).
export function findChrome() {
  return process.env.CHROME || ['google-chrome', 'chromium', 'chromium-browser', '/usr/bin/google-chrome'].find(c => c.startsWith('/') ? existsSync(c) : true);
}

// { gpu: the choice made, flags: Chrome flags, env: Chrome's environment } for GPU=..., with `fallback` ('default' or
// 'swiftshader') as auto's answer when there is no NVIDIA GPU.
export function chromeGpu(fallback = 'default') {
  let gpu = (process.env.GPU || 'auto').toLowerCase();
  const egl = gpu === 'auto' || gpu === 'nvidia' ? nvidiaEgl() : null;
  if (gpu === 'auto') gpu = egl && hasNvidia() ? 'nvidia' : fallback;
  const env = { ...process.env };
  if (gpu === 'nvidia') {
    if (!egl) throw new Error('GPU=nvidia: no NVIDIA EGL driver found (glvnd egl_vendor.d)');
    Object.assign(env, { __EGL_VENDOR_LIBRARY_FILENAMES: egl, __NV_PRIME_RENDER_OFFLOAD: '1', __GLX_VENDOR_LIBRARY_NAME: 'nvidia' });
    return { gpu, env, flags: ['--use-gl=angle', '--use-angle=gl-egl', '--ignore-gpu-blocklist', '--enable-gpu'] };
  }
  if (gpu === 'swiftshader') return { gpu, env, flags: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] };
  if (gpu !== 'default') throw new Error(`GPU=${gpu}: use auto, nvidia, default or swiftshader`);
  return { gpu, env, flags: ['--use-angle=gl', '--ignore-gpu-blocklist', '--enable-gpu'] };
}
