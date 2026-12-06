"""Make a VRoid VRM (0.x) light enough for the web: textures down to at most 512 px as WebP, the thumbnail
to 64 px, face morph targets dropped (the game does not use expressions), unused accessors and buffer views
dropped. Everything the VRM extension points at (nodes, materials, textures) keeps its index.

Usage: python3 tools/vrm_slim.py in.vrm out.vrm [max_px]"""
import io, json, struct, sys
from PIL import Image

src, dst = sys.argv[1], sys.argv[2]
MAX = int(sys.argv[3]) if len(sys.argv) > 3 else 512

d = open(src, 'rb').read()
assert d[:4] == b'glTF'
jl = struct.unpack('<I', d[12:16])[0]
j = json.loads(d[20:20 + jl])
bin_start = 20 + jl
bl = struct.unpack('<I', d[bin_start:bin_start + 4])[0]
bin_ = d[bin_start + 8:bin_start + 8 + bl]

def view_bytes(i):
    v = j['bufferViews'][i]
    o = v.get('byteOffset', 0)
    return bin_[o:o + v['byteLength']]

# 1. no morph targets (VRoid's are face expressions)
for m in j['meshes']:
    m.pop('weights', None)
    if 'extras' in m: m['extras'].pop('targetNames', None)
    for p in m['primitives']:
        p.pop('targets', None)
        if 'extras' in p: p['extras'].pop('targetNames', None)
vrm = j['extensions']['VRM']
vrm.get('blendShapeMaster', {})['blendShapeGroups'] = []

# 2. which accessors are still used
used = set()
for m in j['meshes']:
    for p in m['primitives']:
        used.update(p['attributes'].values())
        if 'indices' in p: used.add(p['indices'])
for s in j.get('skins', []):
    if 'inverseBindMatrices' in s: used.add(s['inverseBindMatrices'])
for a in j.get('animations', []):
    for smp in a['samplers']: used.update([smp['input'], smp['output']])
old_acc = j['accessors']
amap = {o: n for n, o in enumerate(sorted(used))}
j['accessors'] = [old_acc[o] for o in sorted(used)]
for m in j['meshes']:
    for p in m['primitives']:
        p['attributes'] = {k: amap[v] for k, v in p['attributes'].items()}
        if 'indices' in p: p['indices'] = amap[p['indices']]
for s in j.get('skins', []):
    if 'inverseBindMatrices' in s: s['inverseBindMatrices'] = amap[s['inverseBindMatrices']]
for a in j.get('animations', []):
    for smp in a['samplers']: smp['input'] = amap[smp['input']]; smp['output'] = amap[smp['output']]

# 3. images smaller, as WebP
thumb = vrm.get('meta', {}).get('texture', -1)
thumb_img = j['textures'][thumb]['source'] if isinstance(thumb, int) and 0 <= thumb < len(j.get('textures', [])) else -1
new_images = {}
for i, im in enumerate(j.get('images', [])):
    raw = view_bytes(im['bufferView'])
    pic = Image.open(io.BytesIO(raw))
    pic.load()
    limit = 64 if i == thumb_img else (256 if im.get('name', '').endswith(('_nml', '_spe')) else MAX)
    if max(pic.size) > limit:
        k = limit / max(pic.size)
        pic = pic.resize((max(1, round(pic.width * k)), max(1, round(pic.height * k))), Image.LANCZOS)
    out = io.BytesIO()
    has_alpha = pic.mode in ('RGBA', 'LA') or 'transparency' in pic.info
    pic = pic.convert('RGBA' if has_alpha else 'RGB')
    pic.save(out, 'WEBP', quality=82, method=6)
    new_images[i] = out.getvalue()
    im['mimeType'] = 'image/webp'

# 4. a new binary: the views accessors use, then the images
views_used = sorted({a['bufferView'] for a in j['accessors'] if 'bufferView' in a})
blob = bytearray()
new_views = []
vmap = {}
def put(data, template=None):
    while len(blob) % 4: blob.append(0)
    v = {'buffer': 0, 'byteOffset': len(blob), 'byteLength': len(data)}
    if template:
        for k in ('byteStride', 'target'):
            if k in template: v[k] = template[k]
    blob.extend(data)
    new_views.append(v)
    return len(new_views) - 1
for o in views_used:
    vmap[o] = put(view_bytes(o), j['bufferViews'][o])
for a in j['accessors']:
    if 'bufferView' in a: a['bufferView'] = vmap[a['bufferView']]
for i, im in enumerate(j.get('images', [])):
    im['bufferView'] = put(new_images[i])
while len(blob) % 4: blob.append(0)
j['bufferViews'] = new_views
j['buffers'] = [{'byteLength': len(blob)}]
used_ext = set(j.get('extensionsUsed', []))
j['extensionsUsed'] = sorted(used_ext)

js = json.dumps(j, separators=(',', ':')).encode()
while len(js) % 4: js += b' '
total = 12 + 8 + len(js) + 8 + len(blob)
out = struct.pack('<III', 0x46546C67, 2, total) + struct.pack('<II', len(js), 0x4E4F534A) + js + struct.pack('<II', len(blob), 0x004E4942) + bytes(blob)
open(dst, 'wb').write(out)
print(f'{src.split("/")[-1]}: {len(d) / 1048576:.1f} MB -> {len(out) / 1048576:.2f} MB')
