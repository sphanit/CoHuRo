#!/usr/bin/env python3
"""Author the pedestrians' standing, talking, jogging and running clips on the animation library's skeleton.

    python3 make_clips.py <ual_skeleton.glb> <out.glb>

Written for this project; no motion capture. Each clip is built the way an animator would key it:

  - the feet follow explicit paths on the floor (planted, rolling from heel to toe, swinging through), and each leg
    reaches its foot with two-bone inverse kinematics, so a planted foot stays put when the clip plays in place at
    its ground speed;
  - the hips move (height, sway, twist, tilt) and the spine, head and arms are keyed as joint angles relative to the
    body: counter-rotating chest, steady head, arms swinging against the legs with bent elbows;
  - fingers rest in the library idle's curl (half of it while standing).

Every bone's world rotation is a change from the skeleton's T-pose applied to that bone's rest rotation, then
turned into a local rotation; limbs are posed by direction and elbow/knee hinge so the twist stays anatomical.
Clips loop exactly; each animation's extras carry {"speed": ground speed m/s for this skeleton's size}.
"""
import json
import math
import struct
import sys

import numpy as np

TAU = 2 * math.pi
D = math.pi / 180


# ---------------- small math
def rot(axis, deg):
    """Rotation matrix of deg degrees about axis (Rodrigues' formula)."""
    x, y, z = np.asarray(axis, float) / np.linalg.norm(axis)
    c, s = math.cos(deg * D), math.sin(deg * D)
    C = 1 - c
    return np.array([[c + x * x * C, x * y * C - z * s, x * z * C + y * s],
                     [y * x * C + z * s, c + y * y * C, y * z * C - x * s],
                     [z * x * C - y * s, z * y * C + x * s, c + z * z * C]])


X, Y, Z = np.eye(3)


def ypr(yaw=0.0, pitch=0.0, roll=0.0):
    """Body-frame rotation: yaw about up (+ = to the person's left), pitch about the left axis (+ = lean forward),
    roll about the forward axis (+ = left side up)."""
    return rot(Y, yaw) @ rot(X, pitch) @ rot(Z, -roll)


def qmat(q):
    """Rotation matrix of quaternion q = (x, y, z, w)."""
    x, y, z, w = q
    return np.array([[1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w)],
                     [2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w)],
                     [2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y)]])


def matq(m):
    """Unit quaternion (x, y, z, w) of rotation matrix m."""
    t = np.trace(m)
    if t > 0:
        s = math.sqrt(t + 1) * 2
        q = [(m[2, 1] - m[1, 2]) / s, (m[0, 2] - m[2, 0]) / s, (m[1, 0] - m[0, 1]) / s, s / 4]
    else:
        i = int(np.argmax(np.diag(m)))
        a, b, c = i, (i + 1) % 3, (i + 2) % 3
        s = math.sqrt(max(1e-12, 1 + m[a, a] - m[b, b] - m[c, c])) * 2
        q = [0.0, 0.0, 0.0, (m[c, b] - m[b, c]) / s]
        q[a], q[b], q[c] = s / 4, (m[b, a] + m[a, b]) / s, (m[c, a] + m[a, c]) / s
    q = np.array(q)
    return q / np.linalg.norm(q)


def frame(a, h):
    """Orthonormal frame [a, h', a x h'] with h' the part of h perpendicular to a."""
    a = a / np.linalg.norm(a)
    h = h - a * a.dot(h)
    h = h / np.linalg.norm(h)
    return np.stack([a, h, np.cross(a, h)], axis=1)


def wrap(p):
    """Wrap a phase into [0, 1)."""
    return p - math.floor(p)


def bump(p, c, w):
    """Smooth periodic bump centred on phase c, width w."""
    d = wrap(p - c + 0.5) - 0.5
    return math.exp(-d * d / (2 * w * w))


def smooth(t):
    """Smoothstep: 0 below 0, 1 above 1, an S-curve in between."""
    t = min(1.0, max(0.0, t))
    return t * t * (3 - 2 * t)


# ---------------- skeleton
def load_glb(path):
    """Read a GLB: (glTF JSON, binary chunk)."""
    d = open(path, 'rb').read()
    n = struct.unpack('<I', d[12:16])[0]
    j = json.loads(d[20:20 + n])
    o = 20 + n
    bn = struct.unpack('<I', d[o:o + 4])[0]
    return j, d[o + 8:o + 8 + bn]


# The animation library's skeleton at rest: world rotations R0 and positions P0 of every bone, local rest rotations,
# the idle clip's finger curl (kept in the new clips), and leg measurements for the foot IK.
class Skeleton:
    def __init__(self, path):
        j, b = load_glb(path)
        self.nodes = j['nodes']
        self.names = [n['name'] for n in self.nodes]
        self.idx = {n: i for i, n in enumerate(self.names)}
        self.par = {c: i for i, n in enumerate(self.nodes) for c in n.get('children', [])}
        depth = lambda i: 0 if i not in self.par else 1 + depth(self.par[i])
        self.order = sorted(range(len(self.nodes)), key=depth)
        W = {}
        for i in self.order:
            m = np.eye(4)
            m[:3, :3] = qmat(self.nodes[i].get('rotation', [0, 0, 0, 1]))
            m[:3, 3] = self.nodes[i].get('translation', [0, 0, 0])
            W[i] = (W[self.par[i]] if i in self.par else np.eye(4)) @ m
        self.R0 = {self.names[i]: W[i][:3, :3] for i in W}
        self.P0 = {self.names[i]: W[i][:3, 3] for i in W}
        self.rest = {self.names[i]: np.array(self.nodes[i].get('rotation', [0, 0, 0, 1]), float) for i in range(len(self.nodes))}
        self.curl = {}  # the library idle's finger curl
        for a in j.get('animations', []):
            if a['name'] == 'Idle_Loop':
                for ch in a['channels']:
                    nm = self.names[ch['target']['node']]
                    if ch['target']['path'] == 'rotation' and any(f in nm for f in ('thumb', 'index', 'middle', 'ring', 'pinky')):
                        acc = j['accessors'][a['samplers'][ch['sampler']]['output']]
                        v = j['bufferViews'][acc['bufferView']]
                        self.curl[nm] = np.frombuffer(b, np.float32, 4, v.get('byteOffset', 0) + acc.get('byteOffset', 0)).astype(float)
        P = self.P0
        self.thigh = np.linalg.norm(P['calf_l'] - P['thigh_l'])
        self.shin = np.linalg.norm(P['foot_l'] - P['calf_l'])
        self.ankle_h = P['foot_l'][1]
        self.ball_off = P['ball_l'] - P['foot_l']              # ankle -> ball of the foot (rest)
        self.heel_off = np.array([0, -self.ankle_h, -0.06])    # ankle -> heel, on the floor


def slerp(a, b, t):
    """Spherical interpolation between unit quaternions a and b (normalised lerp when they are nearly equal)."""
    if np.dot(a, b) < 0:
        b = -b
    d = min(1.0, float(np.dot(a, b)))
    if d > 0.9995:
        r = a + t * (b - a)
        return r / np.linalg.norm(r)
    th = math.acos(d)
    return (math.sin((1 - t) * th) * a + math.sin(t * th) * b) / math.sin(th)


# ---------------- posing
def two_bone(hip, target, a, b, pole):
    """Knee/elbow position for a chain hip -> knee -> target with lengths a, b, bending towards `pole`."""
    d = target - hip
    L = np.linalg.norm(d)
    L = min(L, (a + b) * 0.9999)
    u = d / np.linalg.norm(d)
    x = (a * a - b * b + L * L) / (2 * L)
    r = math.sqrt(max(0.0, a * a - x * x))
    p = pole - u * u.dot(pole)
    p /= np.linalg.norm(p)
    return hip + u * x + p * r, hip + u * L


def pose_frame(sk, body):
    """World rotations of every bone for one frame. body: dict with
    pelvis_pos, pelvis (3x3), spine [3 x 3x3 local deltas], neck, head (3x3 local deltas),
    feet {'l'/'r': (ankle_pos, foot_rot 3x3, toe_deg)}, arms {'l'/'r': (upper_dir_body, fore_dir_body, wrist_deg, clav 3x3)},
    curl (0..1)."""
    W = {}
    Rp = body['pelvis']
    W['pelvis'] = Rp @ sk.R0['pelvis']
    chain, Rc = ['spine_01', 'spine_02', 'spine_03'], Rp
    for nm, Rl in zip(chain, body['spine']):
        Rc = Rc @ Rl
        W[nm] = Rc @ sk.R0[nm]
    Rt = Rc                                   # thorax
    Rn = Rt @ body['neck']
    W['neck_01'] = Rn @ sk.R0['neck_01']
    W['Head'] = Rn @ body['head'] @ sk.R0['Head']
    pp = body['pelvis_pos']
    for s, sg in (('l', 1), ('r', -1)):
        # leg: two-bone IK to the ankle, knee towards the front of the body (a little outwards)
        hip = pp + Rp @ (sk.P0['thigh_' + s] - sk.P0['pelvis'])
        ankle, Rf, toe = body['feet'][s]
        pole = Rp @ np.array([sg * 0.1, 0.0, 1.0])
        knee, ank = two_bone(hip, ankle, sk.thigh, sk.shin, pole)
        lat = Rp @ X
        for nm, a, f in (('thigh_' + s, knee - hip, ank - knee), ('calf_' + s, ank - knee, ank - knee)):
            h = np.cross(knee - hip, ank - knee)
            h = h / np.linalg.norm(h) if np.linalg.norm(h) > 1e-6 * sk.thigh * sk.shin else lat
            if h.dot(lat) < 0:
                h = -h
            W[nm] = frame(a, h) @ frame(-Y, X).T @ sk.R0[nm]
        W['foot_' + s] = Rf @ sk.R0['foot_' + s]
        W['ball_' + s] = Rf @ rot(X, -toe) @ sk.R0['ball_' + s]
        # arm: upper arm and forearm by direction (in the thorax frame), elbow hinge from the bend
        ua_dir, fa_dir, wrist, Rcl = body['arms'][s]
        W['clavicle_' + s] = Rt @ Rcl @ sk.R0['clavicle_' + s]
        a, f = Rt @ ua_dir, Rt @ fa_dir
        h = -sg * np.cross(a, f)
        if np.linalg.norm(h) < 1e-4:
            h = Rt @ (sg * X)
        a0, h0 = np.array([sg, 0.0, 0.0]), Y
        Rua = frame(a, h) @ frame(a0, h0).T
        Rfa = frame(f, h) @ frame(a0, h0).T
        W['upperarm_' + s] = Rua @ sk.R0['upperarm_' + s]
        W['lowerarm_' + s] = Rfa @ sk.R0['lowerarm_' + s]
        W['hand_' + s] = rot(h, -sg * wrist) @ Rfa @ sk.R0['hand_' + s]
    # local rotations; unposed bones (fingers, leaves) keep their rest, fingers curled
    L = {}
    for i in sk.order:
        nm = sk.names[i]
        par = sk.names[sk.par[i]] if i in sk.par else None
        if nm in W:
            Wp = W.get(par)
            if Wp is None:
                Wp = sk.R0[par] if par else np.eye(3)
            L[nm] = matq(Wp.T @ W[nm])
        else:
            q = sk.rest[nm]
            if nm in sk.curl:
                q = slerp(q, sk.curl[nm], body['curl'])
            L[nm] = q
            Wp = W.get(par, sk.R0[par] if par else np.eye(3))
            W[nm] = Wp @ qmat(q)
    return L


# ---------------- feet
def stance_foot(sk, ref, phi, toe_out):
    """Ankle position and foot rotation of a planted foot. ref: where the ankle is when the foot is flat; phi: pitch
    (+ = toes up, rolling on the heel; - = heel up, rolling on the ball), toe_out: yaw outwards (deg, signed).
    Heel and ball stay where they are on the floor when the foot is flat, so the roll never slides."""
    Ryaw = rot(Y, toe_out)
    Rf = Ryaw @ rot(X, -phi)
    off = Ryaw @ (sk.heel_off if phi >= 0 else sk.ball_off)
    return ref + off - Rf @ (sk.heel_off if phi >= 0 else sk.ball_off), Rf


# ---------------- clips
def idle(sk, t, T):
    """Relaxed standing, weight moving slowly from one leg to the other, breathing, glancing around."""
    p = t / T
    w = TAU * p
    shift = math.tanh(2.5 * math.sin(w)) / math.tanh(2.5)        # -1 .. 1, lingering on each leg (+ = on the left)
    pelvis_pos = sk.P0['pelvis'] + np.array([0.028 * shift, -0.014 - 0.006 * abs(shift), 0.004 * math.sin(2 * w)])
    roll = 2.2 * shift                                             # hip drops on the relaxed side
    pelvis = ypr(yaw=2.5 * math.sin(w + 0.9), pitch=1.0, roll=roll)
    breath = math.sin(TAU * 3 * p)                                  # three breaths per loop
    spine = [ypr(roll=-0.4 * roll, pitch=-0.6), ypr(roll=-0.35 * roll, pitch=0.6 * breath),
             ypr(roll=-0.3 * roll, yaw=-1.2 * math.sin(w + 0.9), pitch=0.8 * breath - 0.6)]
    look = 9 * math.sin(w + 2.0) + 14 * bump(p, 0.62, 0.05) - 10 * bump(p, 0.2, 0.04)
    neck = ypr(yaw=0.4 * look, pitch=2.0, roll=-0.2 * roll)
    head = ypr(yaw=0.6 * look, pitch=1.5 + 1.5 * math.sin(TAU * 2 * p + 1), roll=-0.2 * roll)
    feet = {}
    for s, sg in (('l', 1), ('r', -1)):
        ref = np.array([sg * 0.11, sk.ankle_h, -0.03 + (0.025 if s == 'r' else 0.0)])
        feet[s] = (*stance_foot(sk, ref, 0.0, sg * 9), 0.0)
    arms = {}
    for s, sg in (('l', 1), ('r', -1)):
        sway = 1.5 * math.sin(w + (0.5 if s == 'l' else 2.0)) + 0.6 * breath
        ua = rot(X, -6 - sway) @ rot(Z, sg * 7) @ -Y              # hanging, a little forward and out
        fa = rot(X, -18 - 0.6 * sway) @ rot(Z, sg * 4) @ -Y       # elbow softly bent
        arms[s] = (ua, fa, 8.0, ypr(roll=sg * (-3 + 0.8 * breath)))
    return dict(pelvis_pos=pelvis_pos, pelvis=pelvis, spine=spine, neck=neck, head=head, feet=feet, arms=arms, curl=0.55)


def window(p, a, b, ramp=0.035):
    """1 between phases a and b, easing in and out over `ramp`; 0 elsewhere (0 at the loop's ends)."""
    return smooth((p - a) / ramp) * (1 - smooth((p - b) / ramp))


def talk(sk, t, T):
    """Standing in conversation: the idle's stance and weight shifts, with hand gestures in turn (right hand, both,
    left hand), beats on the words, and nods, small tilts and glances while listening."""
    b = idle(sk, t, T)
    p = t / T
    beat = math.sin(TAU * 30 * p)                                   # 2.5 Hz over the 12 s loop
    g = {'r': max(window(p, 0.10, 0.30), window(p, 0.46, 0.62)), 'l': max(window(p, 0.46, 0.62), window(p, 0.74, 0.88))}
    for s, sg in (('l', 1), ('r', -1)):
        e = g[s]
        if e <= 1e-4:
            continue
        ua0, fa0, wr0, cl0 = b['arms'][s]
        lift = 70 + 9 * beat * e + 6 * math.sin(TAU * 4 * p + sg)      # forearm raised to the front, beating
        ua1 = rot(X, -20 - 4 * beat * e) @ rot(Z, sg * 13) @ -Y
        fa1 = rot(Y, sg * 24) @ rot(X, -lift) @ -Y                      # forearm forward and a little out
        mix = lambda a, c: (a * (1 - e) + c * e) / np.linalg.norm(a * (1 - e) + c * e)
        b['arms'][s] = (mix(ua0, ua1), mix(fa0, fa1), wr0 * (1 - e) - 12 * e, cl0 @ ypr(roll=sg * 3 * e))
    speaking = max(g['l'], g['r'])
    b['curl'] = 0.55 * (1 - 0.6 * speaking)                            # hands open while gesturing
    nod = 7 * (bump(p, 0.36, 0.012) + bump(p, 0.40, 0.012) + bump(p, 0.93, 0.012) + bump(p, 0.97, 0.012))
    look = 8 * math.sin(TAU * p + 0.7) + 12 * bump(p, 0.68, 0.03) * (1 - speaking)
    tilt = 4 * bump(p, 0.38, 0.03) - 3 * bump(p, 0.95, 0.03)
    b['neck'] = ypr(yaw=0.4 * look, pitch=1.0 + 0.4 * nod + 1.5 * speaking * beat * 0.3)
    b['head'] = ypr(yaw=0.6 * look, pitch=1.0 + 0.6 * nod + 2 * speaking * beat * 0.3, roll=tilt)
    b['spine'][2] = b['spine'][2] @ ypr(pitch=2.0 * speaking, yaw=3 * (g['r'] - g['l']))   # turn into the gesture
    return b


def make_run(v, T, duty, lean, bob, drop, arm_swing, elbow, ahead, lift):
    """A running gait at ground speed v (m/s) with cycle T (s); duty: stance fraction per foot; ahead: how far in
    front of the hips the flat foot lands (m); drop: hips lowered from standing (m); bob: their rise and fall."""
    stance = duty * T
    travel = v * stance

    def clip(sk, t, _T):
        p = t / T
        feet = {}
        for s, off in (('l', 0.0), ('r', 0.5)):
            q = wrap(p - off)                       # 0 = touchdown of this foot
            sg = 1 if s == 'l' else -1
            x = sg * 0.085
            roll_phi = lambda u: 12 * (1 - smooth(u / 0.3)) - 38 * smooth((u - 0.45) / 0.55)   # heel strike, flat, push off
            toe_at = lambda u: 30 * smooth((u - 0.5) / 0.5)
            planted = lambda u: stance_foot(sk, np.array([x, sk.ankle_h, ahead - travel * u]), roll_phi(u), sg * 6)
            if q < duty:                            # stance: the foot rides back with the ground
                u = q / duty
                ankle, Rf = planted(u)
                toe = toe_at(u)
            else:                                   # swing: heel kicks up behind, knee drives through, foot reaches
                u = (q - duty) / (1 - duty)
                a0, _ = planted(1.0)
                a1, _ = planted(0.0)
                sz = smooth(u) ** 1.15
                zz = a0[2] + (a1[2] - a0[2]) * sz + 0.09 * math.sin(math.pi * smooth((u - 0.45) / 0.55))  # reach, then pull back
                yy = a0[1] + (a1[1] - a0[1]) * u + lift * math.sin(math.pi * u ** 0.6) ** 1.3 * (1 - 0.5 * u)   # heel up behind early
                phi = -38 + 50 * smooth(u / 0.92)
                toe = 30 * (1 - smooth(u / 0.3))
                Rf = rot(Y, sg * 6) @ rot(X, -phi)
                ankle = np.array([x, yy, zz])
            feet[s] = (ankle, Rf, toe)
        w = TAU * p
        # hips: lowest at mid-stance, highest in flight; twist and tilt with the legs
        mid = duty / 2
        dy = -bob * math.cos(TAU * 2 * (p - mid))
        pelvis_pos = sk.P0['pelvis'] + np.array([0.012 * math.sin(w), -drop + dy, 0.0])
        # hips turn so the swinging leg's side comes forward; the chest turns the other way
        pelvis = ypr(yaw=7 * math.cos(w - TAU * mid), pitch=lean * 0.5, roll=4 * math.sin(w))
        spine = [ypr(pitch=lean * 0.25, yaw=-4 * math.cos(w - TAU * mid), roll=-1.5 * math.sin(w)),
                 ypr(pitch=lean * 0.15, yaw=-5 * math.cos(w - TAU * mid), roll=-1.5 * math.sin(w)),
                 ypr(pitch=lean * 0.1 + 1.5 * math.cos(TAU * 2 * (p - mid)), yaw=-4 * math.cos(w - TAU * mid))]
        # head steady: undo the trunk's twist and most of its lean
        neck = ypr(yaw=3 * math.cos(w - TAU * mid), pitch=-lean * 0.5)
        head = ypr(yaw=3 * math.cos(w - TAU * mid), pitch=-lean * 0.35 - 2 * math.cos(TAU * 2 * (p - mid)))
        arms = {}
        for s, sg in (('l', 1), ('r', -1)):
            # the arm swings forward with the opposite leg
            sw = arm_swing * math.cos(w - TAU * mid + (0 if s == 'l' else math.pi) + math.pi)
            el = elbow + 12 * max(0.0, sw / arm_swing)
            ua = rot(X, -sw) @ rot(Z, sg * 10) @ -Y
            fa = rot(Y, -sg * 18 * max(0.0, sw) / arm_swing) @ rot(X, -sw - el) @ rot(Z, sg * 10) @ -Y   # hands come in across the front
            arms[s] = (ua, fa, 10.0, ypr(yaw=-sg * 0.08 * sw, roll=sg * -2))
        return dict(pelvis_pos=pelvis_pos, pelvis=pelvis, spine=spine, neck=neck, head=head, feet=feet, arms=arms, curl=1.0)
    return clip


CLIPS = {
    'idle': (idle, 10.0, 0.0),
    'talk': (talk, 12.0, 0.0),
    'run': (make_run(v=2.4, T=0.72, duty=0.33, lean=15, bob=0.02, drop=0.03, arm_swing=36, elbow=85, ahead=0.19, lift=0.46), 0.72, 2.4),
    'run_fast': (make_run(v=3.8, T=0.66, duty=0.27, lean=21, bob=0.025, drop=0.045, arm_swing=50, elbow=90, ahead=0.24, lift=0.62), 0.66, 3.8),
}
FPS = 30


def main(skel_path, out_path):
    """Sample every clip in CLIPS at FPS on the skeleton and write them, without a mesh, to out_path."""
    sk = Skeleton(skel_path)
    out_bin, views, accs, anims = bytearray(), [], [], []

    def add(arr, typ):
        arr = np.ascontiguousarray(arr, np.float32)
        while len(out_bin) % 4:
            out_bin.append(0)
        views.append({'buffer': 0, 'byteOffset': len(out_bin), 'byteLength': arr.nbytes})
        out_bin.extend(arr.tobytes())
        a = {'bufferView': len(views) - 1, 'componentType': 5126, 'count': len(arr), 'type': typ}
        if typ == 'SCALAR':
            a['min'], a['max'] = [float(arr.min())], [float(arr.max())]
        accs.append(a)
        return len(accs) - 1

    for name, (fn, T, speed) in CLIPS.items():
        n = round(T * FPS)
        times = np.arange(n + 1) * T / n
        frames = [fn(sk, t if k < n else 0.0, T) for k, t in enumerate(times)]   # last frame = first: exact loop
        poses = [pose_frame(sk, b) for b in frames]
        # check: a leg too short for its foot target leaves the foot behind (it would slip)
        short = 0.0
        for b in frames:
            for sd in 'lr':
                hip = b['pelvis_pos'] + b['pelvis'] @ (sk.P0['thigh_' + sd] - sk.P0['pelvis'])
                short = max(short, np.linalg.norm(b['feet'][sd][0] - hip) - (sk.thigh + sk.shin))
        ti = add(times, 'SCALAR')
        samplers, channels = [], []
        for i in sk.order:
            nm = sk.names[i]
            if not sk.nodes[i].get('children') and nm != 'Head':
                continue
            q = np.array([pp[nm] for pp in poses])
            for r in range(1, len(q)):
                if np.dot(q[r], q[r - 1]) < 0:
                    q[r] = -q[r]
            samplers.append({'input': ti, 'output': add(q, 'VEC4'), 'interpolation': 'LINEAR'})
            channels.append({'sampler': len(samplers) - 1, 'target': {'node': i, 'path': 'rotation'}})
        root_r = sk.R0[sk.names[sk.par[sk.idx['pelvis']]]]
        pos = np.array([root_r.T @ b['pelvis_pos'] for b in frames])
        samplers.append({'input': ti, 'output': add(pos, 'VEC3'), 'interpolation': 'LINEAR'})
        channels.append({'sampler': len(samplers) - 1, 'target': {'node': sk.idx['pelvis'], 'path': 'translation'}})
        anims.append({'name': name, 'samplers': samplers, 'channels': channels, 'extras': {'speed': speed, 'source': 'socnav_sim make_clips.py'}})
        print(f'{name:9s} {T:.2f} s, {speed:.2f} m/s, legs short of their feet by at most {max(0.0, short) * 100:.1f} cm')

    while len(out_bin) % 4:
        out_bin.append(0)
    g = {'asset': {'version': '2.0', 'generator': 'socnav_sim make_clips.py',
                   'copyright': 'Animation: SocNav Sim project. Skeleton: Universal Animation Library by Quaternius, CC0.'},
         'scene': 0, 'scenes': [{'nodes': [i for i in range(len(sk.nodes)) if i not in sk.par]}], 'nodes': sk.nodes,
         'animations': anims, 'accessors': accs, 'bufferViews': views, 'buffers': [{'byteLength': len(out_bin)}]}
    js = json.dumps(g, separators=(',', ':')).encode()
    js += b' ' * (-len(js) % 4)
    body = struct.pack('<II', len(js), 0x4E4F534A) + js + struct.pack('<II', len(out_bin), 0x004E4942) + bytes(out_bin)
    open(out_path, 'wb').write(struct.pack('<III', 0x46546C67, 2, 12 + len(body)) + body)
    print(out_path, 12 + len(body), 'bytes')


if __name__ == '__main__':
    main(sys.argv[1], sys.argv[2])
