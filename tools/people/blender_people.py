"""Generate the pedestrian characters in Blender with MPFB (MakeHuman for Blender).

Run by tools/people/build_people.sh, not by hand:

    blender --background --python blender_people.py -- <specs.json> <out_dir> [key ...]

For every spec it creates a MakeHuman body (macro sliders: gender, age, weight, muscle, height, ethnicity), puts on
skin, eyes, eyebrows, eyelashes, hair, clothes and shoes from the MakeHuman CC0 system assets, rigs it with MPFB's
"game_engine" skeleton (Unreal-style bone names, the same as the pedestrian skeleton's), bakes shape keys
and hidden-under-clothes masks into the meshes, replaces the MakeHuman materials with plain PBR materials on
downscaled textures (with normal maps, and ambient occlusion baked into the clothes), and exports <out_dir>/<key>.glb
in the rig's rest pose. fit_skeleton.py then moves each character onto the pedestrian skeleton. Every character
gets detailed eyes and textures baked with Cycles (detail_maps): ambient occlusion, the hair's colour on the scalp,
skin pores, creases and roughness. A spec with "hero": true also gets 2K textures and a subdivided body and clothes.
A spec can also repaint its textures ("edit", see edit_pixels: cover a printed logo, recolour clothes, tint hair or
irises), blend skins ("skin_mix") and set MakeHuman's detail sliders ("targets": [{"target": "nose-scale-horiz-incr",
"value": 0.5}, ...]). With "from" it takes its sliders and assets from a character saved by MPFB (Presets → Human save
files, human.<name>.json) or by MakeHuman 1.x (.mhm), see saved_character; the spec's own fields override them.
"""
import json
import os
import sys

import bpy
import numpy as np

from bl_ext.user_default.mpfb.services.humanservice import HumanService
from bl_ext.user_default.mpfb.services.locationservice import LocationService
from bl_ext.user_default.mpfb.services.objectservice import ObjectService
from bl_ext.user_default.mpfb.services.targetservice import TargetService

argv = sys.argv[sys.argv.index('--') + 1:]
SPECS, OUT, ONLY = argv[0], argv[1], set(argv[2:])
DATA = LocationService.get_user_data()
TEX = os.path.join(OUT, '_tex')
SKIN_BUMP = 0.3  # depth of the pores and creases (on a 2K skin texture)
# MakeHuman's brown iris is pure red and its green very bright: these eye colours are made from others, darkened
# where the texture is coloured (the iris; the white is dimmed a little for every eye)
EYE_COLOURS = {'brown': ('brownlight', [0.55, 0.48, 0.42]), 'green': ('green', [0.72, 0.7, 0.6])}
SCLERA = [0.92, 0.9, 0.88]
os.makedirs(TEX, exist_ok=True)


def mhmat(path):
    """The few fields of a MakeHuman material we use: diffuse texture (absolute path) and transparency."""
    out = {'diffuse': None, 'normal': None, 'ao': None, 'transparent': False, 'color': (1, 1, 1)}
    for line in open(path, encoding='utf-8', errors='replace'):
        k, _, v = line.strip().partition(' ')
        if k == 'diffuseTexture':
            out['diffuse'] = os.path.join(os.path.dirname(path), v.strip())
        elif k == 'normalmapTexture':
            out['normal'] = os.path.join(os.path.dirname(path), v.strip())
        elif k == 'aomapTexture':
            out['ao'] = os.path.join(os.path.dirname(path), v.strip())
        elif k == 'transparent':
            out['transparent'] = v.strip() == 'True'
        elif k == 'diffuseColor':
            out['color'] = tuple(float(x) for x in v.split()[:3])
    return out


def pixels(img):
    """An image's pixels as a (rows, columns, 4) array, the bottom row first."""
    w, h = img.size
    px = np.empty(w * h * 4, np.float32)
    img.pixels.foreach_get(px)
    return px.reshape(h, w, 4)


def islands(mask):
    """Label the connected regions of a mask (-1 outside them), on every second pixel and scaled back up."""
    m = mask[::2, ::2]
    h, w = m.shape
    big = h * w
    lab = np.where(m, np.arange(big).reshape(h, w), big)
    while True:
        n = lab.copy()
        np.minimum(n[1:], lab[:-1], out=n[1:])
        np.minimum(n[:-1], lab[1:], out=n[:-1])
        np.minimum(n[:, 1:], lab[:, :-1], out=n[:, 1:])
        np.minimum(n[:, :-1], lab[:, 1:], out=n[:, :-1])
        n[~m] = big
        n = np.append(n.ravel(), big)[n.ravel()].reshape(h, w)  # jump to the label's own label
        if np.array_equal(n, lab):
            break
        lab = n
    lab = np.where(lab == big, -1, lab).repeat(2, 0).repeat(2, 1)
    return lab[:mask.shape[0], :mask.shape[1]]


def edit_pixels(px, edit):
    """Repaint a texture as a spec's "edit" entry says. Coordinates are fractions of the texture, measured from its
    top-left corner as in an image viewer.
      patch: [[cx, cy, r, dx, dy], ...]  cover a disc (a printed logo) with the texture found (dx, dy) away from it
      recolor: [{"seeds": [[x, y], ...], "color": [r, g, b], "trim": [r, g, b]}, ...]  give the pieces of fabric
               (islands of the texture layout) under the seed points a new colour, keeping their shading; "trim"
               is for their warm-coloured parts (piping)
      tint: [r, g, b]  multiply the whole texture (hair colour)
      tint_colour: [r, g, b]  multiply only its coloured parts (an eye's iris, not the white)
      grey: f  turn the texture that far towards grey (hair turning grey or white, 0..1)
      mix: [[texture path, weight], ...]  blend in other textures of the same layout (another skin)"""
    h, w = px.shape[:2]
    u = (np.arange(w) + 0.5) / w
    v = 1 - (np.arange(h) + 0.5) / h  # from the top
    U, V = np.meshgrid(u, v)
    for path, wt in edit.get('mix', []):
        other = bpy.data.images.load(path)
        other.scale(w, h)
        px[..., :3] = (1 - wt) * px[..., :3] + wt * pixels(other)[..., :3]
        bpy.data.images.remove(other)
    for cx, cy, r, dx, dy in edit.get('patch', []):
        d = np.hypot(U - cx, V - cy)
        a = np.clip((r - d) / (0.2 * r), 0, 1)[..., None]
        sx = np.clip(((U + dx) * w).astype(int), 0, w - 1)
        sy = np.clip(((1 - (V + dy)) * h).astype(int), 0, h - 1)
        px[..., :3] = px[..., :3] * (1 - a) + px[sy, sx, :3] * a
    for rc in edit.get('recolor', []):
        rgb = px[..., :3]
        mx, mn = rgb.max(-1), rgb.min(-1)
        lab = islands((mx - mn) > 0.12 * np.maximum(mx, 1e-4))
        pick = {lab[min(int((1 - y) * h), h - 1), min(int(x * w), w - 1)] for x, y in rc['seeds']} - {-1}
        cloth = np.isin(lab, list(pick))
        warm = rgb[..., 0] > rgb[..., 2]
        lum = rgb @ np.array([0.3, 0.59, 0.11], np.float32)
        for mask, col in ((cloth & ~warm, rc['color']), (cloth & warm, rc.get('trim', rc['color']))):
            if mask.any():
                k = lum[mask] / np.median(lum[mask])  # keeps the weave, folds and seams
                px[mask, :3] = np.clip(np.asarray(col, np.float32) * k[:, None], 0, 1)
    if 'tint' in edit:
        px[..., :3] *= np.asarray(edit['tint'], np.float32)
    if 'grey' in edit:
        lum = px[..., :3] @ np.array([0.3, 0.59, 0.11], np.float32)
        g = np.clip(0.3 + 1.25 * lum, 0, 0.92)[..., None]
        px[..., :3] = px[..., :3] * (1 - edit['grey']) + g * edit['grey']
    if 'tint_colour' in edit:
        mx, mn = px[..., :3].max(-1), px[..., :3].min(-1)
        k = np.clip(((mx - mn) / np.maximum(mx, 1e-4) - 0.12) / 0.2, 0, 1)[..., None]
        px[..., :3] *= 1 - k + k * np.asarray(edit['tint_colour'], np.float32)
    return px


def texture(src, size, alpha, tag, ao=None, color=True, edit=None):
    """Downscaled copy of a texture, JPEG unless it needs its alpha channel. ao: an ambient-occlusion map to bake
    into it (cloth folds and seams darken a little). edit: see edit_pixels."""
    img = bpy.data.images.load(src)
    if not color:
        img.colorspace_settings.name = 'Non-Color'
    w, h = img.size
    k = min(1.0, size / max(w, h))
    if k < 1:
        img.scale(max(1, int(w * k)), max(1, int(h * k)))
    if ao and os.path.isfile(ao):
        occ = bpy.data.images.load(ao)
        occ.scale(*img.size)
        px = np.empty(img.size[0] * img.size[1] * 4, np.float32)
        oc = np.empty_like(px)
        img.pixels.foreach_get(px)
        occ.pixels.foreach_get(oc)
        px = px.reshape(-1, 4)
        px[:, :3] *= (0.25 + 0.75 * oc.reshape(-1, 4)[:, :1])
        img.pixels.foreach_set(px.ravel())
        bpy.data.images.remove(occ)
    if edit:
        img.pixels.foreach_set(edit_pixels(pixels(img), edit).ravel())
    ext = 'png' if alpha else 'jpg'
    dst = os.path.join(TEX, f'{tag}_{os.path.splitext(os.path.basename(src))[0]}.{ext}')
    img.filepath_raw = dst
    img.file_format = 'PNG' if alpha else 'JPEG'
    if not alpha:
        bpy.context.scene.render.image_settings.quality = 85
    img.save()
    bpy.data.images.remove(img)
    return bpy.data.images.load(dst)


def material(name, mat_file, size, plain=None, roughness=0.8, normal_size=1024, edit=None):
    """Principled BSDF on the material's diffuse texture (alpha-clipped when the material is transparent)."""
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    bsdf = m.node_tree.nodes['Principled BSDF']
    bsdf.inputs['Roughness'].default_value = roughness
    bsdf.inputs['Specular IOR Level'].default_value = 0.3
    if plain is not None:
        bsdf.inputs['Base Color'].default_value = (*plain, 1)
        return m
    info = mhmat(mat_file)
    if info['diffuse'] and os.path.isfile(info['diffuse']):
        node = m.node_tree.nodes.new('ShaderNodeTexImage')
        node.image = texture(info['diffuse'], size, info['transparent'], name, ao=info['ao'], edit=edit)
        m.node_tree.links.new(node.outputs['Color'], bsdf.inputs['Base Color'])
        if info['normal'] and os.path.isfile(info['normal']) and normal_size:
            nt = m.node_tree.nodes.new('ShaderNodeTexImage')
            nt.image = texture(info['normal'], normal_size, False, name + '_n', color=False,
                               edit={'patch': edit['patch']} if edit and 'patch' in edit else None)  # printed logos are embossed too
            nm = m.node_tree.nodes.new('ShaderNodeNormalMap')
            m.node_tree.links.new(nt.outputs['Color'], nm.inputs['Color'])
            m.node_tree.links.new(nm.outputs['Normal'], bsdf.inputs['Normal'])
        if info['transparent']:
            m.node_tree.links.new(node.outputs['Alpha'], bsdf.inputs['Alpha'])
            m.blend_method = 'CLIP'
            m.alpha_threshold = 0.5
    else:
        bsdf.inputs['Base Color'].default_value = (*info['color'], 1)
    return m


def asset(kind, name):
    """(mhclo, mhmat) of an asset in the MakeHuman data folder, e.g. ('clothes', 'shoes01')."""
    d = os.path.join(DATA, kind, name)
    mhclo = next(f for f in os.listdir(d) if f.endswith(('.mhclo', '.proxy')))
    mats = [f for f in os.listdir(d) if f.endswith('.mhmat')]
    return os.path.join(d, mhclo), os.path.join(d, mats[0]) if mats else None


def asset_index(kind):
    """{uuid: folder} and {name: folder} of the assets of one kind, from their .mhclo files."""
    by_uuid, by_name = {}, {}
    root = os.path.join(DATA, kind)
    for folder in sorted(os.listdir(root)) if os.path.isdir(root) else []:
        d = os.path.join(root, folder)
        for f in os.listdir(d) if os.path.isdir(d) else []:
            if not f.endswith('.mhclo'):
                continue
            by_name[folder.lower()] = folder
            for line in open(os.path.join(d, f), encoding='utf-8', errors='replace'):
                key, _, value = line.strip().partition(' ')
                if key == 'uuid':
                    by_uuid[value.strip()] = folder
                elif key == 'name':
                    by_name.setdefault(value.strip().lower(), folder)
    return by_uuid, by_name


def saved_character(path):
    """People.json fields (macro, targets, skin, eyes, eyebrows, eyelashes, hair, clothes) of a character saved by MPFB
    (human.<name>.json) or by MakeHuman 1.x (.mhm). Assets are matched to their folders in MPFB's data by UUID, then
    by name; what cannot be carried over is reported and left out."""
    fields, notes, eye_uuid, eye_mat = {'clothes': []}, [], None, None
    index = {k: asset_index(k) for k in ('eyes', 'eyebrows', 'eyelashes', 'hair', 'clothes')}

    def find(kind, name, uuid=None):
        by_uuid, by_name = index[kind]
        folder = by_uuid.get(uuid) or by_name.get(str(name).lower())
        if not folder:
            notes.append(f'{kind} "{name}" is not installed in MPFB\'s data; left out')
        return folder

    if path.lower().endswith('.mhm'):
        macros = {'Gender': 'gender', 'Age': 'age', 'Muscle': 'muscle', 'Weight': 'weight', 'Height': 'height',
                  'BodyProportions': 'proportions', 'BreastSize': 'cupsize', 'BreastFirmness': 'firmness'}
        macro, race, targets = {}, {}, []
        for line in open(path, encoding='utf-8', errors='replace'):
            words = line.split()
            if len(words) < 2:
                continue
            kind = words[0]
            if kind == 'modifier' and len(words) == 3:
                name = words[1].split('/')[-1]
                if name in macros:
                    macro[macros[name]] = float(words[2])
                elif name in ('African', 'Asian', 'Caucasian'):
                    race[name.lower()] = float(words[2])
                else:
                    targets.append(TargetService.translate_mhm_target_line_to_target_fragment(words[1] + ' ' + words[2]))
            elif kind in ('eyebrows', 'eyelashes', 'hair', 'clothes'):
                folder = find(kind, words[1], words[2] if len(words) > 2 else None)
                if folder and kind == 'clothes':
                    fields['clothes'].append(folder)
                elif folder:
                    fields[kind] = folder
            elif kind == 'eyes':
                eye_uuid = words[2] if len(words) > 2 else None
            elif kind == 'material' and len(words) == 4 and words[3].startswith('eyes/materials/'):
                if eye_uuid is None or words[2] == eye_uuid:
                    eye_mat = words[3]
            elif kind == 'skinMaterial':
                fields['skin'] = words[1][len('skins/'):] if words[1].startswith('skins/') else words[1]
            elif kind == 'proxy':
                notes.append(f'body proxy "{words[1]}" is not used; the detailed body is built')
        if race:
            macro['race'] = race
        fields['macro'], fields['targets'] = macro, targets
    else:
        saved = json.load(open(path, encoding='utf-8'))
        fields['macro'] = saved.get('phenotype', {})
        fields['targets'] = saved.get('targets', [])
        if saved.get('skin_mhmat'):
            fields['skin'] = saved['skin_mhmat']
        for kind in ('eyebrows', 'eyelashes', 'hair'):
            if saved.get(kind):
                folder = find(kind, saved[kind].split('/')[0])
                if folder:
                    fields[kind] = folder
        for c in saved.get('clothes', []):
            folder = find('clothes', c.split('/')[0])
            if folder:
                fields['clothes'].append(folder)
        if saved.get('eyes'):
            eye_uuid = next((u for u, f in index['eyes'][0].items() if f == saved['eyes'].split('/')[0]), None)
            eye_mat = saved.get('alternative_materials', {}).get(eye_uuid)
        if saved.get('eyes_material_type') == 'PROCEDURAL_EYES':
            notes.append('procedural eye colours are not carried over; set "eyes" in people.json')
        if saved.get('proxy'):
            notes.append(f'body proxy "{saved["proxy"]}" is not used; the detailed body is built')
    if eye_mat:
        fields['eyes'] = os.path.splitext(os.path.basename(eye_mat))[0]
    # skins are given by folder ("young_caucasian_female") when the file is named after it, else by path
    skin = fields.get('skin')
    if skin:
        folder, _, file = skin.partition('/')
        if file == folder + '.mhmat' or not file and not skin.endswith('.mhmat'):
            fields['skin'] = folder
        if not os.path.exists(skin_path(fields['skin'])):
            notes.append(f'skin "{skin}" is not installed in MPFB\'s data; left out')
            del fields['skin']
    rnd = lambda v: round(v, 4) if isinstance(v, float) else v
    fields['macro'] = {k: ({r: rnd(w) for r, w in v.items()} if isinstance(v, dict) else rnd(v)) for k, v in fields['macro'].items()}
    fields['targets'] = [{'target': t['target'], 'value': rnd(t['value'])} for t in fields['targets'] if t.get('value')]
    if not fields['clothes']:
        del fields['clothes']
    return fields, notes


def skin_path(skin):
    """A skin's .mhmat: by folder name (skins/<name>/<name>.mhmat), or by its path inside skins/."""
    return os.path.join(DATA, 'skins', skin) if skin.endswith('.mhmat') else os.path.join(DATA, 'skins', skin, skin + '.mhmat')


def resolve(spec):
    """The spec with the fields of its "from" file filled in (its own fields win; macro is merged slider by slider)."""
    if not spec.get('from'):
        return spec
    path = spec['from'] if os.path.isabs(spec['from']) else os.path.join(os.path.dirname(os.path.abspath(SPECS)), spec['from'])
    fields, notes = saved_character(path)
    for n in notes:
        print(f'NOTE {spec["key"]}: {n}')
    merged = {**fields, **spec}
    merged['macro'] = {**fields.get('macro', {}), **spec.get('macro', {})}
    if 'skin' not in merged and not merged.get('plain'):
        raise SystemExit(f'{spec["key"]}: no skin in {spec["from"]}; give one with "skin"')
    return merged


def clear():
    """Empty the Blender file, so each character starts from nothing."""
    for coll in (bpy.data.objects, bpy.data.meshes, bpy.data.armatures, bpy.data.materials, bpy.data.images, bpy.data.node_groups):
        for item in list(coll):
            coll.remove(item)


def base_image(m):
    """The image texture plugged into a material's base colour, or None."""
    links = m.node_tree.nodes['Principled BSDF'].inputs['Base Color'].links
    return links[0].from_node.image if links else None


def save(img, px):
    """Write float RGBA pixels into a Blender image and save it to its file."""
    img.pixels.foreach_set(np.ascontiguousarray(px, np.float32).ravel())
    try:
        img.save(quality=92)
    except TypeError:
        img.save()


def new_image(px, name, color=True):
    """A JPEG holding px (rows, columns, 4), saved to the texture folder and loaded back."""
    h, w = px.shape[:2]
    dst = os.path.join(TEX, name + '.jpg')
    img = bpy.data.images.new(name, w, h)
    img.colorspace_settings.name = 'sRGB' if color else 'Non-Color'
    img.filepath_raw = dst
    img.file_format = 'JPEG'
    save(img, px)
    bpy.data.images.remove(img)
    out = bpy.data.images.load(dst)
    if not color:
        out.colorspace_settings.name = 'Non-Color'
    return out


def bake(obj, kind, size, samples):
    """One Cycles bake pass of obj (rows, columns, 4), through a temporary image node in each of its materials."""
    img = bpy.data.images.new('_bake', size, size, float_buffer=True)
    img.colorspace_settings.name = 'Non-Color'
    bpy.context.scene.cycles.samples = samples
    temp = []
    for slot in obj.material_slots:
        nt = slot.material.node_tree
        n = nt.nodes.new('ShaderNodeTexImage')
        n.image = img
        nt.nodes.active = n
        temp.append((nt, n))
    bpy.ops.object.select_all(action='DESELECT')
    bpy.context.view_layer.objects.active = obj
    obj.select_set(True)
    bpy.ops.object.bake(type=kind, margin=8, use_clear=True)
    for nt, n in temp:
        nt.nodes.remove(n)
    px = pixels(img).copy()
    bpy.data.images.remove(img)
    return px


def graph(m):
    """A small helper to wire shader nodes: node(type, {input: value or socket}, **properties)."""
    N, L = m.node_tree.nodes, m.node_tree.links

    def node(kind, inputs=None, **props):
        n = N.new(kind)
        for k, v in props.items():
            setattr(n, k, v)
        for k, v in (inputs or {}).items():
            if isinstance(v, bpy.types.NodeSocket):
                L.new(v, n.inputs[k])
            else:
                n.inputs[k].default_value = v
        return n
    return N, L, node


def with_material(obj, m, fn):
    """Run fn with m temporarily as obj's only material."""
    old = list(obj.data.materials)
    obj.data.materials.clear()
    obj.data.materials.append(m)
    try:
        return fn()
    finally:
        obj.data.materials.clear()
        for o in old:
            obj.data.materials.append(o)
        bpy.data.materials.remove(m)


def skin_detail(body, size):
    """Pores and fine creases as a tangent-space normal map, and a roughness map (creases and pores a little rougher),
    from 3D noise on the skin (sizes in metres)."""
    m = bpy.data.materials.new('_pores')
    m.use_nodes = True
    N, L, node = graph(m)
    pos = node('ShaderNodeNewGeometry').outputs['Position']
    pores = node('ShaderNodeTexVoronoi', {'Vector': pos, 'Scale': 900.0}, feature='F1')
    pits = node('ShaderNodeMapRange', {'Value': pores.outputs['Distance'], 'From Min': 0.0, 'From Max': 0.45})
    cells = node('ShaderNodeTexVoronoi', {'Vector': pos, 'Scale': 220.0}, feature='DISTANCE_TO_EDGE')
    crease = node('ShaderNodeMapRange', {'Value': cells.outputs['Distance'], 'From Min': 0.0, 'From Max': 0.08})
    noise = node('ShaderNodeTexNoise', {'Vector': pos, 'Scale': 40.0, 'Detail': 4.0})
    h = node('ShaderNodeMath', {0: pits.outputs['Result'], 1: 0.55}, operation='MULTIPLY')
    h = node('ShaderNodeMath', {0: crease.outputs['Result'], 1: 0.3, 2: h.outputs[0]}, operation='MULTIPLY_ADD')
    h = node('ShaderNodeMath', {0: noise.outputs['Fac'], 1: 0.15, 2: h.outputs[0]}, operation='MULTIPLY_ADD')
    bump = node('ShaderNodeBump', {'Height': h.outputs[0], 'Strength': SKIN_BUMP * min(1.0, size / 2048) ** 0.5, 'Distance': 0.0006})
    L.new(bump.outputs['Normal'], N['Principled BSDF'].inputs['Normal'])
    rough = node('ShaderNodeMapRange', {'Value': h.outputs[0], 'From Min': 0.2, 'From Max': 1.0, 'To Min': 0.56, 'To Max': 0.42})
    emit = node('ShaderNodeEmission', {'Color': rough.outputs['Result']})

    def run():
        nrm = bake(body, 'NORMAL', size, 8)
        L.new(emit.outputs['Emission'], N['Material Output'].inputs['Surface'])
        return nrm, bake(body, 'EMIT', size, 4)
    return with_material(body, m, run)


def hair_cover(body, hair, size):
    """Where the hair lies on the scalp (hair within 2 cm of the skin), as a texture of the body (0..1)."""
    from mathutils import Vector
    from mathutils.bvhtree import BVHTree
    hw = hair.matrix_world
    tree = BVHTree.FromPolygons([hw @ v.co for v in hair.data.vertices], [p.vertices[:] for p in hair.data.polygons])
    bw = body.matrix_world
    nw = bw.to_3x3().inverted().transposed()
    up = Vector((0, 0, 1))
    cover = np.zeros(len(body.data.vertices), np.float32)
    for i, v in enumerate(body.data.vertices):
        p, n = bw @ v.co, (nw @ v.normal).normalized()
        for d in (n, (n + 0.6 * up).normalized()):
            if tree.ray_cast(p + 0.002 * d, d, 0.02)[0] is not None:
                cover[i] = 1
                break
    edges = np.array([e.vertices[:] for e in body.data.edges])
    for _ in range(3):  # soften the hairline
        acc, cnt = np.zeros_like(cover), np.zeros_like(cover)
        np.add.at(acc, edges[:, 0], cover[edges[:, 1]])
        np.add.at(acc, edges[:, 1], cover[edges[:, 0]])
        np.add.at(cnt, edges[:, 0], 1)
        np.add.at(cnt, edges[:, 1], 1)
        cover = 0.5 * cover + 0.5 * acc / np.maximum(cnt, 1)
    ca = body.data.color_attributes.new('_cover', 'FLOAT_COLOR', 'POINT')
    ca.data.foreach_set('color', np.repeat(cover, 4))
    m = bpy.data.materials.new('_cover')
    m.use_nodes = True
    N, L, node = graph(m)
    attr = node('ShaderNodeAttribute', attribute_name='_cover')
    emit = node('ShaderNodeEmission', {'Color': attr.outputs['Color']})
    L.new(emit.outputs['Emission'], N['Material Output'].inputs['Surface'])
    try:
        return with_material(body, m, lambda: bake(body, 'EMIT', size, 4))[..., 0]
    finally:
        body.data.color_attributes.remove(body.data.color_attributes['_cover'])


def add_maps(m, normal=None, orm=None):
    """Connect a normal map and a roughness/metallic map (green/blue channels, as glTF stores them)."""
    N, L, node = graph(m)
    bsdf = N['Principled BSDF']
    if normal:
        tex = node('ShaderNodeTexImage', image=normal)
        nm = node('ShaderNodeNormalMap', {'Color': tex.outputs['Color']})
        L.new(nm.outputs['Normal'], bsdf.inputs['Normal'])
    if orm:
        tex = node('ShaderNodeTexImage', image=orm)
        sep = node('ShaderNodeSeparateColor', {'Color': tex.outputs['Color']})
        L.new(sep.outputs['Green'], bsdf.inputs['Roughness'])
        L.new(sep.outputs['Blue'], bsdf.inputs['Metallic'])


def detail_maps(body, kinds, mats):
    """Texture work baked with Cycles on the finished meshes: ambient occlusion from
    the whole figure into the skin, clothes and eyes (eye sockets, under the collar and hem, between the fingers), the
    hair's colour on the scalp under it, and skin pores, creases and roughness."""
    sc = bpy.context.scene
    sc.render.engine = 'CYCLES'
    sc.cycles.device = 'CPU'
    sc.cycles.use_denoising = False
    sc.world = sc.world or bpy.data.worlds.new('bake')
    sc.world.light_settings.distance = 0.15
    meshes = [o for o in bpy.data.objects if o.type == 'MESH']
    hair = next((o for o in meshes if kinds.get(o.name) == 'Hair'), None)
    thin = [o for o in meshes if kinds.get(o.name) in ('Hair', 'Eyebrows', 'Eyelashes')]  # see-through cards
    skin = base_image(mats[body.name])
    size = skin.size[0]
    cover = hair_cover(body, hair, size) if hair else None
    for o in thin:
        o.hide_render = True
    for o in [body] + [o for o in meshes if kinds.get(o.name) in ('Clothes', 'Eyes')]:
        img = base_image(mats[o.name])
        if img is None:
            continue
        ao = bake(o, 'AO', img.size[0], 64)[..., :1]
        px = pixels(img)
        if o is body and cover is not None:  # roots showing through the hair
            hp = pixels(base_image(mats[hair.name]))
            root = 0.6 * np.median(hp[hp[..., 3] > 0.8][:, :3], axis=0)
            c = 0.9 * cover[..., None]
            px[..., :3] = px[..., :3] * (1 - c) + root * c
        k = 0.55 if o is body else 0.8 if kinds[o.name] == 'Eyes' else 0.7  # eyes: shaded by the lids
        px[..., :3] *= 1 - k + k * ao
        save(img, px)
    for o in thin:
        o.hide_render = False
    nrm, rough = skin_detail(body, size)
    orm = np.ones_like(rough)
    orm[..., 1], orm[..., 2] = rough[..., 0], 0
    add_maps(mats[body.name], normal=new_image(nrm, 'skin_detail_n', color=False), orm=new_image(orm, 'skin_detail_r', color=False))


def build(spec):
    clear()
    """Build one character from its people.json entry (body shape macros, skin, hair, clothes) and export it as GLB."""
    macro = {'gender': 0.5, 'age': 0.5, 'muscle': 0.5, 'weight': 0.5, 'proportions': 0.5, 'height': 0.5, 'cupsize': 0.5,
             'firmness': 0.5, 'race': {'asian': 0.33, 'caucasian': 0.33, 'african': 0.33}}
    for k, v in spec.get('macro', {}).items():
        if k == 'race':
            macro['race'] = v
        else:
            macro[k] = v
    body = HumanService.create_human(mask_helpers=True, detailed_helpers=True, extra_vertex_groups=True, feet_on_ground=True,
                                     scale=0.1, macro_detail_dict=macro)
    targets = [t for t in spec.get('targets', []) if TargetService.target_full_path(t['target'])]
    for t in spec.get('targets', []):
        if t not in targets:
            print(f'NOTE {spec["key"]}: no target "{t["target"]}" in MPFB; left out')
    if targets:  # detail sliders, then back on the floor as MPFB does (create_human only accounts for the macros)
        TargetService.bulk_load_targets(body, targets)
        bpy.ops.object.select_all(action='DESELECT')
        body.select_set(True)
        bpy.context.view_layer.objects.active = body
        body.location = (0.0, 0.0, abs(ObjectService.get_lowest_point(body)))
        bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
    rig = HumanService.add_builtin_rig(body, 'game_engine', import_weights=True)
    plain = spec.get('plain')
    hero = spec.get('hero', False)  # a showcase character: larger textures, smoother meshes
    big, small, fine = (2048, 2048, 512) if hero else (1024, 1024, 512)
    want = {body.name: ('body', None, 0, 0.45) if plain else ('skin', skin_path(spec['skin']), big, 0.55)}
    kinds = {body.name: 'Body'}
    edits = {k: dict(v) for k, v in spec.get('edit', {}).items()}
    if spec.get('skin_mix'):  # blend in other skins (same layout): a skin tone between the stock ones
        edits.setdefault('skin', {})['mix'] = [(mhmat(skin_path(n))['diffuse'], w) for n, w in spec['skin_mix']]
    eyes, iris = EYE_COLOURS.get(spec.get('eyes', 'brown'), (spec.get('eyes', 'brown'), None))
    edits['high-poly'] = {'tint': SCLERA, **({'tint_colour': iris} if iris else {}), **edits.get('high-poly', {})}
    parts = [] if plain else [
        ('Eyes', 'eyes', 'high-poly', os.path.join(DATA, 'eyes', 'materials', eyes + '.mhmat'), fine),
        ('Eyebrows', 'eyebrows', spec.get('eyebrows', 'eyebrow001'), None, fine),
        ('Eyelashes', 'eyelashes', spec.get('eyelashes', 'eyelashes01'), None, fine),
    ]
    if spec.get('hair'):
        parts.append(('Hair', 'hair', spec['hair'], None, small))
    for c in spec.get('clothes', []):
        parts.append(('Clothes', 'clothes', c, None, big))
    for typ, kind, name, mat, size in parts:
        mhclo, own = asset(kind, name)
        obj = HumanService.add_mhclo_asset(mhclo, body, asset_type=typ, subdiv_levels=0, material_type='MAKESKIN')
        want[obj.name] = (name, mat or own, size, 0.9 if typ in ('Clothes', 'Hair') else 0.15 if typ == 'Eyes' else 0.5)
        kinds[obj.name] = typ
    drop = None
    if spec.get('proxy'):  # a low-poly stand-in for the body (the mannequin): it replaces the detailed body mesh
        mhclo, _ = asset('proxymeshes', spec['proxy'])
        proxy = HumanService.add_mhclo_asset(mhclo, body, asset_type='Proxymeshes', subdiv_levels=0, material_type='NONE')
        want[proxy.name] = want.pop(body.name)
        drop = body
    # materials last: adding an asset deletes materials MPFB considers its own
    mats = {k: material(n, f, sz, plain=tuple(plain) if plain and f is None else None, roughness=r, normal_size=big if hero else 1024,
                        edit=edits.get(n)) for k, (n, f, sz, r) in want.items()}
    smooth = {body.name} | {o.name for o in bpy.data.objects if o.type == 'MESH' and o.name in want and any(c in o.name for c in spec.get('clothes', []))}
    # Bake: rest pose, then apply masks (helpers, skin under clothes) and shape keys (the body shape) into the meshes.
    rig.data.pose_position = 'REST'
    for obj in [o for o in bpy.data.objects if o.type == 'MESH' and o is not drop]:
        bpy.ops.object.select_all(action='DESELECT')
        bpy.context.view_layer.objects.active = obj
        obj.select_set(True)
        for mod in list(obj.modifiers):
            if mod.type == 'SUBSURF':
                obj.modifiers.remove(mod)
        if obj.data.shape_keys:
            obj.shape_key_add(name='baked', from_mix=True)
            keys = obj.data.shape_keys.key_blocks
            for kb in [k for k in keys if k.name != 'baked']:
                obj.shape_key_remove(kb)
            obj.shape_key_remove(obj.data.shape_keys.key_blocks['baked'])
        for mod in list(obj.modifiers):
            if mod.type != 'ARMATURE':
                bpy.ops.object.modifier_apply(modifier=mod.name)
        if hero and obj.name in smooth:  # one level of subdivision on the body and clothes
            sub = obj.modifiers.new('smooth', 'SUBSURF')
            sub.levels = sub.render_levels = 1
            bpy.ops.object.modifier_apply(modifier=sub.name)
        obj.data.materials.clear()
        obj.data.materials.append(mats[obj.name])
        # drop vertex groups that are not bones, so the exporter keeps only skin weights
        bones = set(rig.data.bones.keys())
        for vg in [g for g in obj.vertex_groups if g.name not in bones]:
            obj.vertex_groups.remove(vg)
    if not plain:
        detail_maps(body, kinds, mats)
    if drop:
        bpy.data.objects.remove(drop)
    rig.data.pose_position = 'POSE'
    bpy.ops.object.select_all(action='SELECT')
    path = os.path.join(OUT, spec['key'] + '.glb')
    bpy.ops.export_scene.gltf(filepath=path, export_format='GLB', use_selection=True, export_animations=False,
                              export_morph=False, export_skins=True, export_yup=True, export_image_format='AUTO',
                              export_apply=False, export_extras=False, export_cameras=False, export_lights=False)
    print('WROTE', path, os.path.getsize(path))


for spec in json.load(open(SPECS)):
    if not ONLY or spec['key'] in ONLY:
        build(resolve(spec))
