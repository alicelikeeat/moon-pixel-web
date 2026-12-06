"""Cut the core into pieces for the page to download (web/js/worker.js): writes <dir>/<build>-NN.bin (each gzipped) and
<dir>/manifest.json (total size, a hash naming this build, and each piece's name, offset and size).
Usage: python3 tools/split.py out/MoonPixelWeb.wasm site/core"""
import gzip, hashlib, json, os, sys

src, dst = sys.argv[1], sys.argv[2]
PIECE = 4 * 1024 * 1024
data = open(src, 'rb').read()
sha = hashlib.sha256(data).hexdigest()[:16]
os.makedirs(dst, exist_ok=True)
parts = []
for i, off in enumerate(range(0, len(data), PIECE)):
    name = f'{sha}-{i:02d}.bin'
    chunk = data[off:off + PIECE]
    packed = gzip.compress(chunk, 9, mtime=0)       # Pages would send these as they are: packed here
    open(os.path.join(dst, name), 'wb').write(packed)
    parts.append({'name': name, 'offset': off, 'size': len(chunk), 'packed': len(packed)})
json.dump({'size': len(data), 'packed': sum(p['packed'] for p in parts), 'sha': sha, 'gzip': True, 'parts': parts}, open(os.path.join(dst, 'manifest.json'), 'w'))
print(f'{len(parts)} pieces, {len(data) / 1048576:.1f} MB ({sum(p["packed"] for p in parts) / 1048576:.1f} MB packed), build {sha}')
