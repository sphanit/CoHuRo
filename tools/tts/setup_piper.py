#!/usr/bin/env python3
"""Install Piper neural text to speech for the simulator's scripted dialogue, and download its voices.

    python3 tools/tts/setup_piper.py                 # standard set: 4 female, 4 male, 2 robot voices (~630 MB)
    python3 tools/tts/setup_piper.py --set small     # 1 female, 1 male, 1 robot voice (~190 MB)
    python3 tools/tts/setup_piper.py --add en_GB-alba-medium:female   # one more voice

Piper goes into its own virtual environment, so its packages (numpy 2, onnxruntime) never mix with the Python
that ROS 2 uses. Everything lives in ~/.local/share/socnav_sim/piper (or $SOCNAV_PIPER_HOME, or --home):

    venv/          Python with piper-tts
    voices/        <voice>.onnx + <voice>.onnx.json, from https://huggingface.co/rhasspy/piper-voices (v1.0.0)
    voices.json    which voices are female, male and robot; the simulator picks from these

The ROS bridge and serve.py use Piper automatically once this has run (restart them). Voices are under their own
licences, listed on each voice's page at huggingface.co/rhasspy/piper-voices (MODEL_CARD files).
"""
import argparse
import hashlib
import json
import os
import subprocess
import sys
import urllib.request

# BASE: the voice repository (a fixed release). SETS: the voices of each --set, by role; the simulator gives robots a
# robot voice and people a female or male one. PIPER_VERSION: the piper-tts release installed into the venv.
BASE = 'https://huggingface.co/rhasspy/piper-voices/resolve/v1.0.0/'
SETS = {
    'standard': {
        'female': ['en_US-lessac-medium', 'en_US-amy-medium', 'en_US-kristin-medium', 'en_GB-jenny_dioco-medium'],
        'male': ['en_US-ryan-medium', 'en_US-joe-medium', 'en_US-john-medium', 'en_GB-alan-medium'],
        'robot': ['en_US-hfc_female-medium', 'en_US-hfc_male-medium'],
    },
    'small': {'female': ['en_US-lessac-medium'], 'male': ['en_US-ryan-medium'], 'robot': ['en_US-hfc_male-medium']},
}
PIPER_VERSION = '1.8.0'


def home_dir(arg):
    """Install folder: --home, else $SOCNAV_PIPER_HOME, else ~/.local/share/socnav_sim/piper (where tts.py looks)."""
    return os.path.abspath(os.path.expanduser(arg or os.environ.get('SOCNAV_PIPER_HOME') or '~/.local/share/socnav_sim/piper'))


def venv_python(home):
    """The Python of Piper's virtual environment."""
    return os.path.join(home, 'venv', 'bin', 'python')


def install_piper(home):
    """Create the virtual environment and pip-install piper-tts into it, unless the right version is already there."""
    py = venv_python(home)
    if not os.path.isfile(py):
        print('Creating the virtual environment', os.path.join(home, 'venv'))
        subprocess.run([sys.executable, '-m', 'venv', os.path.join(home, 'venv')], check=True)
    ok = subprocess.run([py, '-c', f'import piper, importlib.metadata as m; assert m.version("piper-tts") == "{PIPER_VERSION}"'],
                        stderr=subprocess.DEVNULL).returncode == 0
    if not ok:
        print(f'Installing piper-tts {PIPER_VERSION} into it')
        subprocess.run([py, '-m', 'pip', 'install', '--quiet', '--upgrade', 'pip'], check=True)
        subprocess.run([py, '-m', 'pip', 'install', '--quiet', f'piper-tts=={PIPER_VERSION}'], check=True)
    return py


def fetch(url, path, size=None, md5=None):
    """Download url to path (skipped when a file of the right size is there), showing progress for large files and
    checking the MD5 when given. Writes to <path>.part first, so an interrupted download never looks complete.
    Returns True when it downloaded."""
    if os.path.isfile(path) and (size is None or os.path.getsize(path) == size):
        return False
    tmp = path + '.part'
    with urllib.request.urlopen(url, timeout=60) as r, open(tmp, 'wb') as f:
        total, done, h = int(r.headers.get('Content-Length') or size or 0), 0, hashlib.md5()
        while True:
            chunk = r.read(1 << 20)
            if not chunk:
                break
            f.write(chunk); h.update(chunk); done += len(chunk)
            if total > 1e6:
                print(f'\r  {os.path.basename(path)}: {done / 1e6:5.1f} / {total / 1e6:.1f} MB', end='', flush=True)
    if (total or 0) > 1e6:
        print()
    if md5 and h.hexdigest() != md5:
        os.remove(tmp)
        raise RuntimeError(f'{os.path.basename(path)}: checksum mismatch, download again')
    os.replace(tmp, path)
    return True


def main():
    ap = argparse.ArgumentParser(description=__doc__.split('\n')[0])
    ap.add_argument('--home', help='where to put Piper (default ~/.local/share/socnav_sim/piper)')
    ap.add_argument('--set', choices=sorted(SETS), default='standard', help='voice set to download')
    ap.add_argument('--add', action='append', default=[], metavar='VOICE:ROLE', help='extra voice, ROLE = female | male | robot')
    a = ap.parse_args()
    home = home_dir(a.home)
    vdir = os.path.join(home, 'voices')
    os.makedirs(vdir, exist_ok=True)
    install_piper(home)

    # The repository's catalogue lists every voice's files with their sizes and checksums. voices.json in the install
    # folder records which voices are female, male and robot; new voices are added to it, existing ones kept.
    catalogue = json.loads(urllib.request.urlopen(BASE + 'voices.json', timeout=60).read())
    mpath = os.path.join(home, 'voices.json')
    manifest = json.load(open(mpath)) if os.path.isfile(mpath) else {}
    want = {role: list(names) for role, names in SETS[a.set].items()}
    for spec in a.add:
        name, _, role = spec.partition(':')
        if role not in ('female', 'male', 'robot'):
            sys.exit(f'--add {spec}: give the role, e.g. --add {name}:female')
        want.setdefault(role, []).append(name)
    for role, names in want.items():
        for name in names:
            v = catalogue.get(name)
            if not v:
                sys.exit(f'Unknown voice {name}. The list is at {BASE}voices.json')
            for rel, meta in v['files'].items():
                if rel.endswith(('.onnx', '.onnx.json')):
                    fetch(BASE + rel, os.path.join(vdir, os.path.basename(rel)), meta.get('size_bytes'), meta.get('md5_digest'))
            have = manifest.setdefault(role, [])
            if name not in have:
                have.append(name)
    with open(mpath, 'w') as f:
        json.dump(manifest, f, indent=2)

    # say something with each role, to check it works
    worker = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..', 'ros2_ws', 'src', 'socnav_bridge', 'socnav_bridge', 'tts.py')
    r = subprocess.run([sys.executable, worker, '--engine', 'piper', '--check'], env={**os.environ, 'SOCNAV_PIPER_HOME': home})
    print(f'\nPiper is ready in {home}: ' + ', '.join(f'{len(v)} {k}' for k, v in manifest.items()) + ' voices.'
          if r.returncode == 0 else '\nPiper installed, but the test sentence failed (see above).')
    print('Restart serve.py or the ROS bridge to use it.')


if __name__ == '__main__':
    main()
