#!/usr/bin/env python3
"""cohuro_bridge: connects the browser social-navigation simulator to ROS 2.

The simulator runs in a web page. This node
  * serves that page over HTTP (default http://localhost:8080), and
  * runs a WebSocket server (default ws://localhost:9095) the page connects to.

Published (first robot in the scenario = root namespace, others under /<id>/):
  /clock                    rosgraph_msgs/Clock          simulation time (use_sim_time:=true)
  /tf, /tf_static           tf2_msgs/TFMessage           map -> odom -> base_link per robot; static: URDF fixed joints,
                                                         sensor frames and camera optical frames
  /map                      nav_msgs/OccupancyGrid       static obstacles, transient local
  [/<id>]/odom              nav_msgs/Odometry
  /robot_pose               geometry_msgs/PoseStamped    pose of one robot in the map frame: the one chosen with the
                                                         pose_robot parameter, "pose_robot <id>" on /sim/control or
                                                         the page's ROS 2 window. One robot at a time
  Sensors (sensors.js in the page; each robot's list comes from the page's hello message):
  [/<id>]/scan              sensor_msgs/LaserScan        the robot's 2D lidar (default: 360 deg, 12 m, frame base_scan);
                                                         with several 2D lidars, all of them merged into a full circle
  [/<id>]/scan_front, scan_back   sensor_msgs/LaserScan  the front and rear lidar of a robot with several; any others
                                                         on [/<id>]/<sensor>/scan
  [/<id>]/<sensor>/points   sensor_msgs/PointCloud2      3D lidars (x, y, z float32 in the sensor frame)
  [/<id>]/<sensor>/image_raw, camera_info                RGB cameras (rgb8), in the optical frame
  [/<id>]/<sensor>/color/image_raw, color/camera_info, depth/image_raw (32FC1, metres), depth/camera_info   RGB-D cameras
  [/<id>]/<sensor>/image_raw/compressed, color/image_raw/compressed   sensor_msgs/CompressedImage   the colour images
                                                         as JPEG, encoded in the page. The page only captures the
                                                         streams (raw, compressed, depth) that have subscribers
  [/<id>]/sim_goal          geometry_msgs/PoseStamped    scenario goal, transient local (for Nav2; robots with the external planner only)
  /humans/markers           visualization_msgs/MarkerArray
  /humans/poses             geometry_msgs/PoseArray
  /humans/state             std_msgs/String (JSON: id, x, y, yaw, vx, vy, group)
  [/<id>]/joint_states      sensor_msgs/JointState       wheel joints of URDF robots
  /sim/metrics, /sim/status, /sim/notes   std_msgs/String (JSON)
  /door/state               std_msgs/String (JSON)       every door: id, label, level, x, y (map), open (0 shut to 1 wide
                                                         open), percent (0 to 100), state (closed | partial | open), holder,
                                                         robot, waiting (robots stopped at it); latched, on change

Subscribed:
  [/<id>]/cmd_vel           geometry_msgs/Twist (or TwistStamped with cmd_vel_stamped:=true)
  [/<id>]/goal_pose         geometry_msgs/PoseStamped    sets the robot's goal (RViz "2D Goal Pose")
  [/<id>]/plan              nav_msgs/Path                drawn in the simulator for external robots
  /sim/control              std_msgs/String  "play" | "pause" | "reset" | "load <key>" | "speed <x>" | "seed <n>"
                                             | "pose_robot <id>|auto|none"
                                             | "door <id> open|close|toggle|partial|<0 to 1>|<n>%" | "lift <id> <level>|open|close"
  /door/hold                std_msgs/String  "<door> [full|partial|<0 to 1>|<n>%|release] [robot <id>] [human <id>] [group <id>]"
                                             or JSON: someone opens the door and holds it for the robot (sent again:
                                             changes how far it is held open; "release": lets go)
  /humans/task              std_msgs/String  "<person> follow [<robot>] [<dist>]" | "<person> lift [<robot>] [<level>]"
                                             | "<person> stop", or JSON: that person follows the robot, or calls the
                                             elevator for it and sends it on; "stop" also lets go of a door
  /sim/scenario             std_msgs/String  full scenario JSON
  /robot_description        std_msgs/String  URDF (transient local, e.g. from robot_state_publisher): sent to the page
                                             as an importable robot body; package:// meshes are served from /pkg/<package>/

Speech and conversations (both directions: what each robot or person says):
  [/<id>]/audio, /humans/<person>/audio          std_msgs/UInt8MultiArray  a whole audio file (WAV, MP3, OGG, FLAC)
                                                 or raw 16-bit PCM (audio_rate, audio_channels). Published to: played
                                                 on the speakers as that agent. Published by the bridge: speech of
                                                 scripted lines (text to speech).
  [/<id>]/audio_text, /humans/<person>/audio_text  std_msgs/String  what it says. Published to: shown above it.
                                                 Published by the bridge: scripted lines and lines typed in the page.
  Person ids in topic names have anything but letters, digits and _ replaced by _ (walkers-3 -> walkers_3).
  /interaction/start        std_msgs/String (in)   "r1 walkers-3" (the first one starts) or JSON {robot, human, initiator, ...}
  /interaction/response     std_msgs/String (in)   "walkers-3 accept" | "decline", or JSON {human, accept}
  /interaction/end          std_msgs/String (in)   conversation id, robot or person id, or "" / "all"
  /interaction/state        std_msgs/String (out)  JSON event on every change (latched)
  /sim/speech               std_msgs/String (out)  JSON for every line anyone says (speaker, text, source, conversation)
"""
import array
import asyncio
import base64
import json
import math
import hashlib
import os
import re
import socket
import struct
import threading
import time
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import unquote

import rclpy
from rclpy.clock import Clock as Clock_, ClockType
from rclpy.executors import ExternalShutdownException
from rclpy.node import Node
from rclpy.parameter import Parameter
from rclpy.qos import DurabilityPolicy, HistoryPolicy, QoSProfile, ReliabilityPolicy
from rclpy.signals import SignalHandlerOptions

from builtin_interfaces.msg import Time
from geometry_msgs.msg import Pose, PoseArray, PoseStamped, TransformStamped, Twist, TwistStamped
from nav_msgs.msg import OccupancyGrid, Odometry, Path
from rcl_interfaces.msg import SetParametersResult
from rosgraph_msgs.msg import Clock
from sensor_msgs.msg import CameraInfo, CompressedImage, Image, JointState, LaserScan, PointCloud2, PointField
from std_msgs.msg import MultiArrayDimension, String, UInt8MultiArray
from tf2_msgs.msg import TFMessage
from visualization_msgs.msg import Marker, MarkerArray

try:
    from cohuro_bridge import tts
except ImportError:  # run as a plain script from this folder
    import tts

# Client frames are masked: XOR with a 4-byte key. numpy does it about 4 times faster than Python integers (0.6 ms
# against 2.3 ms for a 1.2 MB camera image), which counts at the tens of MB a second a robot with cameras sends.
try:
    import numpy as _np
except ImportError:
    _np = None


def unmask(data, mask):
    n = len(data)
    if _np is None or n < 256:
        m = int.from_bytes((mask * (n // 4 + 1))[:n], 'big')
        return (int.from_bytes(data, 'big') ^ m).to_bytes(n, 'big')
    k = n & ~3
    head = (_np.frombuffer(data, dtype=_np.uint32, count=k // 4) ^ _np.frombuffer(mask, dtype=_np.uint32)[0]).tobytes()
    return head + bytes(b ^ mask[i] for i, b in enumerate(data[k:]))


# Fixed GUID from RFC 6455: the handshake answer is base64(sha1(client key + WS_GUID)).
WS_GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11'


class DualStackHTTPServer(ThreadingHTTPServer):
    """HTTP server on IPv6 that also accepts IPv4, so http://localhost works whether localhost is ::1 or 127.0.0.1."""
    address_family = socket.AF_INET6

    def server_bind(self):
        try:
            self.socket.setsockopt(socket.IPPROTO_IPV6, socket.IPV6_V6ONLY, 0)
        except (AttributeError, OSError):
            pass
        return super().server_bind()


class WSConnection:
    """Minimal RFC 6455 WebSocket server connection on asyncio streams (text frames, ping/pong, close).
    Self-contained so the bridge does not depend on the version of a third-party websockets package."""

    def __init__(self, reader, writer):
        self.reader, self.writer = reader, writer
        self.lock = asyncio.Lock()
        self.closed = False
        self.peer = writer.get_extra_info('peername')

    @staticmethod
    async def handshake(reader, writer):
        """Read the HTTP upgrade request and answer it. Returns (connection, None) or (None, reason)."""
        try:
            raw = await asyncio.wait_for(reader.readuntil(b'\r\n\r\n'), timeout=10)
        except Exception as e:
            return None, f'no complete HTTP request ({type(e).__name__})'
        lines = raw.decode('latin-1').split('\r\n')
        headers = {}
        for line in lines[1:]:
            if ':' in line:
                k, v = line.split(':', 1)
                headers[k.strip().lower()] = v.strip()
        key = headers.get('sec-websocket-key')
        if 'websocket' not in headers.get('upgrade', '').lower() or not key:
            body = b'This is the cohuro_bridge WebSocket port. Open the simulator page (http://localhost:8080) instead.\n'
            writer.write(b'HTTP/1.1 400 Bad Request\r\nContent-Type: text/plain\r\nContent-Length: '
                         + str(len(body)).encode() + b'\r\nConnection: close\r\n\r\n' + body)
            await writer.drain()
            writer.close()
            return None, f'not a WebSocket request: {lines[0]!r}'
        accept = base64.b64encode(hashlib.sha1((key + WS_GUID).encode()).digest()).decode()
        writer.write(('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n'
                      f'Sec-WebSocket-Accept: {accept}\r\n\r\n').encode())
        await writer.drain()
        return WSConnection(reader, writer), None

    async def _send_frame(self, opcode, payload):
        """Send one unfragmented frame (FIN set). The payload length takes 1, 3 or 9 bytes depending on its size.
        Server-to-client frames are never masked."""
        n = len(payload)
        head = bytes([0x80 | opcode])
        if n < 126:
            head += bytes([n])
        elif n < 65536:
            head += bytes([126]) + struct.pack('!H', n)
        else:
            head += bytes([127]) + struct.pack('!Q', n)
        async with self.lock:
            self.writer.write(head + payload)
            await self.writer.drain()

    async def send(self, text):
        if self.closed:
            raise ConnectionError('closed')
        await self._send_frame(0x1, text.encode('utf-8'))

    async def recv(self):
        """Next complete text message, or None when the connection closes."""
        buf, kind = bytearray(), None
        while True:
            try:
                # Frame header: b0 = FIN bit + opcode, b1 = MASK bit + payload length (126 / 127: a 16 / 64-bit length follows).
                # Client frames are always masked with a 4-byte key, which is XORed over the payload.
                b0, b1 = await self.reader.readexactly(2)
                n = b1 & 0x7F
                if n == 126:
                    n = struct.unpack('!H', await self.reader.readexactly(2))[0]
                elif n == 127:
                    n = struct.unpack('!Q', await self.reader.readexactly(8))[0]
                mask = await self.reader.readexactly(4) if b1 & 0x80 else None
                data = await self.reader.readexactly(n)
            except (asyncio.IncompleteReadError, ConnectionError, OSError):
                self.closed = True
                return None
            if mask and n:
                data = unmask(data, mask)
            op = b0 & 0x0F
            if op == 0x8:  # close: echo and stop
                try:
                    await self._send_frame(0x8, data[:2])
                except Exception:
                    pass
                self.closed = True
                return None
            if op == 0x9:  # ping
                await self._send_frame(0xA, data)
                continue
            if op == 0xA:  # pong
                continue
            # 0x1 text / 0x2 binary start a message; 0x0 continues a fragmented one; FIN (b0 & 0x80) ends it.
            if op in (0x1, 0x2):
                buf, kind = bytearray(data), op
            elif op == 0x0:
                buf += data
            if b0 & 0x80:
                return buf.decode('utf-8', 'replace') if kind == 0x1 else bytes(buf)

    def close(self):
        self.closed = True
        try:
            self.writer.close()
        except Exception:
            pass

# "Latched" topics: late subscribers still get the last message (map, static TF, goals, status, conversation state).
LATCHED = QoSProfile(depth=1, history=HistoryPolicy.KEEP_LAST,
                     durability=DurabilityPolicy.TRANSIENT_LOCAL, reliability=ReliabilityPolicy.RELIABLE)


def stamp(t):
    """Seconds (float) -> builtin_interfaces/Time."""
    s = int(math.floor(t))
    return Time(sec=s, nanosec=min(999999999, int(round((t - s) * 1e9))))


def set_yaw(q, th):
    """Set quaternion q to a rotation of th radians about Z."""
    q.x = 0.0
    q.y = 0.0
    q.z = math.sin(th / 2.0)
    q.w = math.cos(th / 2.0)


def set_rpy(q, r, p, y):
    """Set quaternion q from roll, pitch, yaw (radians, URDF convention: yaw, then pitch, then roll)."""
    cr, sr, cp, sp, cy, sy = math.cos(r / 2), math.sin(r / 2), math.cos(p / 2), math.sin(p / 2), math.cos(y / 2), math.sin(y / 2)
    q.w = cr * cp * cy + sr * sp * sy
    q.x = sr * cp * cy - cr * sp * sy
    q.y = cr * sp * cy + sr * cp * sy
    q.z = cr * cp * sy - sr * sp * cy


def u8(buf):
    """Bytes as the array.array('B') that rclpy takes for uint8[] fields (one fast copy)."""
    a = array.array('B')
    a.frombytes(buf)
    return a


def static_tf(parent, child, xyz, rpy):
    """A TransformStamped for /tf_static (stamp 0)."""
    t = TransformStamped()
    t.header.frame_id, t.child_frame_id = parent, child
    t.transform.translation.x, t.transform.translation.y, t.transform.translation.z = (float(v) for v in xyz)
    set_rpy(t.transform.rotation, *(float(v) for v in rpy))
    return t


def yaw_of(q):
    """Rotation about Z (radians) of quaternion q."""
    return math.atan2(2.0 * (q.w * q.z + q.x * q.y), 1.0 - 2.0 * (q.y * q.y + q.z * q.z))


# The only file types the web server hands out under /file/<absolute path> (meshes and textures of URDF robots).
MESH_FILE = re.compile(r'\.(stl|dae|obj|glb|gltf|png|jpe?g|tga|bmp|webp)$', re.I)


def resolve_package(pkg, rel):
    """Path of package://pkg/rel on this machine, or None. Refuses paths that leave the package."""
    try:
        from ament_index_python.packages import get_package_share_directory
        root = os.path.realpath(get_package_share_directory(pkg))
    except Exception:
        return None
    p = os.path.realpath(os.path.join(root, rel))
    return p if p.startswith(root + os.sep) else None


# The simulator page: the installed share/cohuro_bridge/web, or the web/ folder next to this source file.
def default_web_root():
    try:
        from ament_index_python.packages import get_package_share_directory
        d = os.path.join(get_package_share_directory('cohuro_bridge'), 'web')
        if os.path.isdir(d):
            return d
    except Exception:
        pass
    here = os.path.dirname(os.path.abspath(__file__))
    return os.path.normpath(os.path.join(here, '..', 'web'))


def ros_name(s):
    """An id as a ROS name token: walkers-3 -> walkers_3 (letters, digits and single underscores, no leading digit)."""
    n = re.sub(r'_+', '_', re.sub(r'[^A-Za-z0-9_]', '_', str(s))).strip('_') or 'x'
    return '_' + n if n[0].isdigit() else n


class SpeechIO:
    """audio + audio_text of one robot or person: what it says. Messages published here by other nodes are played and
    shown in the simulator; the bridge publishes here what the simulator makes it say (scripted lines with their
    speech, lines typed in the page). The bridge ignores its own messages when they come back to it."""

    def __init__(self, node, kind, aid, ns):
        self.node, self.kind, self.aid, self.ns = node, kind, aid, ns
        self.t_audio, self.t_text = f'{ns}/audio', f'{ns}/audio_text'
        self.audio = node.create_publisher(UInt8MultiArray, self.t_audio, 10)
        self.text = node.create_publisher(String, self.t_text, 10)
        self.subs = [node.create_subscription(UInt8MultiArray, self.t_audio, self._on_audio, 10),
                     node.create_subscription(String, self.t_text, self._on_text, 10)]

    def _on_text(self, msg):
        if self.node.echo(self.t_text, msg.data.encode('utf-8')):
            return
        self.node.to_browser({'op': 'speech', 'kind': self.kind, 'agent': self.aid, 'text': msg.data})

    def _on_audio(self, msg):
        data = bytes(msg.data)
        if not data or self.node.echo(self.t_audio, data):
            return
        mime = tts.sniff(data)
        if mime is None:  # raw PCM
            data, mime = tts.pcm_to_wav(data, self.node.audio_rate, self.node.audio_channels), 'audio/wav'
        elif mime == 'audio/wav':
            data = tts.fix_wav(data)
        self.node.to_browser({'op': 'speech_audio', 'kind': self.kind, 'agent': self.aid, 'mime': mime,
                              'data': base64.b64encode(data).decode('ascii')})

    def say_text(self, text):
        self.node.echo(self.t_text, text.encode('utf-8'), mark=True)
        self.text.publish(String(data=text))

    def say_audio(self, data, mime='audio/wav'):
        self.node.echo(self.t_audio, data, mark=True)
        msg = UInt8MultiArray()
        msg.layout.dim = [MultiArrayDimension(label=mime, size=len(data), stride=len(data))]
        msg.data = array.array('B', data)
        self.audio.publish(msg)

    def destroy(self):
        for p in (self.audio, self.text):
            self.node.destroy_publisher(p)
        for s in self.subs:
            self.node.destroy_subscription(s)


class RobotIO:
    """Publishers and subscriptions for one simulated robot."""

    def __init__(self, node, rid, root, base='base_link', sensors=None, tf=None):
        # Set before the first subscription: from then on the executor thread can call back into this object.
        self.node = node
        self.rid = rid
        # The root robot uses plain topics and frames (/cmd_vel, odom, base_link) so Nav2 and RViz work with their defaults;
        # the others are namespaced by id (/r2/cmd_vel, r2/odom, r2/base_link).
        self.root = root
        self.ns = '' if root else '/' + ros_name(rid)
        self.odom_frame = 'odom' if root else f'{rid}/odom'
        self.last_goal = None
        n = node
        self.joints = n.create_publisher(JointState, f'{self.ns}/joint_states', 10)
        self.odom = n.create_publisher(Odometry, f'{self.ns}/odom', 10)
        self.goal = n.create_publisher(PoseStamped, f'{self.ns}/sim_goal', LATCHED)
        self.topics = {}   # (message type, topic) -> publisher, for the sensors
        self.configure(base, sensors, tf)
        cmd_type = TwistStamped if n.cmd_vel_stamped else Twist
        self.subs = [
            n.create_subscription(cmd_type, f'{self.ns}/cmd_vel', self._on_cmd, 10),
            n.create_subscription(PoseStamped, f'{self.ns}/goal_pose', self._on_goal, 10),
            n.create_subscription(Path, f'{self.ns}/plan', self._on_plan, 10),
        ]
        self.speech = SpeechIO(n, 'robot', rid, self.ns)

    def configure(self, base, sensors, tf):
        """Take on a body: its base frame, sensors (as the page describes them, ros.js rosSensor) and URDF joints.
        A changed body only touches the sensor topics that come or go: cmd_vel, odom and any topic the new body also
        has stay as they are, so subscribers stay matched and no message is lost while DDS finds a new publisher."""
        sensors = RobotIO.sensors_or_default(base, sensors)
        self.base_name, self.base_frame = base, self.frame(base)
        self.sensors = {s['id']: s for s in sensors}
        self.tf = tf or []
        self.signature = RobotIO.signature_of(base, sensors, self.tf)   # configure() is called again when this changes
        old, self.topics = self.topics, {}

        def pub(kind, topic):
            key = (kind, f'{self.ns}/{topic}')
            if key not in self.topics:
                self.topics[key] = old.pop(key, None) or self.node.owner(kind).create_publisher(kind, key[1], 10)
            return self.topics[key]

        self.pubs = {}   # sensor id -> {stream: publisher}
        for s in sensors:
            topic = s['topic']
            if s['type'] == 'lidar2d':
                self.pubs[s['id']] = {'scan': pub(LaserScan, topic)}
            elif s['type'] == 'lidar3d':
                self.pubs[s['id']] = {'points': pub(PointCloud2, topic)}
            # Cameras: per stream (image, camera info, the image as JPEG). Depth has no compressed form.
            elif s['type'] == 'camera':
                self.pubs[s['id']] = {'image': (pub(Image, f'{topic}/image_raw'), pub(CameraInfo, f'{topic}/camera_info'),
                                                pub(CompressedImage, f'{topic}/image_raw/compressed'))}
            elif s['type'] == 'rgbd':
                self.pubs[s['id']] = {k: (pub(Image, f'{topic}/{k}/image_raw'), pub(CameraInfo, f'{topic}/{k}/camera_info'),
                                          pub(CompressedImage, f'{topic}/{k}/image_raw/compressed') if k == 'color' else None)
                                      for k in ('color', 'depth')}
        for (kind, _), p in old.items():
            self.node.owner(kind).destroy_publisher(p)

    @staticmethod
    def sensors_or_default(base, sensors):
        """A page from before sensors existed sends none: it still gets the 360-degree scan on `scan` in the robot's
        base frame, as before."""
        if sensors is not None:
            return sensors
        return [{'id': 'lidar', 'type': 'lidar2d', 'frame': base, 'topic': 'scan', 'xyz': [0, 0, 0], 'rpy': [0, 0, 0],
                 'range_min': 0.05, 'range_max': 12.0, 'rate': 10}]

    @staticmethod
    def signature_of(base, sensors, tf):
        return json.dumps([base, RobotIO.sensors_or_default(base, sensors), tf or []], sort_keys=True)

    def frame(self, name):
        """A frame of this robot: as is for the root robot, prefixed with the robot id for the others."""
        return name if self.root else f'{self.rid}/{name}'

    def static_tfs(self):
        """Static transforms this robot needs: the fixed joints of its URDF (as robot_state_publisher would publish
        them), each sensor frame the URDF doesn't already have (from its mount), and each camera's optical frame."""
        out, have = [], {self.base_name}
        for j in self.tf:
            out.append(static_tf(self.frame(j['parent']), self.frame(j['child']), j['xyz'], j['rpy']))
            have.add(j['child'])
        for s in self.sensors.values():
            if s['frame'] not in have:
                out.append(static_tf(self.base_frame, self.frame(s['frame']), s['xyz'], s['rpy']))
                have.add(s['frame'])
            if s.get('optical') and s['optical'] not in have:
                out.append(static_tf(self.frame(s['frame']), self.frame(s['optical']), (0, 0, 0), (-math.pi / 2, 0, -math.pi / 2)))
                have.add(s['optical'])
        return out

    def _on_cmd(self, msg):
        # Only forward speed and turn rate are used: the simulated robots are differential drive.
        tw = msg.twist if hasattr(msg, 'twist') else msg
        self.node.to_browser({'op': 'cmd_vel', 'robot': self.rid, 'v': tw.linear.x, 'w': tw.angular.z})

    def _on_goal(self, msg):
        # The heading goes with the goal: it comes back on sim_goal for Nav2. A quaternion of zeros (a pose whose
        # orientation was never filled in) is no heading: the page then uses the direction the robot arrives from.
        p, q = msg.pose, msg.pose.orientation
        goal = {'op': 'goal', 'robot': self.rid, 'x': p.position.x, 'y': p.position.y}
        if q.x or q.y or q.z or q.w:
            goal['th'] = yaw_of(q)
        self.node.to_browser(goal)

    def _on_plan(self, msg):
        # Long plans are thinned to about 200 points to keep messages to the page small.
        pts = [(p.pose.position.x, p.pose.position.y) for p in msg.poses]
        if len(pts) > 200:
            k = len(pts) / 200.0
            pts = [pts[int(i * k)] for i in range(200)] + [pts[-1]]
        self.node.to_browser({'op': 'plan', 'robot': self.rid, 'pts': [[round(x, 3), round(y, 3)] for x, y in pts]})

    def destroy(self):
        for p in (self.odom, self.goal, self.joints):
            self.node.destroy_publisher(p)
        for (kind, _), p in self.topics.items():
            self.node.owner(kind).destroy_publisher(p)
        for s in self.subs:
            self.node.destroy_subscription(s)
        self.speech.destroy()


class CohuroBridge(Node):
    def __init__(self):
        # Parameters (all also listed under "bridge node" in docs/tools.md):
        #   host, ws_port, http_port  where to listen; http_port 0 disables the web server
        #   web_root                  folder with index.html (default: the installed web/ folder)
        #   root_robot                which robot gets the un-namespaced topics ('auto' = the first in the scenario)
        #   pose_robot                which robot's pose goes out on /robot_pose ('auto' = the root robot, 'none' = no
        #                             robot); can be changed while running
        #   cmd_vel_stamped           subscribe to geometry_msgs/TwistStamped instead of Twist (for controllers that publish stamped commands)
        #   publish_map_odom          publish an identity map -> odom static transform per robot (no localisation needed)
        #   map_frame                 name of the map frame
        super().__init__('cohuro_bridge')
        # Images and point clouds go out through a DDS participant of their own: a second context, with a node that only
        # has publishers, so it needs no executor. Sharing one participant with /tf, its megabytes of traffic made /tf
        # stall for up to 0.7 s whenever something subscribed to them.
        self.bulk_context = rclpy.Context()
        rclpy.init(context=self.bulk_context, signal_handler_options=SignalHandlerOptions.NO)
        self.bulk = rclpy.create_node('cohuro_bridge_sensors', context=self.bulk_context)
        dp = self.declare_parameter
        self.host = dp('host', '').value  # '' = every interface, IPv4 and IPv6
        self.ws_port = int(dp('ws_port', 9095).value)
        self.http_port = int(dp('http_port', 8080).value)
        self.web_root = dp('web_root', '').value or default_web_root()
        self.root_robot = dp('root_robot', 'auto').value
        self.pose_choice = str(dp('pose_robot', 'auto').value)  # as asked for: a robot id, 'auto' or 'none'
        self.pose_id = None                                     # the robot that is on /robot_pose now, see _pose_resolve
        self.add_on_set_parameters_callback(self._on_parameters)
        self.cmd_vel_stamped = bool(dp('cmd_vel_stamped', False).value)
        self.publish_map_odom = bool(dp('publish_map_odom', True).value)
        self.map_frame = dp('map_frame', 'map').value
        # speech: text-to-speech engine for scripted lines (auto | espeak-ng | espeak | pico2wave | festival | piper | none),
        # the voice model for piper, the format of raw PCM on audio topics, and per-person speech topics on or off
        self.tts_engine = str(dp('tts_engine', 'auto').value)
        self.piper_model = str(dp('piper_model', '').value)
        self.audio_rate = int(dp('audio_rate', 16000).value)
        self.audio_channels = int(dp('audio_channels', 1).value)
        self.human_topics = bool(dp('human_topics', True).value)
        self.tts_name = tts.engine(self.tts_engine, self.piper_model) if self.tts_engine != 'none' else None
        self.get_logger().info(f'Text to speech for scripted lines: {tts.describe(self.tts_engine, self.piper_model) if self.tts_name else "none (the page falls back to browser voices)"}')
        if self.tts_name == 'piper':
            threading.Thread(target=tts.warm_up, daemon=True).start()  # start the Piper worker now, not on the first line

        self.pub_clock = self.create_publisher(Clock, '/clock', 10)
        # Depth 10, not tf2's usual 100: when a sample is lost, readers hold back everything after it until it is resent,
        # and Fast DDS resends much later for a deep history. /tf then stopped for up to 3 s, against 0.7 s at depth 10.
        self.pub_tf = self.create_publisher(TFMessage, '/tf', 10)
        self.pub_tf_static = self.create_publisher(TFMessage, '/tf_static', LATCHED)
        self.pub_map = self.create_publisher(OccupancyGrid, '/map', LATCHED)
        self.pub_pose = self.create_publisher(PoseStamped, '/robot_pose', 10)
        self.pub_markers = self.create_publisher(MarkerArray, '/humans/markers', 10)
        self.pub_poses = self.create_publisher(PoseArray, '/humans/poses', 10)
        self.pub_humans = self.create_publisher(String, '/humans/state', 10)
        self.pub_metrics = self.create_publisher(String, '/sim/metrics', 10)
        self.pub_status = self.create_publisher(String, '/sim/status', LATCHED)
        self.pub_notes = self.create_publisher(String, '/sim/notes', 10)
        self.create_subscription(String, '/sim/control', self._on_control, 10)
        self.create_subscription(String, '/sim/scenario', self._on_scenario, 10)
        self.create_subscription(String, '/robot_description', self._on_description, LATCHED)
        self.description = None
        self.pub_doors = self.create_publisher(String, '/door/state', LATCHED)
        self.create_subscription(String, '/door/hold', lambda msg: self.to_browser({'op': 'door_hold', 'data': msg.data}), 10)
        self.create_subscription(String, '/humans/task', lambda msg: self.to_browser({'op': 'human_task', 'data': msg.data}), 10)
        self.pub_talk = self.create_publisher(String, '/interaction/state', LATCHED)
        self.pub_speech = self.create_publisher(String, '/sim/speech', 10)
        for cmd in ('start', 'response', 'end'):
            self.create_subscription(String, f'/interaction/{cmd}', lambda msg, c=cmd: self.to_browser({'op': 'interaction', 'cmd': c, 'data': msg.data}), 10)
        self.people = {}        # person id -> SpeechIO (speech topics)
        self.own = {}           # topic -> [(digest, time)] of messages the bridge published itself, see echo()
        self.own_lock = threading.Lock()

        self.robots = {}
        self.root = None
        # robots (above): id -> RobotIO, root: id of the robot on the root namespace. ws_clients: connected pages, source:
        # the page that drives ROS (the last one that said hello), loop: the asyncio loop of the WebSocket thread, lock:
        # guards robots and people, which both the ROS executor thread and the WebSocket thread use.
        self.ws_clients = set()
        self.source = None
        self.loop = None
        self.lock = threading.RLock()
        self.last_t = -1.0      # last published ROS time
        self.t_offset = 0.0     # ROS time = simulator time + offset; grows on every restart so /clock never runs backwards
        self.scenario = ''
        self.seed = None
        self.pending_static = None  # TFMessage waiting for the first state message of a trial, see _state
        self.pending_scans = None  # (stamp, scans) waiting for the next state message, see _state
        self.pending_bin = []      # point clouds and images (header, payload) waiting for the next state message

        # Twice a second (of real time, whatever the node's clock): which camera streams have subscribers, see _demand.
        self.demand = None
        self.create_timer(0.5, self._demand_tick, clock=Clock_(clock_type=ClockType.STEADY_TIME))

        # The WebSocket server and the web server run in their own threads; rclpy.spin runs the ROS callbacks.
        threading.Thread(target=self._ws_thread, daemon=True).start()
        if self.http_port > 0:
            threading.Thread(target=self._http_thread, daemon=True).start()

    def owner(self, kind):
        """The node that publishes messages of this type."""
        return self.bulk if kind in (Image, CompressedImage, CameraInfo, PointCloud2) else self

    def destroy_node(self):
        self.bulk.destroy_node()
        rclpy.try_shutdown(context=self.bulk_context)
        return super().destroy_node()

    # ------------------------------------------------------------------ servers
    # The WebSocket server: an asyncio loop in its own thread, one _accept task per page.
    def _ws_thread(self):
        self.loop = asyncio.new_event_loop()
        asyncio.set_event_loop(self.loop)

        async def run():
            server = await asyncio.start_server(self._accept, self.host or None, self.ws_port, limit=2 ** 20)
            where = ', '.join(sorted({f'{s.getsockname()[0]}:{s.getsockname()[1]}' for s in server.sockets}))
            self.get_logger().info(f'Waiting for the simulator on ws://{self._hostname()}:{self.ws_port}  (listening on {where})')
            async with server:
                await server.serve_forever()
        try:
            self.loop.run_until_complete(run())
        except OSError as e:
            self.get_logger().error(f'Cannot open the WebSocket port {self.ws_port}: {e}. Is another bridge running? '
                                    'Try ws_port:=9096 (and use ws://localhost:9096 in the page).')
        except Exception as e:  # pragma: no cover
            self.get_logger().error(f'WebSocket server stopped: {e}')

    # The web server for the simulator page, plus a few routes of its own: /ros.json (tells the page which WebSocket port
    # to connect to), /tts (text to speech), /pkg/<package>/... and /file/... (URDF meshes for robots from ROS).
    # Responses are never cached, so a rebuilt page is always picked up.
    def _http_thread(self):
        root, ws_port, node = self.web_root, self.ws_port, self
        if not os.path.isfile(os.path.join(root, 'index.html')):
            self.get_logger().warn(f'No simulator web files in {root}; not serving HTTP. Set web_root:=<path to web>.')
            return

        class Handler(SimpleHTTPRequestHandler):
            extensions_map = {**SimpleHTTPRequestHandler.extensions_map, '.js': 'text/javascript', '.mjs': 'text/javascript',
                              '.glb': 'model/gltf-binary', '.hdr': 'application/octet-stream', '.json': 'application/json'}

            def __init__(self, *a, **kw):
                super().__init__(*a, directory=root, **kw)

            def log_message(self, *a):
                pass

            def end_headers(self):
                self.send_header('Cache-Control', 'no-store')
                self.send_header('Access-Control-Allow-Origin', '*')
                super().end_headers()

            def _send_file(self, path):
                if not path or not os.path.isfile(path):
                    self.send_error(404, 'Not found')
                    return
                with open(path, 'rb') as f:
                    body = f.read()
                self.send_response(200)
                self.send_header('Content-Type', 'application/octet-stream')
                self.send_header('Content-Length', str(len(body)))
                self.end_headers()
                self.wfile.write(body)

            def do_GET(self):
                if self.path.split('?')[0] == '/ros.json':
                    body = json.dumps({'ws_port': ws_port}).encode()
                    self.send_response(200)
                    self.send_header('Content-Type', 'application/json')
                    self.send_header('Content-Length', str(len(body)))
                    self.end_headers()
                    self.wfile.write(body)
                    return
                path = unquote(self.path.split('?')[0])
                if path == '/tts':                # which text-to-speech engine there is
                    tts.serve_http(self, node.tts_engine, node.piper_model)
                    return
                if path.startswith('/pkg/'):      # package://<pkg>/<rel> from a URDF
                    parts = path[5:].split('/', 1)
                    self._send_file(resolve_package(parts[0], parts[1] if len(parts) > 1 else ''))
                    return
                if path.startswith('/file/'):     # file:///abs/path meshes from a URDF (mesh and texture types only)
                    p = os.path.normpath('/' + path[6:])
                    self._send_file(p if MESH_FILE.search(p) else None)
                    return
                super().do_GET()

            def do_POST(self):
                if self.path.split('?')[0] == '/tts':  # speech for a scripted line (when the page is not connected over the WebSocket)
                    tts.serve_http(self, node.tts_engine, node.piper_model)
                else:
                    self.send_error(404, 'Not found')
        try:
            if self.host in ('', '::'):
                try:
                    srv = DualStackHTTPServer(('::', self.http_port), Handler)
                except OSError:  # no IPv6 on this machine
                    srv = ThreadingHTTPServer(('', self.http_port), Handler)
            else:
                srv = ThreadingHTTPServer((self.host, self.http_port), Handler)
        except OSError as e:
            self.get_logger().error(f'Cannot serve the simulator on port {self.http_port}: {e}')
            return
        self.get_logger().info(f'Simulator page: http://{self._hostname()}:{self.http_port}/  (open it in a browser)')
        srv.serve_forever()

    def _hostname(self):
        return 'localhost' if self.host in ('0.0.0.0', '', '::') else self.host

    # One connected page: handshake, then hand every JSON message to _on_browser until it disconnects.
    async def _accept(self, reader, writer):
        peer = writer.get_extra_info('peername')
        ws, why = await WSConnection.handshake(reader, writer)
        if ws is None:
            self.get_logger().warn(f'Rejected a connection from {peer}: {why}')
            return
        self.ws_clients.add(ws)
        self.get_logger().info(f'Simulator page connected ({peer[0]})')
        try:
            while True:
                raw = await ws.recv()
                if raw is None:
                    break
                try:
                    if isinstance(raw, bytes):   # point clouds and images
                        self._on_binary(ws, raw)
                        continue
                    self._on_browser(ws, json.loads(raw))
                except Exception as e:
                    if rclpy.ok():   # otherwise ROS is shutting down under a message still being handled
                        self.get_logger().error(f'Bad message from simulator: {e}')
        except Exception as e:
            self.get_logger().warn(f'Simulator connection error: {e}')
        finally:
            ws.close()
            self.ws_clients.discard(ws)
            if ws is self.source:
                self.source = None
            self.get_logger().info('Simulator page disconnected')

    # Send a message to every connected page. Called from ROS callbacks (another thread), so the send is scheduled on the
    # WebSocket thread's loop.
    def to_browser(self, obj):
        if self.loop is None or not self.ws_clients:
            return
        text = json.dumps(obj)
        asyncio.run_coroutine_threadsafe(self._broadcast(text), self.loop)

    async def _broadcast(self, text):
        for ws in list(self.ws_clients):
            try:
                await ws.send(text)
            except Exception:
                ws.close()
                self.ws_clients.discard(ws)

    # ------------------------------------------------------------- from browser
    # Messages from the page (see ros.js for the list).
    def _on_browser(self, ws, m):
        op = m.get('op')
        if op == 'hello':
            self.source = ws
            self._hello(m)
            asyncio.ensure_future(ws.send(json.dumps(self._ack())))
            if self.description:
                asyncio.ensure_future(ws.send(json.dumps({'op': 'urdf', 'xml': self.description, 'http_port': self.http_port})))
            return
        if ws is not self.source:
            return  # only one page drives ROS at a time: the last one that said hello
        if op == 'map':
            self._map(m)
        elif op == 'state':
            self._state(m)
        elif op == 'goals':
            self._goals(m)
        elif op == 'pose_robot':
            self.select_pose(m.get('id'))
        elif op == 'metrics':
            self.pub_metrics.publish(String(data=json.dumps(m)))
        elif op == 'note':
            self.pub_notes.publish(String(data=json.dumps(m)))
        elif op == 'humans':
            self._people_speech(m.get('ids') or [])
        elif op == 'said':
            self._said(m)
        elif op == 'tts':
            asyncio.ensure_future(self._tts(ws, m))
        elif op == 'doors':
            self.pub_doors.publish(String(data=json.dumps({'t': self.t_offset + float(m.get('t') or 0), 'doors': m.get('doors') or []})))
        elif op == 'interaction_state':
            m.pop('op', None)
            self.pub_talk.publish(String(data=json.dumps({'t': self.t_offset + float(m.get('t') or 0), **m})))

    # ------------------------------------------------------------------ speech
    def echo(self, topic, data, mark=False):
        """mark=True: the bridge is publishing `data` on `topic`. Otherwise: True (once) if `data` is such a message
        of its own coming back to its subscription, so it is not sent to the page a second time."""
        key, now = hashlib.sha1(data).digest(), time.monotonic()
        with self.own_lock:
            seen = [(k, t) for k, t in self.own.get(topic, []) if now - t < 10.0]
            if mark:
                seen.append((key, now))
                self.own[topic] = seen[-50:]
                return False
            for i, (k, _) in enumerate(seen):
                if k == key:
                    del seen[i]
                    self.own[topic] = seen
                    return True
            self.own[topic] = seen
            return False

    def _people_speech(self, ids):
        """Speech topics for every person in the scenario: /humans/<id>/audio and /humans/<id>/audio_text."""
        if not self.human_topics:
            return
        with self.lock:
            want, used = {}, set()
            for hid in ids:
                n, k = ros_name(hid), 2
                while n in used:
                    n, k = f'{ros_name(hid)}_{k}', k + 1
                used.add(n)
                want[hid] = '/humans/' + n
            for hid in list(self.people):
                if want.get(hid) != self.people[hid].ns:
                    self.people.pop(hid).destroy()
            for hid, ns in want.items():
                if hid not in self.people:
                    self.people[hid] = SpeechIO(self, 'human', hid, ns)

    # The speech topics of a robot or person, or None.
    def _speech_io(self, kind, aid):
        with self.lock:
            return self.robots[aid].speech if kind == 'robot' and aid in self.robots else self.people.get(aid) if kind == 'human' else None

    def _said(self, m):
        """A line someone said in the simulator: logged on /sim/speech; scripted and typed lines also go out on the
        speaker's audio_text (lines that came from ROS are already there)."""
        text, source = str(m.get('text') or ''), m.get('source')
        io = self._speech_io(m.get('kind'), m.get('agent'))
        if text and source in ('script', 'gui') and io and not m.get('update'):
            io.say_text(text)
        out = {k: m.get(k) for k in ('id', 'agent', 'kind', 'text', 'source', 'interaction', 'tts', 'update')}
        out['t'] = self.t_offset + float(m.get('t') or 0)
        out['topic'] = io.t_text if io else None
        self.pub_speech.publish(String(data=json.dumps(out)))

    async def _tts(self, ws, m):
        """Speech for a scripted line: synthesized here, published on the speaker's audio topic and sent to the page."""
        reply = {'op': 'tts_error', 'id': m.get('id')}
        try:
            if not self.tts_name:
                raise RuntimeError('no text-to-speech engine on the bridge (sudo apt install espeak-ng)')
            wav, eng = await asyncio.get_running_loop().run_in_executor(
                None, lambda: tts.synthesize(m.get('text', ''), m.get('voice') or {}, self.tts_engine, self.piper_model))
            io = self._speech_io(m.get('kind'), m.get('agent'))
            if io:
                io.say_audio(wav)
            reply = {'op': 'tts_audio', 'id': m.get('id'), 'mime': 'audio/wav', 'engine': eng, 'dur': tts.wav_duration(wav),
                     'data': base64.b64encode(wav).decode('ascii')}
        except Exception as e:
            reply['error'] = str(e)
            self.get_logger().warn(f'Text to speech failed: {e}', throttle_duration_sec=10.0)
        try:
            await ws.send(json.dumps(reply))
        except Exception:
            pass

    # A page started a scenario (or restarted it): create or remove each robot's topics, reset the clock offset, send the
    # map -> odom static transforms and the status.
    def _hello(self, m):
        ids = [r['id'] for r in m.get('robots', [])]
        specs = {r['id']: r for r in m.get('robots', [])}
        bases = {rid: r.get('base_frame') or 'base_link' for rid, r in specs.items()}
        root = (ids[0] if ids else None) if self.root_robot in ('auto', '') else (self.root_robot if self.root_robot in ids else None)
        with self.lock:
            if root != self.root:  # namespaces change: rebuild everything
                for io in self.robots.values():
                    io.destroy()
                self.robots = {}
            self.root = root
            for rid in list(self.robots):
                if rid not in ids:
                    self.robots.pop(rid).destroy()
            for rid in ids:
                # Create a robot's topics when it is new; update them when its base frame, sensors or URDF joints changed.
                sensors, tf = specs[rid].get('sensors'), specs[rid].get('tf') or []
                old = self.robots.get(rid)
                if old is None:
                    self.robots[rid] = RobotIO(self, rid, rid == root, bases[rid], sensors, tf)
                elif old.signature != RobotIO.signature_of(bases[rid], sensors, tf):
                    old.configure(bases[rid], sensors, tf)
            self._pose_resolve()
        self.scenario = m.get('scenario', '')
        self.seed = m.get('seed')
        # A new trial (scenario switch, world change, reset) starts the simulator clock at 0 again. Keep ROS time
        # monotonic instead, so TF buffers, Nav2 and rosbag never see time jump backwards. A page that connects during
        # a trial says hello at its current time: ROS time carries on 1 s later, not sim time later.
        t = float(m.get('t') or 0)
        if self.last_t >= 0:
            self.t_offset = self.last_t + 1.0 - t
            self.get_logger().info(f'New trial: ROS time continues from {self.t_offset + t:.1f} s')
        self.last_t = self.t_offset + t
        self.pending_scans = None  # from the previous trial: the robot is somewhere else now
        self.pending_bin = []
        for io in self.robots.values():
            io.last_goal = None  # resend the goal even if it is the same point as last trial
        # All static transforms go out in one message: /tf_static is latched with depth 1, so a second message would
        # replace the first for nodes that start later. They wait for the first state message (see _state).
        tfs = []
        for io in self.robots.values():
            if self.publish_map_odom:
                t = TransformStamped()
                t.header.frame_id = self.map_frame
                t.child_frame_id = io.odom_frame
                t.transform.rotation.w = 1.0
                tfs.append(t)
            tfs += io.static_tfs()
        self.pending_static = TFMessage(transforms=tfs) if tfs else None
        self._status()
        self.get_logger().info(f'Scenario "{self.scenario}": robots {", ".join(ids) or "(none)"}; root robot {root}; /robot_pose: {self.pose_id or "no robot"}')

    def _status(self):
        self.pub_status.publish(String(data=json.dumps({'scenario': self.scenario, 'seed': self.seed, 'time_offset': self.t_offset,
                                                        'pose_robot': self.pose_id, 'robots': self._ack()['robots']})))

    # /robot_pose carries one robot's pose. pose_choice is what was asked for (the pose_robot parameter, "pose_robot <id>"
    # on /sim/control, or the page's ROS 2 window); pose_id is the robot that gives: there is one topic and one id, so
    # choosing a robot takes the topic from the one that had it. A robot that is not in the scenario gives none, and
    # gets the topic when a scenario has it.
    def _pose_resolve(self):
        c = self.pose_choice
        with self.lock:
            self.pose_id = self.root if c in ('auto', '') else c if c != 'none' and c in self.robots else None
        return self.pose_id

    def select_pose(self, choice):
        """Put another robot on /robot_pose ('auto': the root robot, 'none': no robot), as the pose_robot parameter."""
        self.set_parameters([Parameter('pose_robot', value=str(choice if choice is not None else 'none').strip() or 'none')])

    def _on_parameters(self, params):
        for p in params:
            if p.name != 'pose_robot':
                continue
            if p.type_ != Parameter.Type.STRING:
                return SetParametersResult(successful=False, reason='pose_robot is a robot id, "auto" or "none"')
            self.pose_choice = p.value
            rid = self._pose_resolve()
            if rid is None and p.value != 'none':
                self.get_logger().warning(f'/robot_pose: no robot "{p.value}" in this scenario, so nothing is published on it')
            else:
                self.get_logger().info(f'/robot_pose: {rid or "no robot"}')
            self._status()
            self.to_browser({'op': 'pose_robot', 'id': rid, 'choice': p.value})
        return SetParametersResult(successful=True)

    # What the page needs to know about the bridge: its text-to-speech engine and each robot's topics and frames.
    def _ack(self):
        return {'op': 'hello_ack', 'tts': self.tts_name, 'human_topics': self.human_topics,
                'pose_robot': self.pose_id, 'pose_choice': self.pose_choice, 'demand': self._demand(),
                'robots': {rid: {'ns': io.ns, 'frames': {'odom': io.odom_frame, 'base': io.base_frame}}
                           for rid, io in self.robots.items()}}

    # Camera streams that someone subscribes to: {"<robot>/<sensor>/<stream>": [raw image, JPEG]}. The page gets it with
    # hello_ack and on every change, and renders and sends only those: an image nobody reads costs the page a render
    # and a megabyte on the link. camera_info goes out with the images, so subscribing to it alone starts nothing.
    def _demand(self):
        with self.lock:
            return {f'{rid}/{sid}/{k}': [p[0].get_subscription_count() > 0, p[2] is not None and p[2].get_subscription_count() > 0]
                    for rid, io in self.robots.items() for sid, streams in io.pubs.items()
                    for k, p in streams.items() if isinstance(p, tuple)}

    def _demand_tick(self):
        d = self._demand()
        if d != self.demand:
            self.demand = d
            self.to_browser({'op': 'demand', 'streams': d})

    def _map(self, m):
        # The page sends the grid with its rows already in ROS order and its origin in map coordinates (see ros.js mapMsg).
        g = OccupancyGrid()
        g.header.frame_id = self.map_frame
        g.header.stamp = stamp(max(0.0, self.last_t))
        g.info.resolution = float(m['resolution'])
        g.info.width = int(m['width'])
        g.info.height = int(m['height'])
        g.info.origin.position.x = float(m['origin'][0])
        g.info.origin.position.y = float(m['origin'][1])
        g.info.origin.orientation.w = 1.0
        g.data = array.array('b', base64.b64decode(m['data']))
        self.pub_map.publish(g)

    def _state(self, m):
        # Simulation state (every simulation step, 30 Hz of sim time): /clock, then per robot odometry, odom -> base TF and joint states, then the
        # previous message's scans, then the people.
        t = float(m['t']) + self.t_offset
        st = stamp(t)
        if t != self.last_t:
            self.pub_clock.publish(Clock(clock=st))
        self.last_t = t
        tfs = []
        with self.lock:
            robots = dict(self.robots)
        for r in m.get('robots', []):
            io = robots.get(r['id'])
            if io is None:
                continue
            o = Odometry()
            o.header.stamp = st
            o.header.frame_id = io.odom_frame
            o.child_frame_id = io.base_frame
            o.pose.pose.position.x = float(r['x'])
            o.pose.pose.position.y = float(r['y'])
            set_yaw(o.pose.pose.orientation, float(r['th']))
            o.twist.twist.linear.x = float(r['v'])
            o.twist.twist.angular.z = float(r['w'])
            # Small diagonal covariances: the simulated odometry is exact.
            for i in (0, 7, 14, 21, 28, 35):
                o.pose.covariance[i] = 1e-4
                o.twist.covariance[i] = 1e-4
            io.odom.publish(o)
            if r['id'] == self.pose_id:
                # The simulator's odometry is exact and starts at the map origin, so this is the true pose in the map.
                ps = PoseStamped()
                ps.header.stamp = st
                ps.header.frame_id = self.map_frame
                ps.pose = o.pose.pose
                self.pub_pose.publish(ps)
            tf = TransformStamped()
            tf.header.stamp = st
            tf.header.frame_id = io.odom_frame
            tf.child_frame_id = io.base_frame
            tf.transform.translation.x = o.pose.pose.position.x
            tf.transform.translation.y = o.pose.pose.position.y
            tf.transform.rotation = o.pose.pose.orientation
            tfs.append(tf)
            j = r.get('joints')
            if j and j.get('names'):
                js = JointState()
                js.header.stamp = st
                js.name = list(j['names'])
                js.position = [float(v) for v in j['positions']]
                io.joints.publish(js)
        if tfs:
            self.pub_tf.publish(TFMessage(transforms=tfs))
        # A new body's static transforms go out after its first odom -> base transform. The other way round, a URDF joint
        # base_footprint -> base_link would move base_link under a frame that is not yet connected to the map.
        if self.pending_static is not None:
            self.pub_tf_static.publish(self.pending_static)
            self.pending_static = None
        # Scans go out one state message late, after the TF for their stamp has already been sent. Nav2's
        # costmaps (tf2_ros::MessageFilter) can then transform each scan at once instead of queueing a request
        # with a sim-time timeout; those requests racing the /tf + /clock updates can leave a node's TF buffer
        # stuck on an old robot pose (stale footprint, "Failed to make progress", extrapolation errors).
        scans, self.pending_scans = self.pending_scans, (st, m.get('scans') or [])
        if scans:
            self._scans(robots, *scans)
        # Point clouds and images that arrived since the previous state message: also after their TF.
        bins, self.pending_bin = self.pending_bin, []
        for header, payload in bins:
            try:
                self._binary(robots, header, payload)
            except Exception as e:
                self.get_logger().warn(f'Sensor data not published: {e}', throttle_duration_sec=10.0)
        self._humans(m.get('humans', []), st)

    def _sensor(self, robots, robot_id, sensor_id, kind):
        """The RobotIO and sensor config for a measurement, or (None, None)."""
        io = robots.get(robot_id)
        if io is None:
            return None, None
        if sensor_id is None:   # a page from before sensors existed: its one scan
            sensor_id = next((k for k, s in io.sensors.items() if s['type'] == kind), None)
        s = io.sensors.get(sensor_id)
        return (io, s) if s is not None and s['type'] == kind else (None, None)

    def _scans(self, robots, st, scans):
        for s in scans:
            io, cfg = self._sensor(robots, s['id'], s.get('sensor'), 'lidar2d')
            if io is None:
                continue
            ranges = s['ranges']
            n = len(ranges)
            if not n:
                continue
            ls = LaserScan()
            ls.header.stamp = stamp(float(s['t']) + self.t_offset) if 't' in s else st
            ls.header.frame_id = io.frame(cfg['frame'])
            # Angles as measured by the page (sensors.js scan2d); older pages sent a full circle from -pi.
            ls.angle_increment = float(s.get('angle_increment', 2.0 * math.pi / n))
            ls.angle_min = float(s.get('angle_min', -math.pi))
            ls.angle_max = ls.angle_min + ls.angle_increment * (n - 1)
            ls.scan_time = 1.0 / float(cfg.get('rate') or 10)
            ls.time_increment = 0.0 if cfg.get('merged') else ls.scan_time / n   # a merged scan is not one sweep
            ls.range_min = float(s.get('range_min', cfg.get('range_min', 0.05)))
            ls.range_max = float(s.get('range_max', s.get('rmax', cfg.get('range_max', 12.0))))
            # null: no return (inf). Negative: unknown, a direction no lidar of a merged scan can see (NaN, see REP-117).
            ls.ranges = array.array('f', [float('inf') if v is None else float('nan') if v < 0 else float(v) for v in ranges])
            io.pubs[cfg['id']]['scan'].publish(ls)

    def _on_binary(self, ws, data):
        """A binary message from the page (ros.js sendBinary): [uint32 header length][JSON header][pad to 4][payload].
        Queued, and published after the next state message's TF (see _state)."""
        if ws is not self.source or len(data) < 4:
            return
        n = int.from_bytes(data[:4], 'little')
        header = json.loads(data[4:4 + n].decode('utf-8'))
        self.pending_bin.append((header, memoryview(data)[(4 + n + 3) & ~3:]))
        if len(self.pending_bin) > 40:   # nothing is draining it (no state messages): keep the newest
            del self.pending_bin[:-40]

    def _binary(self, robots, h, payload):
        st = stamp(float(h.get('t', 0)) + self.t_offset)
        if h.get('op') == 'points':
            io, cfg = self._sensor(robots, h.get('robot'), h.get('sensor'), 'lidar3d')
            if io is None:
                return
            pc = PointCloud2()
            pc.header.stamp, pc.header.frame_id = st, io.frame(cfg['frame'])
            pc.height, pc.width = 1, len(payload) // 12
            pc.fields = [PointField(name=k, offset=4 * i, datatype=PointField.FLOAT32, count=1) for i, k in enumerate('xyz')]
            pc.is_bigendian, pc.point_step, pc.row_step, pc.is_dense = False, 12, 12 * pc.width, True
            pc.data = u8(payload)
            io.pubs[cfg['id']]['points'].publish(pc)
        elif h.get('op') == 'image':
            io = robots.get(h.get('robot'))
            cfg = io.sensors.get(h.get('sensor')) if io else None
            if cfg is None or cfg['type'] not in ('camera', 'rgbd'):
                return
            pub_img, pub_info, pub_jpeg = io.pubs[cfg['id']][h.get('stream', 'image')]
            frame = io.frame(cfg.get('optical') or cfg['frame'])
            w, ht, enc = int(h['width']), int(h['height']), h.get('encoding', 'rgb8')
            if enc == 'jpeg':
                if pub_jpeg is None:
                    return
                # "format" as image_transport's compressed plugin writes it: the encoding of the image it stands for,
                # then what the JPEG holds.
                img, pub_img = CompressedImage(), pub_jpeg
                img.format = 'rgb8; jpeg compressed bgr8'
            else:
                img = Image()
                img.height, img.width, img.encoding, img.is_bigendian = ht, w, enc, 0
                img.step = w * (4 if enc == '32FC1' else 3)
            img.header.stamp, img.header.frame_id = st, frame
            img.data = u8(payload)
            pub_img.publish(img)
            if not h.get('info', True):   # this frame's camera info went out with its raw image
                return
            info = CameraInfo()
            info.header = img.header
            info.height, info.width, info.distortion_model = ht, w, 'plumb_bob'
            fx, fy, cx, cy = (float(cfg[k]) for k in ('fx', 'fy', 'cx', 'cy'))
            info.d = [0.0] * 5
            info.k = [fx, 0.0, cx, 0.0, fy, cy, 0.0, 0.0, 1.0]
            info.r = [1.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 1.0]
            info.p = [fx, 0.0, cx, 0.0, 0.0, fy, cy, 0.0, 0.0, 0.0, 1.0, 0.0]
            pub_info.publish(info)

    # People for ROS: RViz markers (a cylinder, the id, and a velocity arrow when walking), a PoseArray, and a JSON list.
    # Every message first deletes all markers, so people who left disappear.
    def _humans(self, humans, st):
        ma = MarkerArray()
        clear = Marker()
        clear.header.frame_id = self.map_frame
        clear.header.stamp = st
        clear.action = Marker.DELETEALL
        ma.markers.append(clear)
        pa = PoseArray()
        pa.header.frame_id = self.map_frame
        pa.header.stamp = st
        out = []
        for k, (hid, x, y, th, vx, vy, gid) in enumerate(humans):
            body = Marker()
            body.header.frame_id = self.map_frame
            body.header.stamp = st
            body.ns = 'humans'
            body.id = k
            body.type = Marker.CYLINDER
            body.action = Marker.ADD
            body.pose.position.x = float(x)
            body.pose.position.y = float(y)
            body.pose.position.z = 0.85
            body.pose.orientation.w = 1.0
            body.scale.x = body.scale.y = 0.45
            body.scale.z = 1.7
            body.color.r, body.color.g, body.color.b, body.color.a = 0.23, 0.82, 0.77, 0.85
            ma.markers.append(body)
            label = Marker()
            label.header = body.header
            label.ns = 'human_ids'
            label.id = k
            label.type = Marker.TEXT_VIEW_FACING
            label.action = Marker.ADD
            label.pose.position.x = float(x)
            label.pose.position.y = float(y)
            label.pose.position.z = 2.0
            label.pose.orientation.w = 1.0
            label.scale.z = 0.28
            label.color.r = label.color.g = label.color.b = label.color.a = 1.0
            label.text = str(hid)
            ma.markers.append(label)
            speed = math.hypot(vx, vy)
            if speed > 0.1:
                arrow = Marker()
                arrow.header = body.header
                arrow.ns = 'human_velocity'
                arrow.id = k
                arrow.type = Marker.ARROW
                arrow.action = Marker.ADD
                arrow.pose.position.x = float(x)
                arrow.pose.position.y = float(y)
                arrow.pose.position.z = 0.05
                set_yaw(arrow.pose.orientation, math.atan2(vy, vx))
                arrow.scale.x = float(speed)
                arrow.scale.y = arrow.scale.z = 0.08
                arrow.color.r, arrow.color.g, arrow.color.b, arrow.color.a = 1.0, 0.62, 0.26, 0.9
                ma.markers.append(arrow)
            p = Pose()
            p.position.x = float(x)
            p.position.y = float(y)
            set_yaw(p.orientation, float(th))
            pa.poses.append(p)
            out.append({'id': hid, 'x': x, 'y': y, 'yaw': th, 'vx': vx, 'vy': vy, 'group': gid})
        self.pub_markers.publish(ma)
        self.pub_poses.publish(pa)
        self.pub_humans.publish(String(data=json.dumps({'t': self.last_t, 'humans': out})))

    # Goals of robots driven from ROS, published once per new goal on <ns>/sim_goal for goal_sender to forward to Nav2.
    def _goals(self, m):
        with self.lock:
            robots = dict(self.robots)
        for g in m.get('goals', []):
            io = robots.get(g['id'])
            if io is None:
                continue
            # (fixed: the heading was asked for with the goal, so the same point with another heading is a new goal)
            key = (round(g['x'], 2), round(g['y'], 2)) + ((round(float(g.get('th', 0.0)), 3),) if g.get('fixed') else ())
            if key == io.last_goal:
                continue
            io.last_goal = key
            ps = PoseStamped()
            ps.header.frame_id = self.map_frame
            ps.header.stamp = stamp(max(0.0, self.last_t))
            ps.pose.position.x = float(g['x'])
            ps.pose.position.y = float(g['y'])
            set_yaw(ps.pose.orientation, float(g.get('th', 0.0)))
            io.goal.publish(ps)

    # ---------------------------------------------------------------- from ROS
    # /sim/control "command [value]" is passed to the page as is (play, pause, reset, speed <x>, load <key>, seed <n>,
    # door <id> open|close|toggle|partial|<0 to 1>|<n>%, lift <id> <level>|open|close). "pose_robot <id>|auto|none" is for
    # the bridge itself: which robot is on /robot_pose.
    def _on_control(self, msg):
        parts = msg.data.strip().split(None, 1)
        if not parts:
            return
        if parts[0] == 'pose_robot':
            self.select_pose(parts[1] if len(parts) > 1 else 'none')
            return
        self.to_browser({'op': 'control', 'cmd': parts[0], 'value': parts[1] if len(parts) > 1 else None})

    # A URDF on /robot_description: kept (for pages that connect later) and sent to the page as a robot body.
    def _on_description(self, msg):
        self.description = msg.data
        self.get_logger().info('Received /robot_description; sending it to the simulator as a robot body')
        self.to_browser({'op': 'urdf', 'xml': msg.data, 'http_port': self.http_port})

    def _on_scenario(self, msg):
        try:
            json.loads(msg.data)
        except ValueError as e:
            self.get_logger().error(f'/sim/scenario is not valid JSON: {e}')
            return
        self.to_browser({'op': 'scenario', 'json': msg.data})


def main(args=None):
    rclpy.init(args=args)
    node = CohuroBridge()
    try:
        rclpy.spin(node)
    except (KeyboardInterrupt, ExternalShutdownException):   # Ctrl-C, and the SIGINT ros2 launch sends
        pass
    finally:
        node.destroy_node()
        rclpy.try_shutdown()


if __name__ == '__main__':
    main()
