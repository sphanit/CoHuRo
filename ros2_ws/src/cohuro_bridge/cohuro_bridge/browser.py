"""Opening the simulator page on the right GPU. Used by sim.launch.py and serve.py (no ROS needed).

The page renders with WebGL, on the GPU of the browser it is opened in. On a laptop with an NVIDIA GPU in PRIME
on-demand mode the desktop, and so its browser, runs on the integrated GPU. There the page opens in a Chrome of its
own whose WebGL runs on the NVIDIA GPU: ANGLE on EGL (--use-angle=gl-egl), with EGL pointed at NVIDIA's driver
through its glvnd vendor file. (ANGLE on GLX with the PRIME offload variables fails in a Chrome window on X11:
"Invalid visual ID".) That Chrome has its own profile, ~/.config/cohuro/chrome-nvidia: a Chrome already running would
otherwise take the page into its own window, on the integrated GPU.

Modes: auto (that Chrome when the desktop runs on another GPU than the NVIDIA one, else the desktop's browser),
nvidia (that Chrome whenever there is an NVIDIA GPU), default (the desktop's browser), none (no browser).
"""
import glob
import os
import shutil
import subprocess
import webbrowser

MODES = ('auto', 'nvidia', 'default', 'none')
CHROMES = ('google-chrome', 'google-chrome-stable', 'chromium', 'chromium-browser')
EGL_VENDOR_DIRS = ('/usr/share/glvnd/egl_vendor.d', '/etc/glvnd/egl_vendor.d', '/usr/local/share/glvnd/egl_vendor.d')
PROFILE = os.path.join(os.path.expanduser('~'), '.config', 'cohuro', 'chrome-nvidia')
FLAGS = ['--use-gl=angle', '--use-angle=gl-egl', '--ignore-gpu-blocklist']


def nvidia_egl():
    """NVIDIA's glvnd EGL vendor file, or None."""
    return next((f for d in EGL_VENDOR_DIRS for f in sorted(glob.glob(os.path.join(d, '*nvidia*.json')))), None)


def has_nvidia():
    """An NVIDIA GPU with its driver loaded (nvidia-smi lists one)."""
    if not shutil.which('nvidia-smi'):
        return False
    try:
        return subprocess.run(['nvidia-smi', '-L'], capture_output=True, timeout=5).returncode == 0
    except (OSError, subprocess.TimeoutExpired):
        return False


def desktop_off_nvidia():
    """True when an NVIDIA GPU is there but the desktop renders on another one (PRIME on-demand or Intel / AMD
    mode): prime-select says so where it exists; elsewhere, an Intel or AMD GPU sits beside the NVIDIA one."""
    if shutil.which('prime-select'):
        try:
            mode = subprocess.run(['prime-select', 'query'], capture_output=True, text=True, timeout=5).stdout.strip()
            return mode in ('on-demand', 'intel')
        except (OSError, subprocess.TimeoutExpired):
            pass
    vendors = set()
    for f in glob.glob('/sys/class/drm/card*/device/vendor'):
        try:
            with open(f) as fh:
                vendors.add(fh.read().strip().lower())
        except OSError:
            pass
    return '0x10de' in vendors and bool(vendors & {'0x8086', '0x1002'})


def find_chrome():
    return next((shutil.which(c) for c in CHROMES if shutil.which(c)), None)


def nvidia_env(egl):
    return {'__EGL_VENDOR_LIBRARY_FILENAMES': egl, '__NV_PRIME_RENDER_OFFLOAD': '1', '__GLX_VENDOR_LIBRARY_NAME': 'nvidia'}


def plan(url, mode='auto'):
    """How to open url: ('none', None, note), ('default', ['xdg-open', url] or None, note) or
    ('nvidia', (cmd, extra_env), note). note says why, for the log ('' when there is nothing to say)."""
    mode = (mode or 'auto').lower()
    if mode not in MODES:
        return 'default', None, f'unknown browser mode "{mode}" (auto, nvidia, default or none); using the default browser'
    if mode == 'none':
        return 'none', None, ''
    if mode == 'nvidia' or mode == 'auto' and desktop_off_nvidia():
        chrome, nvidia, egl = find_chrome(), has_nvidia(), nvidia_egl()
        if chrome and nvidia and egl:
            cmd = [chrome, f'--user-data-dir={PROFILE}', *FLAGS, '--no-first-run', '--no-default-browser-check', url]
            return 'nvidia', (cmd, nvidia_env(egl)), f'Opening the page in Chrome on the NVIDIA GPU (profile {PROFILE})'
        if mode == 'nvidia':
            why = 'no NVIDIA GPU (nvidia-smi)' if not nvidia else 'no NVIDIA EGL driver' if not egl else 'no Chrome or Chromium'
            return 'default', None, f'browser nvidia: {why} found; opening the page in the default browser instead'
    return 'default', None, ''


def open_page(url, mode='auto'):
    """Open url (for serve.py): returns (the Chrome process started, or None; the note)."""
    kind, how, note = plan(url, mode)
    if kind == 'nvidia':
        cmd, env = how
        p = subprocess.Popen(cmd, env={**os.environ, **env}, stdin=subprocess.DEVNULL,
                             stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        return p, note
    if kind == 'default':
        try:
            webbrowser.open(url)
        except Exception:
            pass
    return None, note
