import Foundation
import MoonPixelCore

// What a browser needs on top of the PC bridge's functions.

/// Memory for JavaScript to pass arrays through (the core's own allocator, so `mp_dealloc` frees it).
@_cdecl("mp_alloc") public func mp_alloc(_ bytes: Int32) -> UnsafeMutableRawPointer? {
    UnsafeMutableRawPointer.allocate(byteCount: Int(max(1, bytes)), alignment: 16)
}
@_cdecl("mp_dealloc") public func mp_dealloc(_ p: UnsafeMutableRawPointer?) { p?.deallocate() }

/// The anime atlas the cut-outs (part 2 of a chunk: plants, rocks) are drawn from: writes width * height * 4
/// bytes when `out` is big enough; returns width * 65536 + height.
@_cdecl("mp_atlas_rgba") public func mp_atlas_rgba(_ out: UnsafeMutablePointer<UInt8>?, _ cap: Int32) -> Int32 {
    let b = AnimeArt.atlas
    if let out = out, Int(cap) >= b.px.count { b.px.withUnsafeBufferPointer { out.update(from: $0.baseAddress!, count: b.px.count) } }
    return Int32(b.w * 65536 + b.h)
}

/// The size of `MPPerson` as this build lays it out (88, as in moonpixel.h).
@_cdecl("mp_person_size") public func mp_person_size() -> Int32 { Int32(MemoryLayout<MPPerson>.stride) }

/// A person as iOS draws them in its plain (non-anime) 3D look: the rounded block figure, in one of four
/// frames (0 standing, 1 and 2 the steps of a walk, 3 working), feet at the origin, facing +z. Coloured from
/// the palette picture through its texture coordinates (v from the bottom). Free with mp_mesh_free.
@_cdecl("mp_person_block_mesh") public func mp_person_block_mesh(_ p: UnsafeRawPointer?, _ frame: Int32) -> OpaquePointer? {
    guard let p = p else { return nil }
    let r = p.load(as: MPPerson.self)
    var l = lookOf(r)
    if CharacterModels.of(l.model) == nil { l.model = nil }
    let m = Figure3D.human(l, frame: Int(max(0, min(3, frame))), held: read(r.held), child: r.flags & MP_CHILD != 0, female: r.flags & MP_FEMALE != 0)
    guard !m.isEmpty else { return nil }
    return OpaquePointer(Unmanaged.passRetained(MeshHandle(m, colors: [])).toOpaque())
}
