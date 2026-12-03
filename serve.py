#!/usr/bin/env python3
"""Serve the simulator page without ROS, and open it:  python3 serve.py  (http://localhost:8080)

Usage: python3 serve.py [port] [--browser auto|nvidia|default|none]
Works with any Python 3.7+; no packages to install. The page opens on the NVIDIA GPU when the desktop runs on another
one (a laptop in PRIME on-demand mode), in a Chrome of its own; else in the default browser (see
cohuro_bridge/browser.py). Scripted dialogue lines are spoken with a text-to-speech engine on this machine when there
is one (sudo apt install espeak-ng), else with the browser's voices.
"""
import http.server
import importlib.util
import os
import socket
import sys
import threading

# HERE: the project folder. ROOT: the simulator page (the ROS package's web folder, served here without ROS).
HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.join(HERE, 'ros2_ws', 'src', 'cohuro_bridge', 'web')
PKG = os.path.join(HERE, 'ros2_ws', 'src', 'cohuro_bridge', 'cohuro_bridge')


def args(argv):
    """[port] [--browser auto|nvidia|default|none] -> (port, browser mode)."""
    port, mode, rest = 8080, 'auto', list(argv)
    while rest:
        a = rest.pop(0)
        if a.startswith('--browser'):
            mode = a.split('=', 1)[1] if '=' in a else (rest.pop(0) if rest else 'auto')
        elif a.isdigit():
            port = int(a)
        else:
            sys.exit(f'Unknown argument "{a}". Usage: python3 serve.py [port] [--browser auto|nvidia|default|none]')
    return port, mode


PORT, BROWSER = args(sys.argv[1:])


def load(name, file):
    """A module of the bridge's package that does not need ROS, or None."""
    try:
        spec = importlib.util.spec_from_file_location(name, os.path.join(PKG, file))
        mod = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(mod)
        return mod
    except Exception:
        return None


# /tts answers come from the same module the ROS bridge uses, so voices sound the same with and without ROS.
TTS = load('cohuro_tts', 'tts.py')
# Which browser, on which GPU: the same choice as the launch file's browser argument.
BROWSER_MOD = load('cohuro_browser', 'browser.py')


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
        sys.exit(f'Simulator files not found in {ROOT}. Keep serve.py in the project folder, next to ros2_ws/.')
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
    print('To connect it to ROS 2, run the bridge instead: ros2 launch cohuro_bridge sim.launch.py')
    chrome = None
    if BROWSER_MOD:
        chrome, note = BROWSER_MOD.open_page(url, BROWSER)
        if note:
            print(note)
    elif BROWSER != 'none':
        import webbrowser
        webbrowser.open(url)
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        print('\nStopped.')
    finally:
        if chrome and chrome.poll() is None:   # the page's own Chrome (on the NVIDIA GPU) closes with the server
            chrome.terminate()
