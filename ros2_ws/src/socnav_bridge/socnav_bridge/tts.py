"""Text to speech for scripted lines: turns a line into WAV audio with a speech engine installed on this machine.

Engines, tried in this order unless one is named:
  piper       neural voices. Set up with  python3 tools/tts/setup_piper.py  (its own virtual environment and voices
              in ~/.local/share/socnav_sim/piper, or $SOCNAV_PIPER_HOME), or a `piper` program plus one model file.
  espeak-ng, espeak, pico2wave, festival (text2wave): sudo apt install espeak-ng

Used by the ROS 2 bridge and by serve.py. No ROS imports, so serve.py can load it without ROS.

A voice is a dict; every field is optional:
  kind    'robot' | 'human'
  gender  'm' | 'f'            (people)
  age     'child' | 'adult' | 'elder'
  seed    int                  picks the voice, pitch and speed, so each agent keeps its own voice
  engine  an engine name       this agent uses that engine when it is available (e.g. a robot that sounds like espeak)
  model   piper voice name     e.g. 'en_US-amy-medium' (one of the downloaded voices)
  variant espeak voice variant ('m1'..'m7', 'f1'..'f5', 'klatt', 'whisper', ...)
  pitch   0-99                 50 = the voice's own pitch
  rate    words per minute
  lang    espeak language ('en-us', 'en-gb', 'de', ...)
"""
import atexit
import base64
import io
import json
import os
import queue
import random
import re
import shutil
import struct
import subprocess
import sys
import tempfile
import threading
import wave

# ENGINES: in order of preference for 'auto'. _EXE: the program each engine runs. _MALE / _FEMALE / _ROBOT: espeak
# voice variants by speaker. _NAME / _LANG: what voice and language names may look like (they end up on a command
# line). MAX_CHARS: longest line synthesized.
ENGINES = ('piper', 'espeak-ng', 'espeak', 'pico2wave', 'festival')
_EXE = {'piper': 'piper', 'espeak-ng': 'espeak-ng', 'espeak': 'espeak', 'pico2wave': 'pico2wave', 'festival': 'text2wave'}
_MALE = ['m1', 'm2', 'm3', 'm4', 'm5', 'm6', 'm7']
_FEMALE = ['f1', 'f2', 'f3', 'f4', 'f5']
_ROBOT = ['m3', 'f2', 'm7', 'f4', 'm1', 'f5']
_NAME = re.compile(r'^[A-Za-z0-9_-]{1,40}$')
_LANG = re.compile(r'^[a-z]{2,3}(-[a-z0-9]{2,8})?$')
MAX_CHARS = 2000


# ---------------------------------------------------------------- piper set-up (tools/tts/setup_piper.py)
def piper_home():
    """Folder where tools/tts/setup_piper.py put Piper's virtual environment and voices."""
    return os.path.abspath(os.path.expanduser(os.environ.get('SOCNAV_PIPER_HOME') or '~/.local/share/socnav_sim/piper'))


# piper_setup() result, keyed by the folder, voices.json's modification time and whether the venv exists, so a
# re-run of setup_piper.py is picked up without restarting.
_setup_cache = {}


def piper_setup():
    """{'python': venv python, 'voices': {'female': [model paths], 'male': [...], 'robot': [...]}} or None."""
    home = piper_home()
    py, man = os.path.join(home, 'venv', 'bin', 'python'), os.path.join(home, 'voices.json')
    try:
        key = (home, os.path.getmtime(man), os.path.isfile(py))
    except OSError:
        return None
    if key not in _setup_cache:
        voices = {}
        try:
            for role, names in json.load(open(man)).items():
                paths = [os.path.join(home, 'voices', n + '.onnx') for n in names]
                paths = [p for p in paths if os.path.isfile(p) and os.path.isfile(p + '.json')]
                if paths:
                    voices[role] = paths
        except (OSError, ValueError, AttributeError):
            voices = {}
        _setup_cache.clear()
        _setup_cache[key] = {'python': py, 'voices': voices} if os.path.isfile(py) and voices else None
    return _setup_cache[key]


def engine(name='auto', piper_model=''):
    """The engine to use: `name` if it is available, else the first one found ('auto'). None when there is none,
    or for 'none'. Piper counts when tools/tts/setup_piper.py has run, or with a `piper` program and a model file."""
    names = ENGINES if name in ('', 'auto', None) else (name,)
    for n in names:
        if n == 'piper':
            if piper_setup() or (shutil.which('piper') and piper_model and os.path.isfile(piper_model)):
                return n
        elif n in _EXE and shutil.which(_EXE[n]):
            return n
    return None


def describe(name='auto', piper_model=''):
    """The engine in words, for logs: 'piper (10 voices)', 'espeak', or None."""
    eng = engine(name, piper_model)
    st = piper_setup() if eng == 'piper' else None
    return f'piper ({sum(len(v) for v in st["voices"].values())} voices)' if st else eng


def _clamp(v, lo, hi, default):
    try:
        """v as an int within [lo, hi], or default when it is not a number."""
        return max(lo, min(hi, int(round(float(v)))))
    except (TypeError, ValueError):
        return default


# Voice choices are random but seeded with the agent's seed, so each agent keeps the same voice, run after run.
def espeak_params(voice):
    """(voice name, pitch, words per minute) for espeak / espeak-ng."""
    v = voice or {}
    rnd = random.Random(_clamp(v.get('seed'), 0, 2 ** 31, 0))
    age = v.get('age') or 'adult'
    if v.get('kind') == 'robot':
        variant, pitch, rate = rnd.choice(_ROBOT), rnd.randint(38, 58), rnd.randint(158, 172)
    else:
        f = v.get('gender') == 'f' if v.get('gender') in ('m', 'f') else rnd.random() < 0.5
        variant = rnd.choice(_FEMALE if f else _MALE)
        if age == 'child':
            pitch, rate = rnd.randint(82, 99), rnd.randint(170, 190)
        elif age == 'elder':
            pitch, rate = (rnd.randint(45, 60) if f else rnd.randint(18, 34)), rnd.randint(132, 152)
        else:
            pitch, rate = (rnd.randint(56, 76) if f else rnd.randint(28, 50)), rnd.randint(152, 178)
    if v.get('variant') and _NAME.match(str(v['variant'])):
        variant = str(v['variant'])
    pitch = _clamp(v.get('pitch', pitch), 0, 99, pitch)
    rate = _clamp(v.get('rate', rate), 80, 450, rate)
    lang = str(v.get('lang') or 'en-us').lower()
    if not _LANG.match(lang):
        lang = 'en-us'
    return f'{lang}+{variant}', pitch, rate


def piper_params(voice, voices):
    """(model path, length scale, pitch factor) for Piper. A robot speaks with a robot voice, a person with a voice of
    their gender; the seed picks one and varies the speed a little. Children get a higher, older people a slower
    voice: the pitch factor is applied by playing the audio faster (and the length scale slows the words to match)."""
    v = voice or {}
    rnd = random.Random(_clamp(v.get('seed'), 0, 2 ** 31, 0))
    every = [p for ps in voices.values() for p in ps]
    model = None
    if v.get('model') and _NAME.match(str(v['model'])):
        model = next((p for p in every if os.path.basename(p)[:-5] == str(v['model'])), None)
    if v.get('kind') == 'robot':
        role = 'robot'
    else:
        role = {'f': 'female', 'm': 'male'}.get(v.get('gender')) or ('female' if rnd.random() < 0.5 else 'male')
    pool = voices.get(role) or voices.get({'female': 'male', 'male': 'female'}.get(role, 'female')) or every
    pick = pool[rnd.randrange(len(pool))]
    model = model or pick
    age = v.get('age') or 'adult'
    if v.get('kind') == 'robot':
        length, pitch = 1.0, 1.0
    elif age == 'child':
        length, pitch = 1.16, 1.2
    elif age == 'elder':
        length, pitch = 1.12, 0.95
    else:
        length, pitch = rnd.uniform(0.93, 1.07), rnd.uniform(0.97, 1.03)
    if v.get('rate') is not None:
        length = 165.0 / _clamp(v['rate'], 80, 450, 165) * pitch
    if v.get('pitch') is not None:
        p = 0.8 + 0.4 * _clamp(v['pitch'], 0, 99, 50) / 99.0
        length, pitch = length * p / pitch, p
    return model, length, pitch


# Requests and replies are JSON lines (see piper_worker.py). A reader thread puts each reply line on a queue; a reply
# with another id is a late answer to a request that timed out, and is skipped.
class _PiperWorker:
    """piper_worker.py running in Piper's virtual environment; requests go one at a time."""

    def __init__(self):
        self.proc, self.lock, self.replies, self.n = None, threading.Lock(), queue.Queue(), 0

    def _start(self, python):
        script = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'piper_worker.py')
        self.proc = subprocess.Popen([python, '-u', script], stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                                     stderr=subprocess.DEVNULL, text=True, bufsize=1)
        q = self.replies = queue.Queue()
        threading.Thread(target=lambda: [q.put(line) for line in self.proc.stdout] + [q.put(None)], daemon=True).start()
        first = q.get(timeout=60)
        if not first or not json.loads(first).get('ready'):
            raise RuntimeError('the Piper worker did not start (run tools/tts/setup_piper.py again)')

    def say(self, python, model, text, length, timeout):
        with self.lock:
            if self.proc is None or self.proc.poll() is not None:
                self._start(python)
            self.n += 1
            self.proc.stdin.write(json.dumps({'id': self.n, 'model': model, 'text': text, 'length_scale': length}) + '\n')
            self.proc.stdin.flush()
            while True:
                try:
                    line = self.replies.get(timeout=timeout)
                except queue.Empty:
                    self.stop()
                    raise RuntimeError('piper took too long')
                if line is None:
                    self.proc = None
                    raise RuntimeError('the Piper worker stopped')
                r = json.loads(line)
                if r.get('id') == self.n:
                    break
        if r.get('error'):
            raise RuntimeError('piper: ' + r['error'])
        return base64.b64decode(r['wav'])

    def stop(self):
        if self.proc and self.proc.poll() is None:
            self.proc.kill()
        self.proc = None


# One shared worker for the whole process, stopped on exit.
_WORKER = _PiperWorker()
atexit.register(_WORKER.stop)


def warm_up():
    """Starts the Piper worker and loads a voice, so the first line is not slow. Safe to call in a thread."""
    st = piper_setup()
    if st:
        try:
            model = next(iter(st['voices'].values()))[0]
            _WORKER.say(st['python'], model, 'Hello.', 1.0, 60)
        except Exception:
            pass


def _repitch(wav, k):
    """Same samples played at k times the sample rate: higher pitch and faster for k > 1."""
    if abs(k - 1.0) < 1e-3:
        return wav
    with wave.open(io.BytesIO(wav)) as r:
        params, frames = r.getparams(), r.readframes(r.getnframes())
    buf = io.BytesIO()
    with wave.open(buf, 'wb') as w:
        w.setnchannels(params.nchannels); w.setsampwidth(params.sampwidth); w.setframerate(int(round(params.framerate * k)))
        w.writeframes(frames)
    return buf.getvalue()


def synthesize(text, voice=None, name='auto', piper_model='', timeout=30.0):
    """WAV bytes for `text`. Returns (wav, engine name). Raises RuntimeError when no engine works."""
    text = ' '.join(str(text or '').split())[:MAX_CHARS]
    if not text:
        raise RuntimeError('no text')
    v = voice or {}
    eng = engine(v['engine'], piper_model) if v.get('engine') in ENGINES else None  # the agent's own choice, if available
    eng = eng or engine(name, piper_model)
    if not eng:
        if name not in ('', 'auto', None):
            raise RuntimeError(f'text-to-speech engine "{name}" is not available' + (' (run tools/tts/setup_piper.py)' if name == 'piper' else ''))
        raise RuntimeError('no text-to-speech engine installed (sudo apt install espeak-ng, or python3 tools/tts/setup_piper.py)')
    st = piper_setup() if eng == 'piper' else None
    if st:
        model, length, pitch = piper_params(v, st['voices'])
        return _repitch(fix_wav(_WORKER.say(st['python'], model, text, length, timeout)), pitch), eng
    # Other engines: run the engine's program once per line, writing a WAV to a temporary folder (espeak writes to stdout).
    with tempfile.TemporaryDirectory(prefix='socnav_tts_') as tmp:
        out = os.path.join(tmp, 'say.wav')
        stdin = text.encode('utf-8')
        if eng in ('espeak-ng', 'espeak'):
            vname, pitch, rate = espeak_params(v)
            cmd, out = [_EXE[eng], '-v', vname, '-p', str(pitch), '-s', str(rate), '--stdout', '--stdin'], None
        elif eng == 'piper':  # a piper program with one model (piper_model)
            rate = _clamp(v.get('rate', 165), 80, 450, 165)
            cmd = [_EXE[eng], '--model', piper_model, '--output_file', out, '--length_scale', f'{165.0 / rate:.3f}']
        elif eng == 'pico2wave':
            lang = {'en-us': 'en-US', 'en-gb': 'en-GB', 'de': 'de-DE', 'es': 'es-ES', 'fr': 'fr-FR', 'it': 'it-IT'}.get(str(v.get('lang') or 'en-us').lower(), 'en-US')
            cmd, stdin = [_EXE[eng], '-l', lang, '-w', out, '--', text], None
        else:  # festival
            cmd = [_EXE[eng], '-o', out]
        try:
            p = subprocess.run(cmd, input=stdin, stdout=subprocess.PIPE, stderr=subprocess.PIPE, timeout=timeout, check=False)
        except (OSError, subprocess.TimeoutExpired) as e:
            raise RuntimeError(f'{eng} failed: {e}') from e
        if p.returncode != 0:
            raise RuntimeError(f'{eng} failed: {p.stderr.decode("utf-8", "replace").strip()[:200]}')
        data = p.stdout if out is None else (open(out, 'rb').read() if os.path.isfile(out) else b'')
    if len(data) < 64:
        raise RuntimeError(f'{eng} produced no audio')
    return fix_wav(data), eng


def serve_http(handler, name='auto', piper_model=''):
    """Answers /tts on an http.server request handler: GET -> {"engine": name or null}; POST {"text", "voice"} ->
    audio/wav (503 with {"error"} when no engine can say it)."""
    code, ctype = 200, 'application/json'
    if handler.command == 'GET':
        body = json.dumps({'engine': engine(name, piper_model)}).encode()
    else:
        try:
            n = int(handler.headers.get('Content-Length') or 0)
            if not 0 < n <= 65536:
                raise ValueError('expected a JSON body of at most 64 kB')
            req = json.loads(handler.rfile.read(n))
            body, _ = synthesize(req.get('text', ''), req.get('voice') or {}, name, piper_model)
            ctype = 'audio/wav'
        except RuntimeError as e:
            code, body = 503, json.dumps({'error': str(e)}).encode()
        except (ValueError, AttributeError) as e:
            code, body = 400, json.dumps({'error': str(e)}).encode()
    handler.send_response(code)
    handler.send_header('Content-Type', ctype)
    handler.send_header('Content-Length', str(len(body)))
    handler.end_headers()
    handler.wfile.write(body)


# ---------------------------------------------------------------- audio helpers
def fix_wav(b):
    """WAV written to a pipe (espeak --stdout) has placeholder sizes in its header: set them to the real ones."""
    if len(b) < 12 or b[:4] != b'RIFF' or b[8:12] != b'WAVE':
        return b
    b = bytearray(b)
    i = 12
    while i + 8 <= len(b):
        cid, size = bytes(b[i:i + 4]), struct.unpack('<I', b[i + 4:i + 8])[0]
        if cid == b'data':
            b[i + 4:i + 8] = struct.pack('<I', len(b) - i - 8)
            break
        i += 8 + size + (size & 1)
    b[4:8] = struct.pack('<I', len(b) - 8)
    return bytes(b)


def wav_duration(b):
    """Length of a PCM WAV in seconds, or None."""
    try:
        with wave.open(io.BytesIO(fix_wav(b))) as w:
            return w.getnframes() / float(w.getframerate())
    except Exception:
        return None


def sniff(b):
    """MIME type of an encoded audio file, or None for anything else (taken to be raw PCM)."""
    if b[:4] == b'RIFF' and b[8:12] == b'WAVE':
        return 'audio/wav'
    if b[:4] == b'OggS':
        return 'audio/ogg'
    if b[:4] == b'fLaC':
        return 'audio/flac'
    if b[:3] == b'ID3' or (len(b) > 1 and b[0] == 0xFF and (b[1] & 0xE0) == 0xE0):
        return 'audio/mpeg'
    if b[4:8] == b'ftyp':
        return 'audio/mp4'
    if b[:4] == b'\x1aE\xdf\xa3':
        return 'audio/webm'
    return None


def pcm_to_wav(pcm, rate=16000, channels=1, width=2):
    """Raw little-endian PCM (16-bit by default) wrapped in a WAV header."""
    pcm = bytes(pcm)
    frame = channels * width
    pcm = pcm[:len(pcm) - len(pcm) % frame]
    buf = io.BytesIO()
    with wave.open(buf, 'wb') as w:
        w.setnchannels(channels)
        w.setsampwidth(width)
        w.setframerate(rate)
        w.writeframes(pcm)
    return buf.getvalue()


if __name__ == '__main__':
    # python3 tts.py "Hello there" > hello.wav       a line in a robot voice
    # python3 tts.py --engine piper --check          one line per kind of voice, to check an engine works
    import argparse
    ap = argparse.ArgumentParser()
    ap.add_argument('text', nargs='*')
    ap.add_argument('--engine', default='auto')
    ap.add_argument('--check', action='store_true')
    a = ap.parse_args()
    if a.check:
        ok = True
        for v in [{'kind': 'robot', 'seed': 1}, {'kind': 'human', 'gender': 'f', 'seed': 2}, {'kind': 'human', 'gender': 'm', 'seed': 3},
                  {'kind': 'human', 'gender': 'f', 'age': 'child', 'seed': 4}, {'kind': 'human', 'gender': 'm', 'age': 'elder', 'seed': 5}]:
            try:
                wav, used = synthesize('Hello, nice to meet you.', v, a.engine)
                extra = os.path.basename(piper_params(v, piper_setup()['voices'])[0]) if used == 'piper' and piper_setup() else ''
                print(f'  {v.get("kind")} {v.get("gender", "")} {v.get("age", "")}: {used} {extra} {wav_duration(wav):.2f} s', file=sys.stderr)
            except RuntimeError as e:
                ok = False
                print(f'  {v}: FAILED {e}', file=sys.stderr)
        _WORKER.stop()
        sys.exit(0 if ok else 1)
    wav, used = synthesize(' '.join(a.text) or 'Hello, I am a robot.', {'kind': 'robot'}, a.engine)
    sys.stdout.buffer.write(wav)
    print(f'{used}: {wav_duration(wav):.2f} s', file=sys.stderr)
