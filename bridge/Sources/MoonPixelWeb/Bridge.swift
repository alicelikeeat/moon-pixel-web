import Foundation
import MoonPixelCore

// The core as a WebAssembly module for the web front end. These are the PC bridge's functions
// (alicelikeeat/moon-pixel-pc, bridge/include/moonpixel.h), unchanged, so the contract is the same; Web.swift adds
// what a browser needs on top (memory to pass arrays in and out, the anime atlas).
// Every function here is a thin translation: handles in and out, plain C structures, no game logic.

final class WorldHandle {
    let society: Society
    /// The chunk last meshed (a front end asks for its parts one after another): reused while the world's
    /// clock has not moved.
    var lastChunk: (cx: Int32, cy: Int32, time: Double, input: ChunkInput3D, mesh: ChunkMesh3D)?
    init(_ s: Society) { society = s }

    func chunk(_ cx: Int32, _ cy: Int32) -> (input: ChunkInput3D, mesh: ChunkMesh3D) {
        let w = society.world
        if let c = lastChunk, c.cx == cx, c.cy == cy, c.time == w.time { return (c.input, c.mesh) }
        let input = ChunkInput3D(world: w, cx: Int(cx), cy: Int(cy))
        let mesh = Mesher3D.build(input, gen: w.gen, anime: true)
        lastChunk = (cx, cy, w.time, input, mesh)
        return (input, mesh)
    }
}

final class MeshHandle {
    let mesh: Mesh3D
    /// RGBA a vertex: each quad's colour read from the picture its texture coordinates point into, at the
    /// quad's middle (a front end without the core's materials draws with these).
    let colors: [UInt8]
    init(_ m: Mesh3D, colors given: [UInt8]) { mesh = m; colors = given }
    convenience init(_ m: Mesh3D, picture: Bitmap?) { self.init(m, colors: MeshHandle.colors(m, picture: picture)) }

    static func colors(_ m: Mesh3D, picture: Bitmap?) -> [UInt8] {
        var c = [UInt8](repeating: 255, count: m.positions.count * 4)
        if let b = picture {
            var q = 0
            while q + 3 < m.uvs.count {
                let uv = (m.uvs[q] + m.uvs[q + 1] + m.uvs[q + 2] + m.uvs[q + 3]) * 0.25
                let px = b.get(min(b.w - 1, max(0, Int(uv.x * Float(b.w)))), min(b.h - 1, max(0, Int(uv.y * Float(b.h)))))
                for v in q..<(q + 4) { c[v * 4] = px.r; c[v * 4 + 1] = px.g; c[v * 4 + 2] = px.b; c[v * 4 + 3] = px.a }
                q += 4
            }
        }
        return c
    }
}

/// The palette the standing parts and people are coloured from.
let palette = Palette3D.bitmap.animeGraded()
/// People's rigs by look, with their vertex colours (both built once each: a few milliseconds; posing moves
/// vertices, never their colours).
nonisolated(unsafe) var rigCache: [String: (rig: Rig, colors: [UInt8])] = [:]

/// The C layout of `MPPerson` (moonpixel.h); kept in step by `mp_abi` and the bridge's own test.
struct MPPerson {
    var id: Int32 = 0
    var x: Float = 0, z: Float = 0
    var facing_x: Float = 0, facing_z: Float = 1
    var flags: Int32 = 0
    var skin: UInt32 = 0, hair: UInt32 = 0, shirt: UInt32 = 0, pants: UInt32 = 0, shoes: UInt32 = 0
    var style: Int32 = 0
    var model: (CChar, CChar, CChar, CChar, CChar, CChar, CChar, CChar, CChar, CChar, CChar, CChar,
                CChar, CChar, CChar, CChar, CChar, CChar, CChar, CChar, CChar, CChar, CChar, CChar) =
        (0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0)
    var held: (CChar, CChar, CChar, CChar, CChar, CChar, CChar, CChar, CChar, CChar, CChar, CChar, CChar, CChar, CChar, CChar) =
        (0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0)
}

let MP_MOVING: Int32 = 1, MP_SLEEPING: Int32 = 2, MP_WORKING: Int32 = 4, MP_FEMALE: Int32 = 8, MP_CHILD: Int32 = 16, MP_ELDER: Int32 = 32
let jobTool = ["woodcutter": "axe", "miner": "pick", "farmer": "hoe", "builder": "hammer", "forager": "basket", "soldier": "sword"]

private let versionString: UnsafeMutablePointer<CChar> = strdup("3.4.0")!

func world(_ p: OpaquePointer?) -> WorldHandle? { p.map { Unmanaged<WorldHandle>.fromOpaque(UnsafeRawPointer($0)).takeUnretainedValue() } }
func meshOf(_ p: OpaquePointer?) -> MeshHandle? { p.map { Unmanaged<MeshHandle>.fromOpaque(UnsafeRawPointer($0)).takeUnretainedValue() } }

func hex(_ s: String) -> UInt32 { let c = RGBA(hex: s); return UInt32(c.r) << 16 | UInt32(c.g) << 8 | UInt32(c.b) }
func hexString(_ v: UInt32) -> String { String(format: "#%06x", v & 0xFFFFFF) }

/// Copy a string into a fixed C character array (cut to fit, always ended).
func fill<T>(_ field: inout T, _ s: String) {
    withUnsafeMutableBytes(of: &field) { raw in
        let n = raw.count
        let bytes = Array(s.utf8.prefix(n - 1))
        for i in 0..<n { raw[i] = i < bytes.count ? bytes[i] : 0 }
    }
}
func read<T>(_ field: T) -> String {
    var f = field
    return withUnsafeBytes(of: &f) { raw in
        let b = raw.prefix { $0 != 0 }
        return String(decoding: b, as: UTF8.self)
    }
}

@_cdecl("mp_version") public func mp_version() -> UnsafePointer<CChar> { UnsafePointer(versionString) }
@_cdecl("mp_abi") public func mp_abi() -> Int32 { 1 }

@_cdecl("mp_world_create") public func mp_world_create(_ seed: Int64, _ villages: Int32, _ per: Int32) -> OpaquePointer? {
    let w = OpenWorld(seed: Int(seed), budget: MemoryBudget(overrideMB: 512))
    let s = Society(world: w, seed: Int(seed))
    s.zh = true                                     // the web version speaks Chinese (names, chronicle)
    s.bootstrap(origin: TilePos(0, 0), villages: Int(max(0, villages)), per: Int(max(0, per)))
    return OpaquePointer(Unmanaged.passRetained(WorldHandle(s)).toOpaque())
}

@_cdecl("mp_world_destroy") public func mp_world_destroy(_ p: OpaquePointer?) {
    guard let p = p else { return }
    Unmanaged<WorldHandle>.fromOpaque(UnsafeRawPointer(p)).release()
}

@_cdecl("mp_world_tick") public func mp_world_tick(_ p: OpaquePointer?, _ seconds: Double) {
    guard let h = world(p), seconds > 0 else { return }
    var left = seconds
    while left > 1e-9 { let dt = min(0.5, left); h.society.tick(dt); left -= dt }
}

@_cdecl("mp_world_time") public func mp_world_time(_ p: OpaquePointer?) -> Double { world(p)?.society.world.time ?? 0 }
@_cdecl("mp_world_population") public func mp_world_population(_ p: OpaquePointer?) -> Int32 { Int32(world(p)?.society.agents.count ?? 0) }

@_cdecl("mp_ground_y") public func mp_ground_y(_ p: OpaquePointer?, _ x: Float, _ z: Float) -> Float {
    guard let h = world(p) else { return 0 }
    return Terrain3D.groundY(world: h.society.world, at: Vec2(Double(x) * 16, Double(z) * 16))
}

@_cdecl("mp_people_near") public func mp_people_near(_ p: OpaquePointer?, _ x: Float, _ z: Float, _ hw: Float, _ hh: Float,
                                                    _ out: UnsafeMutableRawPointer?, _ max: Int32) -> Int32 {
    guard let h = world(p), let out = out, max > 0 else { return 0 }
    let s = h.society
    let now = s.world.time
    let centre = Vec2(Double(x) * 16, Double(z) * 16)
    let shown = s.crowdSplit(center: centre, halfW: Double(hw) * 16, halfH: Double(hh) * 16, limit: Int(max)).shown
    let dst = out.bindMemory(to: MPPerson.self, capacity: Int(max))
    var n = 0
    for a in shown.prefix(Int(max)) {
        var r = MPPerson()
        r.id = Int32(truncatingIfNeeded: a.id)
        r.x = Float(a.pos.x / 16); r.z = Float(a.pos.y / 16)
        r.facing_x = Float(a.facing.x); r.facing_z = Float(a.facing.y)
        let st = a.stage(now)
        let working = a.task.map { $0.stage == 1 && ["chop", "mine", "build", "forage", "reap", "sow", "plant"].contains($0.act) } ?? false
        r.flags = (a.moving ? MP_MOVING : 0) | (a.sleeping ? MP_SLEEPING : 0) | (working ? MP_WORKING : 0) | (a.female ? MP_FEMALE : 0)
            | (st == "child" ? MP_CHILD : 0) | (st == "elder" ? MP_ELDER : 0)
            | (s.legend(of: a).map { (Int32($0.rarity.rawValue) + 1) << 8 } ?? 0)      // web: a legend's rank + 1 in bits 8-10
            | (Int32(min(1_048_575, s.level(of: a))) << 11)                             // web: the level in bits 11-30
        r.skin = hex(a.look.skin); r.hair = hex(st == "elder" && a.look.face.isEmpty ? "#e0e0e8" : a.look.hair)
        r.shirt = hex(a.look.shirt); r.pants = hex(a.look.pants); r.shoes = hex(a.look.shoes)
        r.style = Int32(a.look.style)
        fill(&r.model, a.look.model ?? "")
        fill(&r.held, st == "elder" ? "cane" : (jobTool[a.job] ?? ""))
        dst[n] = r
        n += 1
    }
    return Int32(n)
}

@_cdecl("mp_chunk_mesh") public func mp_chunk_mesh(_ p: OpaquePointer?, _ cx: Int32, _ cy: Int32, _ part: Int32) -> OpaquePointer? {
    guard let h = world(p) else { return nil }
    let (input, cm) = h.chunk(cx, cy)
    let m = part == 0 ? cm.ground : (part == 1 ? cm.solid : cm.sprites)
    guard !m.isEmpty else { return nil }
    var flipped = m
    if Mesher3D.flipV && part != 1 { flipped.uvs = m.uvs.map { SIMD2($0.x, 1 - $0.y) } }   // v from the top (the palette reads the same both ways)
    let picture: Bitmap? = part == 0 ? AnimeArt.bakeGround(layers: input.layers, relief: cm.relief) : (part == 1 ? palette : AnimeArt.atlas)
    return OpaquePointer(Unmanaged.passRetained(MeshHandle(flipped, picture: picture)).toOpaque())
}

@_cdecl("mp_chunk_ground_rgba") public func mp_chunk_ground_rgba(_ p: OpaquePointer?, _ cx: Int32, _ cy: Int32, _ out: UnsafeMutablePointer<UInt8>?, _ cap: Int32) -> Int32 {
    guard let h = world(p) else { return 0 }
    let (input, cm) = h.chunk(cx, cy)
    let b = AnimeArt.bakeGround(layers: input.layers, relief: cm.relief)
    if let out = out, Int(cap) >= b.px.count { b.px.withUnsafeBufferPointer { out.update(from: $0.baseAddress!, count: b.px.count) } }
    return Int32(b.w)
}

@_cdecl("mp_mesh_counts") public func mp_mesh_counts(_ p: OpaquePointer?, _ v: UnsafeMutablePointer<Int32>?, _ i: UnsafeMutablePointer<Int32>?) {
    let m = meshOf(p)?.mesh
    v?.pointee = Int32(m?.positions.count ?? 0)
    i?.pointee = Int32(m?.indices.count ?? 0)
}

@_cdecl("mp_mesh_copy") public func mp_mesh_copy(_ p: OpaquePointer?, _ pos: UnsafeMutablePointer<Float>?, _ nor: UnsafeMutablePointer<Float>?,
                                                _ uv: UnsafeMutablePointer<Float>?, _ idx: UnsafeMutablePointer<UInt32>?) {
    guard let m = meshOf(p)?.mesh else { return }
    for (i, v) in m.positions.enumerated() { pos?[i * 3] = v.x; pos?[i * 3 + 1] = v.y; pos?[i * 3 + 2] = v.z }
    for (i, v) in m.normals.enumerated() { nor?[i * 3] = v.x; nor?[i * 3 + 1] = v.y; nor?[i * 3 + 2] = v.z }
    for (i, v) in m.uvs.enumerated() { uv?[i * 2] = v.x; uv?[i * 2 + 1] = v.y }
    if let idx = idx { m.indices.withUnsafeBufferPointer { idx.update(from: $0.baseAddress!, count: m.indices.count) } }
}

@_cdecl("mp_mesh_colors") public func mp_mesh_colors(_ p: OpaquePointer?, _ out: UnsafeMutablePointer<UInt8>?) {
    guard let h = meshOf(p), let out = out else { return }
    h.colors.withUnsafeBufferPointer { out.update(from: $0.baseAddress!, count: h.colors.count) }
}

@_cdecl("mp_mesh_free") public func mp_mesh_free(_ p: OpaquePointer?) {
    guard let p = p else { return }
    Unmanaged<MeshHandle>.fromOpaque(UnsafeRawPointer(p)).release()
}

@_cdecl("mp_palette_rgba") public func mp_palette_rgba(_ out: UnsafeMutablePointer<UInt8>?, _ cap: Int32) -> Int32 {
    let b = Palette3D.bitmap.animeGraded()
    if let out = out, Int(cap) >= b.px.count { b.px.withUnsafeBufferPointer { out.update(from: $0.baseAddress!, count: b.px.count) } }
    return Int32(b.w * 65536 + b.h)
}

func lookOf(_ r: MPPerson) -> Look {
    var l = Look()
    l.skin = hexString(r.skin); l.hair = hexString(r.hair); l.shirt = hexString(r.shirt); l.pants = hexString(r.pants); l.shoes = hexString(r.shoes)
    l.style = Int(r.style)
    let model = read(r.model)
    l.model = model.isEmpty ? nil : model
    return l
}

/// A person's rig (cached by look); a character model not rigged yet is drawn as the everyday figure.
func rigOf(_ r: MPPerson, lite: Bool) -> (rig: Rig, colors: [UInt8])? {
    var l = lookOf(r)
    let child = r.flags & MP_CHILD != 0, female = r.flags & MP_FEMALE != 0
    let held = read(r.held)
    let key = "\(l.skin)\(l.hair)\(l.shirt)\(l.pants)\(l.shoes)\(l.style)\(l.model ?? "")\(held)\(child)\(female)\(lite)"
    if let c = rigCache[key] { return c }
    if CharacterModels.of(l.model) != nil { l.model = nil }        // not rigged yet: the everyday figure
    // no ink shells: the page draws one clean outline round the whole figure instead (web/js/main.js)
    guard let rig = Figure3D.animeRig(l, held: held, child: child, female: female, kind: .moe, lite: lite, ink: nil) else { return nil }
    if rigCache.count > 4000 { rigCache = [:] }
    let entry = (rig, MeshHandle.colors(rig.mesh, picture: palette))
    rigCache[key] = entry
    return entry
}

@_cdecl("mp_person_mesh") public func mp_person_mesh(_ p: UnsafeRawPointer?, _ clip: UnsafePointer<CChar>?, _ t: Float, _ lite: Int32) -> OpaquePointer? {
    guard let p = p else { return nil }
    let r = p.load(as: MPPerson.self)
    guard let (rig, colors) = rigOf(r, lite: lite != 0) else { return nil }
    let name = clip.map { String(cString: $0) } ?? "idle"
    let m = rig.posed(rig.clip(name) == nil ? "idle" : name, at: t)
    return OpaquePointer(Unmanaged.passRetained(MeshHandle(m, colors: colors)).toOpaque())
}

@_cdecl("mp_person_glb") public func mp_person_glb(_ p: UnsafeRawPointer?, _ out: UnsafeMutablePointer<UInt8>?, _ cap: Int32) -> Int32 {
    guard let p = p else { return 0 }
    let r = p.load(as: MPPerson.self)
    guard let rig = rigOf(r, lite: false)?.rig else { return 0 }
    let d = GLTF.glb(rig, name: "person_\(r.id)")
    if let out = out, Int(cap) >= d.count { d.copyBytes(to: out, count: d.count) }
    return Int32(d.count)
}
