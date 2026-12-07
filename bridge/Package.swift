// swift-tools-version:5.9
import PackageDescription

// The game's core (core/ios: the iOS repository, a submodule) as a WebAssembly module for the browser:
// MoonPixelWeb.wasm, a WASI reactor whose exported mp_* functions the page calls (web/js/worker.js).
let exports = [
    "mp_version", "mp_abi", "mp_world_create", "mp_world_destroy", "mp_world_tick", "mp_world_time",
    "mp_world_population", "mp_ground_y", "mp_people_near", "mp_chunk_mesh", "mp_chunk_ground_rgba",
    "mp_mesh_counts", "mp_mesh_copy", "mp_mesh_colors", "mp_mesh_free", "mp_palette_rgba", "mp_person_mesh",
    "mp_person_glb", "mp_alloc", "mp_dealloc", "mp_atlas_rgba", "mp_person_size", "mp_person_block_mesh", "mp_legends", "mp_gacha_state", "mp_gacha_summon", "mp_gacha_trade", "mp_agent_xz", "mp_debug", "mp_props", "mp_prop_mesh", "mp_status", "mp_nations", "mp_towns", "mp_city", "mp_chronicle", "mp_map", "mp_map_pixels", "mp_save", "mp_world_load", "mp_battles", "mp_battle_start", "mp_battle_custom", "mp_battle_stop", "mp_battle_state", "mp_battle_fighters", "mp_wars",
]

let package = Package(
    name: "MoonPixelWeb",
    platforms: [.macOS(.v14)],
    products: [.executable(name: "MoonPixelWeb", targets: ["MoonPixelWeb"])],
    dependencies: [.package(name: "MoonPixelCore", path: "../core/ios")],
    targets: [
        .executableTarget(
            name: "MoonPixelWeb",
            dependencies: [.product(name: "MoonPixelCore", package: "MoonPixelCore")],
            path: "Sources/MoonPixelWeb",
            linkerSettings: [
                .unsafeFlags(
                    ["-Xclang-linker", "-mexec-model=reactor",
                     "-Xlinker", "-z", "-Xlinker", "stack-size=8388608"]
                        + exports.flatMap { ["-Xlinker", "--export=\($0)"] },
                    .when(platforms: [.wasi])),
            ]),
    ]
)
