#!/usr/bin/env python3
"""Move a character exported by blender_people.py onto the Universal Animation Library's skeleton.

    python3 fit_skeleton.py <character.glb> <ual_skeleton.glb> <out.glb>

The animation library's clips are local bone rotations relative to this skeleton's rest pose (a T-pose
with particular bone axes). For them to play on a character, its skeleton must have the same rest rotations and
its mesh must be bound in that same T-pose. This script

  1. poses the character's limbs into the T-pose: arms, hands, fingers and legs are swung onto the library's
     directions, top down (the hands also rolled so the palm faces the same way); spine, neck, collarbones and feet
     keep their natural shape,
  2. stands the character on the floor,
  3. rebuilds the skeleton with the library's rest rotations and the character's own bone lengths, with inverse
     bind matrices that take the mesh, still as modelled, into that T-pose at rest. The clips then deform the
     modelled mesh in one skinning step.

Bone names become the library's (Root -> root, head -> Head). Everything else in the file (meshes, materials,
textures) is kept.
"""
import json
import struct
import sys

import numpy as np

# Bones swung onto the library's directions (bone -> the child it points at): the limbs, which differ between
# MakeHuman's A-pose and the T-pose. The spine, neck, collarbones and feet keep the character's own natural shape;
# straightening them to the library's would bend the torso back and push the head forward.
ALIGN = {}
for s in 'lr':
    ALIGN.update({f'upperarm_{s}': f'lowerarm_{s}', f'lowerarm_{s}': f'hand_{s}', f'hand_{s}': f'middle_01_{s}',
                  f'thigh_{s}': f'calf_{s}', f'calf_{s}': f'foot_{s}'})
    for f in ('index', 'middle', 'ring', 'pinky', 'thumb'):
        ALIGN.update({f'{f}_01_{s}': f'{f}_02_{s}', f'{f}_02_{s}': f'{f}_03_{s}'})
RENAME = {'Root': 'root', 'head': 'Head'}


# ---------- glb i/o
def load(path):
    d = open(path, 'rb').read()
    """Read a GLB: (glTF JSON, binary chunk as a bytearray)."""
    n = struct.unpack('<I', d[12:16])[0]
    j = json.loads(d[20:20 + n])
    o = 20 + n
    bn = struct.unpack('<I', d[o:o + 4])[0]
    return j, bytearray(d[o + 8:o + 8 + bn])


def compact(j, binary):
    """Keep only the buffer views something still points at."""
    used = sorted({a['bufferView'] for a in j['accessors'] if 'bufferView' in a} | {im['bufferView'] for im in j.get('images', []) if 'bufferView' in im})
    out, remap = bytearray(), {}
    for old in used:
        v = j['bufferViews'][old]
        while len(out) % 4:
            out.append(0)
        o = v.get('byteOffset', 0)
        chunk = binary[o:o + v['byteLength']]
        remap[old] = len(remap)
        v['byteOffset'] = len(out)
        out.extend(chunk)
    j['bufferViews'] = [j['bufferViews'][i] for i in used]
    for a in j['accessors'] + j.get('images', []):
        if 'bufferView' in a:
            a['bufferView'] = remap[a['bufferView']]
    return out


def save(path, j, binary):
    """Write a GLB (unused buffer views dropped first)."""
    binary = compact(j, binary)
    while len(binary) % 4:
        binary.append(0)
    j['buffers'] = [{'byteLength': len(binary)}]
    js = json.dumps(j, separators=(',', ':')).encode()
    js += b' ' * (-len(js) % 4)
    body = struct.pack('<II', len(js), 0x4E4F534A) + js + struct.pack('<II', len(binary), 0x004E4942) + bytes(binary)
    open(path, 'wb').write(struct.pack('<III', 0x46546C67, 2, 12 + len(body)) + body)


# glTF accessor component types and the number of components per element.
COMP = {5126: np.float32, 5123: np.uint16, 5121: np.uint8, 5125: np.uint32}
NCOMP = {'SCALAR': 1, 'VEC2': 2, 'VEC3': 3, 'VEC4': 4, 'MAT4': 16}


# The data of accessor ai as a float64 (count, components) array (normalised integers scaled to 0-1).
def read(j, binary, ai):
    a = j['accessors'][ai]
    v = j['bufferViews'][a['bufferView']]
    dt, k = COMP[a['componentType']], NCOMP[a['type']]
    size = np.dtype(dt).itemsize * k
    stride = v.get('byteStride', size)
    off = v.get('byteOffset', 0) + a.get('byteOffset', 0)
    raw = np.frombuffer(bytes(binary[off:off + stride * (a['count'] - 1) + size]), np.uint8)
    rows = np.lib.stride_tricks.as_strided(raw, (a['count'], size), (stride, 1))
    out = np.frombuffer(rows.copy().tobytes(), dt).reshape(a['count'], k).astype(np.float64)
    if a.get('normalized') and dt != np.float32:
        out /= np.iinfo(dt).max
    return out


def write(j, binary, ai, arr):
    """Point accessor ai at new float data appended to the buffer."""
    arr = np.ascontiguousarray(arr, np.float32)
    while len(binary) % 4:
        binary.append(0)
    j['bufferViews'].append({'buffer': 0, 'byteOffset': len(binary), 'byteLength': arr.nbytes})
    binary.extend(arr.tobytes())
    a = j['accessors'][ai]
    a.update(bufferView=len(j['bufferViews']) - 1, byteOffset=0, componentType=5126, count=len(arr))
    a.pop('normalized', None)
    if a['type'] == 'VEC3' and 'min' in a:
        a['min'], a['max'] = arr.min(0).tolist(), arr.max(0).tolist()


# ---------- math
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
        s = np.sqrt(t + 1) * 2
        q = [(m[2, 1] - m[1, 2]) / s, (m[0, 2] - m[2, 0]) / s, (m[1, 0] - m[0, 1]) / s, s / 4]
    else:
        i = int(np.argmax(np.diag(m)))
        a, b, c = i, (i + 1) % 3, (i + 2) % 3
        s = np.sqrt(1 + m[a, a] - m[b, b] - m[c, c]) * 2
        q = [0, 0, 0, (m[c, b] - m[b, c]) / s]
        q[a] = s / 4
        q[b] = (m[b, a] + m[a, b]) / s
        q[c] = (m[c, a] + m[a, c]) / s
    q = np.array(q)
    return q / np.linalg.norm(q)


# Local 4x4 transform of a glTF node (translation, rotation, scale).
def trs(node):
    m = np.eye(4)
    m[:3, :3] = qmat(node.get('rotation', [0, 0, 0, 1])) * np.array(node.get('scale', [1, 1, 1]))
    m[:3, 3] = node.get('translation', [0, 0, 0])
    return m


def swing(a, b):
    """Rotation matrix taking unit vector a onto unit vector b by the shortest arc."""
    a, b = a / np.linalg.norm(a), b / np.linalg.norm(b)
    v, c = np.cross(a, b), float(np.dot(a, b))
    if c < -0.999999:
        p = np.cross(a, [1, 0, 0])
        p = p if np.linalg.norm(p) > 1e-6 else np.cross(a, [0, 1, 0])
        p /= np.linalg.norm(p)
        return 2 * np.outer(p, p) - np.eye(3)
    vx = np.array([[0, -v[2], v[1]], [v[2], 0, -v[0]], [-v[1], v[0], 0]])
    return np.eye(3) + vx + vx @ vx / (1 + c)


def world(nodes, parents):
    """World 4x4 transform of every node, from its parents' (memoised)."""
    W = {}

    def get(i):
        if i not in W:
            W[i] = (get(parents[i]) if i in parents else np.eye(4)) @ trs(nodes[i])
        return W[i]
    for i in range(len(nodes)):
        get(i)
    return W


def main(src, lib, dst):
    """Fit the character in src onto the skeleton in lib and write it to dst (see the module docstring for the steps)."""
    j, binary = load(src)
    lj, _ = load(lib)
    nodes = j['nodes']
    parents = {c: i for i, n in enumerate(nodes) for c in n.get('children', [])}
    skin = j['skins'][0]
    joints = skin['joints']
    for i in joints:
        nodes[i]['name'] = RENAME.get(nodes[i]['name'], nodes[i]['name'])
    by = {nodes[i]['name']: i for i in joints}
    W0 = world(nodes, parents)

    # the library's rest pose: world rotations and joint positions
    ln = lj['nodes']
    lpar = {c: i for i, n in enumerate(ln) for c in n.get('children', [])}
    LW = world(ln, lpar)
    lby = {n['name']: i for i, n in enumerate(ln)}
    lpos = {k: LW[i][:3, 3] for k, i in lby.items()}
    lrot = {k: LW[i][:3, :3] for k, i in lby.items()}
    missing = [n for n in by if n not in lby]
    if missing:
        sys.exit(f'bones not in the animation library: {missing}')

    # 1. pose onto the library's directions, parents first
    def depth(i):
        return 0 if i not in parents else 1 + depth(parents[i])
    order = sorted(joints, key=depth)
    P = {i: W0[i].copy() for i in joints}           # posed world matrices
    for i in order:
        name = nodes[i]['name']
        p = parents.get(i)
        if p in P:  # follow the parent's change so far
            P[i] = P[p] @ np.linalg.inv(W0[p]) @ W0[i]
        child = ALIGN.get(name)
        if child in by:
            c = by[child]
            # the child's current position follows this bone's current pose
            cpos = (P[i] @ np.linalg.inv(W0[i]) @ W0[c])[:3, 3]
            R = swing(cpos - P[i][:3, 3], lpos[child] - lpos[name])
            if name.startswith('hand_'):  # roll about the hand so the palm faces the library's way
                s = name[-1]
                mine = {k: (P[i] @ np.linalg.inv(W0[i]) @ W0[by[k]])[:3, 3] for k in (f'index_01_{s}', f'pinky_01_{s}')}
                a = R @ (mine[f'pinky_01_{s}'] - mine[f'index_01_{s}'])
                b = lpos[f'pinky_01_{s}'] - lpos[f'index_01_{s}']
                ax = (lpos[child] - lpos[name]) / np.linalg.norm(lpos[child] - lpos[name])
                a, b = a - ax * a.dot(ax), b - ax * b.dot(ax)
                R = swing(a, b) @ R
            pivot = P[i][:3, 3].copy()
            P[i][:3, :3] = R @ P[i][:3, :3]
            P[i][:3, 3] = pivot
    # skinning matrices rest -> posed
    ibm = read(j, binary, skin['inverseBindMatrices']).reshape(-1, 4, 4).transpose(0, 2, 1)  # column-major
    S = np.stack([P[i] @ ibm[k] for k, i in enumerate(joints)])

    # 2. where the T-posed feet are, to stand the character on the floor
    floor = np.inf
    baked = []
    for n in nodes:
        if 'mesh' not in n:
            continue
        for prim in j['meshes'][n['mesh']]['primitives']:
            at = prim['attributes']
            pos, nor = read(j, binary, at['POSITION']), read(j, binary, at['NORMAL'])
            J, Wt = read(j, binary, at['JOINTS_0']).astype(int), read(j, binary, at['WEIGHTS_0'])
            Wt /= np.maximum(Wt.sum(1, keepdims=True), 1e-9)
            M = np.einsum('vk,vkab->vab', Wt, S[J])
            p = np.einsum('vab,vb->va', M[:, :3, :3], pos) + M[:, :3, 3]
            q = np.einsum('vab,vb->va', M[:, :3, :3], nor)
            q /= np.maximum(np.linalg.norm(q, axis=1, keepdims=True), 1e-9)
            floor = min(floor, p[:, 1].min())
            baked.append((at, p, q, pos))
    lift = np.array([0, -floor, 0])
    for at, p, q, pos in baked:  # the mesh itself stays as modelled (A-pose), only raised
        write(j, binary, at['POSITION'], pos + lift)

    # 3. the library's rest rotations, the character's joint positions
    for i in joints:
        P[i][:3, 3] += lift
    Wn = {}
    for i in order:
        name = nodes[i]['name']
        n = nodes[i]
        p = parents.get(i)
        rot = lrot[name]
        if p in Wn:
            local_r = lrot[nodes[p]['name']].T @ rot
            t = Wn[p][:3, :3].T @ (P[i][:3, 3] - Wn[p][:3, 3])
        else:  # top of the skeleton: at the floor origin, under an identity rig node
            local_r, t = rot, np.zeros(3)
        n['rotation'] = matq(local_r).tolist()
        n['translation'] = t.tolist()
        n.pop('scale', None)
        n.pop('matrix', None)
        m = np.eye(4)
        m[:3, :3] = rot
        m[:3, 3] = (Wn[p] @ np.append(t, 1))[:3] if p in Wn else t
        Wn[i] = m
    for i, n in enumerate(nodes):  # the rig node and meshes carry no transform
        if i not in by.values():
            for k in ('rotation', 'translation', 'scale', 'matrix'):
                n.pop(k, None)
    # Bind matrices: with the skeleton at rest (the T-pose) each vertex lands where step 1 put it, so the clips
    # deform the modelled mesh in one skinning step (baking the T-pose into the mesh and skinning that again
    # distorts shoulders and upper back).
    up, down = np.eye(4), np.eye(4)
    up[:3, 3], down[:3, 3] = lift, -lift
    inv = np.stack([np.linalg.inv(Wn[i]) @ up @ S[k] @ down for k, i in enumerate(joints)]).transpose(0, 2, 1).reshape(-1, 16)
    write(j, binary, skin['inverseBindMatrices'], inv)
    j['asset']['generator'] = 'socnav_sim fit_skeleton.py'
    save(dst, j, binary)
    hips = Wn[by['pelvis']][:3, 3]
    print(f'{dst}: pelvis at {hips[1]:.3f} m, top {max(p[:, 1].max() for _, p, _, _ in baked) + lift[1]:.3f} m')


if __name__ == '__main__':
    main(*sys.argv[1:4])
