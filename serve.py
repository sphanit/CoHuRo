#!/usr/bin/env python3
"""Serve the simulator page without ROS:  python3 serve.py  then open http://localhost:8080

Usage: python3 serve.py [port]
Works with any Python 3.7+; no packages to install. Scripted dialogue lines are spoken with a text-to-speech
engine on this machine when there is one (sudo apt install espeak-ng), else with the browser's voices.
"""
import http.server
import importlib.util
import os
import socket
import sys
import threading
import webbrowser

# HERE: the socnav_sim folder. ROOT: the simulator page (the ROS package's web folder, served here without ROS).
HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.join(HERE, 'ros2_ws', 'src', 'socnav_bridge', 'web')
PORT = int(sys.argv[1]) if len(sys.argv) > 1 else 8080


def load_tts():
    """The bridge's text-to-speech module (it does not need ROS), or None."""
    try:
        spec = importlib.util.spec_from_file_location('socnav_tts', os.path.join(HERE, 'ros2_ws', 'src', 'socnav_bridge', 'socnav_bridge', 'tts.py'))
        mod = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(mod)
        return mod
    except Exception:
        return None


# /tts answers come from the same module the ROS bridge uses, so voices sound the same with and without ROS.
TTS = load_tts()


# Second server on the IPv6 loopback (::1), next to the IPv4 one.
class IPv6Server(http.server.ThreadingHTTPServer):
    address_family = socket.AF_INET6


class Handler(http.server.SimpleHTTPRequestHandler):
    extensions_map = {**http.server.SimpleHTTPRequestHandler.extensions_map,
                      '.js': 'text/javascript', '.mjs': 'text/javascript', '.json': 'application/json',
                      '.glb': 'model/gltf-binary', '.hdr': 'application/octet-stream',
                      '.stl': 'application/octet-stream', '.urdf': 'text/plain', '.xacro': 'text/plain'}

    def __init__(self, *a, **kw):
        super().__init__(*a, directory=ROOT, **kw)

    # Never cache, so edits to the page show up on a plain reload.
    def end_headers(self):
        self.send_header('Cache-Control', 'no-store')
        super().end_headers()

    def log_message(self, *a):
        pass

    def do_GET(self):
        if self.path.split('?')[0] == '/tts' and TTS:  # which text-to-speech engine there is
            TTS.serve_http(self)
        else:
            super().do_GET()

    def do_POST(self):
        if self.path.split('?')[0] == '/tts' and TTS:  # {"text", "voice"} -> WAV
            TTS.serve_http(self)
        else:
            self.send_error(404, 'Not found')


if __name__ == '__main__':
    if not os.path.isfile(os.path.join(ROOT, 'index.html')):
        sys.exit(f'Simulator files not found in {ROOT}. Run serve.py from the socnav_sim folder you unzipped.')
    # Local only, on both loopback addresses: browsers may resolve localhost to ::1 (IPv6) or 127.0.0.1 (IPv4).
    try:
        srv = http.server.ThreadingHTTPServer(('127.0.0.1', PORT), Handler)
    except OSError as e:
        sys.exit(f'Port {PORT} is busy ({e}). Try: python3 serve.py 8081')
    try:
        threading.Thread(target=IPv6Server(('::1', PORT), Handler).serve_forever, daemon=True).start()
    except OSError:
        pass  # no IPv6 loopback on this machine; IPv4 is enough
    url = f'http://localhost:{PORT}/'
    print(f'Simulator running at {url}  (Ctrl+C to stop)')
    eng = TTS.engine() if TTS else None
    print(f'Text to speech for scripted lines: {TTS.describe()}' if eng else 'No text-to-speech engine found (python3 tools/tts/setup_piper.py, or sudo apt install espeak-ng); the page uses the browser\'s voices.')
    if eng == 'piper':
        threading.Thread(target=TTS.warm_up, daemon=True).start()
    print('To connect it to ROS 2, run the bridge instead: ros2 launch socnav_bridge sim.launch.py')
    try:
        webbrowser.open(url)
    except Exception:
        pass
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        print('\nStopped.')
