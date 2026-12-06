#!/bin/sh
# The one place where the shared core (core/, the iOS repository) does not build for WebAssembly as it is,
# patched in the build only (the submodule's commit is left as it is):
#   - Data.write(options: .atomic) is unavailable in WASI (no temporary files): written in place instead.
#     Saves are not used by the web version yet; they will move to the browser's storage.
# (The core itself is correct on a 32-bit Int since the commit that made OpenWorld.sane 64-bit.)
set -e
cd "$(dirname "$0")/../core/ios/Sources/MoonPixelCore"
for f in Store.swift Laws.swift; do
  sed -i 's/options: \.atomic)/options: [])/g' "$f"
done
grep -rn 'options: \.atomic' . && { echo "still .atomic somewhere"; exit 1; } || echo "core patched for WASI"
