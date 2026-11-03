"""Piper text-to-speech worker. tts.py starts it with the Python of Piper's own virtual environment (set up by
tools/tts/setup_piper.py), so Piper's packages stay out of the Python ROS uses, and keeps it running: voices are
loaded once instead of for every line.

Protocol, one JSON object per line:
  in:  {"id": 1, "model": "/path/voice.onnx", "text": "Hello", "length_scale": 1.0, "speaker_id": null}
  out: {"id": 1, "wav": "<base64 WAV>"}  or  {"id": 1, "error": "..."}
"""
import base64
import io
import json
import sys
import wave
from collections import OrderedDict


def main():
    from piper import PiperVoice, SynthesisConfig
    out = sys.stdout
    sys.stdout = sys.stderr  # anything Piper prints must not get into the replies
    voices = OrderedDict()   # model path -> loaded voice, the most recently used last
    out.write(json.dumps({'ready': True}) + '\n'); out.flush()
    for line in sys.stdin:
        if not line.strip():
            continue
        rid = None
        try:
            req = json.loads(line)
            rid = req.get('id')
            path = req['model']
            if path not in voices:
                voices[path] = PiperVoice.load(path)
                while len(voices) > 16:
                    voices.popitem(last=False)
            voices.move_to_end(path)
            sid = req.get('speaker_id')
            cfg = SynthesisConfig(speaker_id=None if sid is None else int(sid), length_scale=float(req.get('length_scale') or 1.0))
            buf = io.BytesIO()
            with wave.open(buf, 'wb') as w:
                voices[path].synthesize_wav(str(req['text']), w, syn_config=cfg)
            reply = {'id': rid, 'wav': base64.b64encode(buf.getvalue()).decode('ascii')}
        except Exception as e:  # report and carry on with the next request
            reply = {'id': rid, 'error': f'{type(e).__name__}: {e}'}
        out.write(json.dumps(reply) + '\n'); out.flush()


if __name__ == '__main__':
    main()
