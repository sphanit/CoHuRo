"""Copy the skeleton and a few clips out of the Universal Animation Library GLB into a small GLB without the mesh.

    python3 trim_ual.py UAL1_Standard.glb out.glb Idle_Loop=idle,Walk_Loop=walk:0.975,...

Each entry is Clip[=new name][:ground speed in m/s]; the speed goes into the animation's extras ({"speed": ...}).
Speeds are the library's own, from its root-motion version (UAL1_Standard_RM.glb: root travel / duration).
Constant channels are reduced to a single key."""
import json, struct, sys
import numpy as np
# Arguments: input GLB, output GLB, and the comma-separated clip list (spec: clip name -> (new name, speed)).
src, dst = sys.argv[1], sys.argv[2]
spec = {}
for e in sys.argv[3].split(','):
    e, _, speed = e.partition(':')
    name, _, new = e.partition('=')
    spec[name] = (new or name, float(speed) if speed else 0.0)
keep = list(spec)
# GLB layout: 12-byte header, then a JSON chunk (length, type, data) and a binary chunk (length, type, data).
d = open(src, 'rb').read()
n = struct.unpack('<I', d[12:16])[0]
j = json.loads(d[20:20+n])
bo = 20 + n
bn = struct.unpack('<I', d[bo:bo+4])[0]
BIN = d[bo+8:bo+8+bn]
# read(ai): the float data of accessor ai as an (count, components) array, honouring the buffer view's stride.
NC = {'SCALAR': 1, 'VEC3': 3, 'VEC4': 4}
def read(ai):
    a = j['accessors'][ai]; v = j['bufferViews'][a['bufferView']]
    assert a['componentType'] == 5126 and not a.get('normalized')
    k = NC[a['type']]; st = v.get('byteStride', 4 * k)
    off = v.get('byteOffset', 0) + a.get('byteOffset', 0)
    raw = np.frombuffer(BIN, dtype=np.uint8, count=st * (a['count'] - 1) + 4 * k, offset=off)
    return np.lib.stride_tricks.as_strided(np.frombuffer(raw.tobytes(), np.float32), (a['count'], k), (st, 4)).copy()
# add(arr, type): append float data to the output buffer and return the index of a new accessor for it.
out_bin = bytearray(); views = []; accs = []
def add(arr, typ):
    arr = np.ascontiguousarray(arr, np.float32)
    while len(out_bin) % 4: out_bin.append(0)
    views.append({'buffer': 0, 'byteOffset': len(out_bin), 'byteLength': arr.nbytes}); out_bin.extend(arr.tobytes())
    a = {'bufferView': len(views) - 1, 'componentType': 5126, 'count': len(arr), 'type': typ}
    if typ == 'SCALAR': a['min'] = [float(arr.min())]; a['max'] = [float(arr.max())]
    accs.append(a); return len(accs) - 1
# nodes: everything but the mesh node; indices shift by one after it
mesh_nodes = [i for i, nd in enumerate(j['nodes']) if 'mesh' in nd]
remap = {}; nodes = []
for i, nd in enumerate(j['nodes']):
    if i in mesh_nodes: continue
    remap[i] = len(nodes); nodes.append(nd)
for nd in nodes:
    nd.pop('skin', None)
    if 'children' in nd: nd['children'] = [remap[c] for c in nd['children'] if c in remap]
    if 'scale' in nd and all(abs(s - 1) < 1e-6 for s in nd['scale']): del nd['scale']
# Copy the chosen clips: every channel on a kept node, with its keys re-packed (constant channels as one key).
anims = []
for a in j['animations']:
    if a['name'] not in keep: continue
    samplers, channels = [], []
    for ch in a['channels']:
        if ch['target']['node'] not in remap: continue
        s = a['samplers'][ch['sampler']]; t = read(s['input']); v = read(s['output'])
        typ = 'VEC4' if ch['target']['path'] == 'rotation' else 'VEC3'
        if np.abs(v - v[0]).max() < 1e-5: t, v = t[:1], v[:1]
        samplers.append({'input': add(t.ravel(), 'SCALAR'), 'output': add(v, typ), 'interpolation': s.get('interpolation', 'LINEAR')})
        channels.append({'sampler': len(samplers) - 1, 'target': {'node': remap[ch['target']['node']], 'path': ch['target']['path']}})
    new, speed = spec[a['name']]
    anims.append({'name': new, 'samplers': samplers, 'channels': channels, 'extras': {'speed': speed, 'source': 'UAL ' + a['name']}})
missing = set(keep) - {a['extras']['source'][4:] for a in anims}
if missing: sys.exit(f'missing clips: {missing}')
scene = {'nodes': [remap[i] for i in j['scenes'][j.get('scene', 0)]['nodes'] if i in remap]}
while len(out_bin) % 4: out_bin.append(0)
# Write the GLB: header (magic 'glTF', version 2, total length), JSON chunk padded with spaces, binary chunk.
g = {'asset': {'version': '2.0', 'generator': 'socnav_sim trim_ual.py',
               'copyright': 'Universal Animation Library by Quaternius, CC0 1.0 (https://quaternius.com)'},
     'scene': 0, 'scenes': [scene], 'nodes': nodes, 'animations': anims,
     'accessors': accs, 'bufferViews': views, 'buffers': [{'byteLength': len(out_bin)}]}
js = json.dumps(g, separators=(',', ':')).encode()
js += b' ' * (-len(js) % 4)
body = struct.pack('<II', len(js), 0x4E4F534A) + js + struct.pack('<II', len(out_bin), 0x004E4942) + bytes(out_bin)
open(dst, 'wb').write(struct.pack('<III', 0x46546C67, 2, 12 + len(body)) + body)
print(dst, 12 + len(body), 'bytes,', len(anims), 'clips')
