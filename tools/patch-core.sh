#!/bin/sh
# The few places where the shared core (core/, the iOS repository) does not build for WebAssembly as it is,
# patched in the build only (the submodule's commit is left as it is):
#   - Data.write(options: .atomic) is unavailable in WASI (no temporary files): written in place instead.
#     Saves are not used by the web version yet; they will move to the browser's storage.
#   - wasm32's Int is 32 bits: hash constants above Int32.max are spelled as their 32-bit wrap (the same bits
#     the &* operations keep), the 5 GB disk cap becomes the largest Int, and byte counts
#     are worked out in Int64.
set -e
cd "$(dirname "$0")/../core/ios/Sources/MoonPixelCore"
for f in Store.swift Laws.swift; do
  sed -i 's/options: \.atomic)/options: [])/g' "$f"
done
sed -i 's/\b2_\?654_\?435_\?761\b/Int(truncatingIfNeeded: Int64(2_654_435_761))/' Landforms.swift CivPolity.swift
sed -i 's/diskLimitBytes = 5 \* 1024 \* 1024 \* 1024/diskLimitBytes = Int(truncatingIfNeeded: min(Int64(Int.max), 5 * 1024 * 1024 * 1024 as Int64))/' World.swift
grep -n 'truncatingIfNeeded: Int64(2_654' Landforms.swift CivPolity.swift
sed -i 's|max(256, budgetMB \* 1_048_576 \* 4 / 10 / MemoryBudget.chunkBytes)|max(256, Int(Int64(budgetMB) * 1_048_576 * 4 / 10 / Int64(MemoryBudget.chunkBytes)))|' World.swift
grep -n 'diskLimitBytes = Int(' World.swift
grep -n 'Int64(budgetMB)' World.swift
grep -rn 'options: \.atomic' . && { echo "still .atomic somewhere"; exit 1; } || echo "core patched for WASI"
