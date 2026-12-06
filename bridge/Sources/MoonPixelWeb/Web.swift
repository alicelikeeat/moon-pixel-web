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

// MARK: legends and summons (Gacha.swift), as JSON for the page

/// The last string handed out (kept until the next one, so the page can read it).
nonisolated(unsafe) var lastString: UnsafeMutablePointer<CChar>?
func hand(_ s: String) -> UnsafePointer<CChar> {
    if let p = lastString { free(p) }
    lastString = strdup(s)
    return UnsafePointer(lastString!)
}
func json<T: Encodable>(_ v: T) -> String { (try? JSONEncoder().encode(v)).map { String(decoding: $0, as: UTF8.self) } ?? "null" }

struct LegendOut: Encodable {
    let key, zh, en, years, yearsEn, regionZh, regionEn, titleZh, titleEn, rarity, role, blurbZh, blurbEn, color: String
    let rank: Int
    /// The look, to model the figure for the card: colours as #rrggbb, the hair style, what they carry.
    let skin, hair, shirt, pants, shoes, held: String
    let style: Int
    let female: Bool
    init(_ l: Legend) {
        let k = l.look
        skin = k.skin; hair = k.hair; shirt = k.shirt; pants = k.pants; shoes = k.shoes; style = k.style; held = l.held; female = l.female
        key = l.key; zh = l.zh; en = l.en; years = l.years; yearsEn = l.yearsEn; regionZh = l.regionZh; regionEn = l.regionEn
        titleZh = l.titleZh; titleEn = l.titleEn; rarity = l.rarity.label; role = l.role.rawValue; blurbZh = l.blurbZh; blurbEn = l.blurbEn
        color = l.rarity.color; rank = l.rarity.rawValue
    }
}

/// Every legend: [{key, zh, en, years, rarity ("PrimeGod"...), rank (0 SP ... 4 PrimeGod), role, blurbZh, ...}].
@_cdecl("mp_legends") public func mp_legends() -> UnsafePointer<CChar> { hand(json(Legends.all.map(LegendOut.init))) }

struct GachaOut: Encodable {
    let crystals, cost, pulls, sinceUR, sinceGod, sincePrime: Int
    let cards: [LegendCardOut]
    let ore: [String: Int]
    let rates: [String: Int]
}
struct LegendCardOut: Encodable { let key: String; let copies: Int; let alive: Bool; let agent: Int? }

/// Crystals, guarantees, the cards owned, the ore carried and what it trades for.
@_cdecl("mp_gacha_state") public func mp_gacha_state(_ p: OpaquePointer?) -> UnsafePointer<CChar> {
    guard let s = world(p)?.society else { return hand("null") }
    let g = s.gacha
    let cards = g.cards.values.sorted { $0.key < $1.key }.map { c in
        LegendCardOut(key: c.key, copies: c.copies, alive: c.agent.flatMap { s.agents[$0] }?.alive == true, agent: c.agent)
    }
    let ore = Dictionary(uniqueKeysWithValues: GachaState.oreRates.keys.map { ($0, Int((s.realm.player.goods?[$0] ?? 0).rounded(.down))) })
    return hand(json(GachaOut(crystals: g.crystals, cost: GachaState.cost, pulls: g.pulls, sinceUR: g.sinceUR, sinceGod: g.sinceGod,
                              sincePrime: g.sincePrime, cards: cards, ore: ore, rates: GachaState.oreRates)))
}

struct PullOut: Encodable { let key, rarity: String; let rank: Int; let new: Bool; let pity: String? }

/// Summon `n` legends near (x, z) (tiles): a JSON list of what came, or null when crystals are short.
@_cdecl("mp_gacha_summon") public func mp_gacha_summon(_ p: OpaquePointer?, _ n: Int32, _ x: Float, _ z: Float) -> UnsafePointer<CChar> {
    guard let s = world(p)?.society, let got = s.gachaSummon(Int(n), near: Vec2(Double(x) * 16, Double(z) * 16)) else { return hand("null") }
    return hand(json(got.map { PullOut(key: $0.key, rarity: $0.rarity.label, rank: $0.rarity.rawValue, new: $0.new, pity: $0.pity) }))
}

/// Trade carried ore ("moon_ore", "gold_ore") for crystals: returns the crystals gained.
@_cdecl("mp_gacha_trade") public func mp_gacha_trade(_ p: OpaquePointer?, _ ore: UnsafePointer<CChar>?, _ count: Int32) -> Int32 {
    guard let s = world(p)?.society, let ore = ore else { return 0 }
    return Int32(s.gachaTrade(String(cString: ore), count: Int(count)))
}

/// Where a resident is now (tiles; NaN when gone), to fly the camera to a summoned legend.
@_cdecl("mp_agent_xz") public func mp_agent_xz(_ p: OpaquePointer?, _ id: Int32, _ out: UnsafeMutablePointer<Float>?) {
    guard let out = out else { return }
    guard let a = world(p)?.society.agents[Int(id)], a.alive else { out[0] = .nan; out[1] = .nan; return }
    out[0] = Float(a.pos.x / 16); out[1] = Float(a.pos.y / 16)
}

// MARK: diagnostics (the smoke test prints these)

struct DebugOut: Encodable {
    let agents, withNav, withTask, withPath, travelling, stunned, following, sleeping, legion: Int
    let acts: [String: Int], stages: [String: Int]
    let pathCalls, pathFails, pathExpanded: Int
    let failActs: [String: Int]
    let time: Double
    let sampleThink: [Double]
}
@_cdecl("mp_debug") public func mp_debug(_ p: OpaquePointer?) -> UnsafePointer<CChar> {
    guard let s = world(p)?.society else { return hand("null") }
    let live = s.agents.values.filter { $0.alive }.sorted { $0.id < $1.id }
    var acts: [String: Int] = [:], stages: [String: Int] = [:]
    for a in live { if let t = a.task { acts[t.act, default: 0] += 1; stages["\(t.act):\(t.stage)", default: 0] += 1 } }
    let now = s.world.time
    let out = DebugOut(agents: live.count,
                       withNav: live.filter { s.settlements[$0.sid]?.nav != nil }.count,
                       withTask: live.filter { $0.task != nil }.count,
                       withPath: live.filter { !$0.path.isEmpty }.count,
                       travelling: live.filter { $0.travelling }.count,
                       stunned: live.filter { now < $0.stunUntil }.count,
                       following: live.filter { now < $0.followUntil }.count,
                       sleeping: live.filter { $0.sleeping }.count,
                       legion: live.filter { $0.legion != nil }.count,
                       acts: acts, stages: stages,
                       pathCalls: PathGrid.calls, pathFails: PathGrid.fails, pathExpanded: PathGrid.expanded,
                       failActs: Society.failActs, time: now,
                       sampleThink: live.prefix(6).map { $0.thinkT })
    return hand(json(out))
}

// MARK: what stands in the world besides the ground and the people: roofs, monuments, animals, legion
// standards, war machines (the iOS 3D view draws these the same way, from the same core models)

struct PropOut: Encodable {
    let id: String      // the same thing keeps its id
    let key: String     // its model (mp_prop_mesh); things built alike share one
    let x, y, z, yaw: Float
}
/// Model makers by key, filled while listing (a model is only asked for after it has been listed).
nonisolated(unsafe) var propMakers: [String: () -> Mesh3D] = [:]

@_cdecl("mp_props") public func mp_props(_ p: OpaquePointer?, _ x: Float, _ z: Float, _ half: Float) -> UnsafePointer<CChar> {
    guard let s = world(p)?.society else { return hand("[]") }
    let w = s.world
    if propMakers.count > 3000 { propMakers = [:] }
    func ground(_ v: Vec2) -> Float { Terrain3D.groundY(world: w, at: v) }
    var out: [PropOut] = []
    let cx = Int(x), cz = Int(z), h = Int(half)
    let reach = Double(half) * 16, centre = Vec2(Double(x) * 16, Double(z) * 16)
    if w.depth == 0 {
        for r in s.roofs(minX: cx - h, minY: cz - h, maxX: cx + h, maxY: cz + h) {
            let key = "roof:\(r.nation):\(r.w):\(r.h)"
            if propMakers[key] == nil { let n = r.nation, rw = r.w, rh = r.h; propMakers[key] = { Figure3D.roof(nation: n, w: rw, h: rh) } }
            var y: Float = -100
            for t in [TilePos(r.x, r.y), TilePos(r.x + r.w - 1, r.y), TilePos(r.x, r.y + r.h - 1), TilePos(r.x + r.w - 1, r.y + r.h - 1)] { y = max(y, ground(t.center)) }
            out.append(PropOut(id: "roof\(r.building)", key: key, x: Float(r.x), y: y + 1.5, z: Float(r.y), yaw: 0))
        }
        for m in s.monuments(near: TilePos(cx, cz), reach: h + 64) {
            for (i, piece) in Figure3D.livePieces(for: m).enumerated() {
                let key = "mon:" + piece.key
                if propMakers[key] == nil { propMakers[key] = piece.mesh }
                let mid = Vec2(Double(Float(m.x) + piece.x + piece.w / 2), Double(Float(m.y) + piece.z + piece.d / 2)) * 16
                out.append(PropOut(id: "mon\(m.id):\(i):\(m.removed?.count ?? 0)", key: key, x: Float(m.x) + piece.x, y: ground(mid), z: Float(m.y) + piece.z, yaw: 0))
            }
        }
        for a in s.realm.fauna.animals where abs(a.pos.x - centre.x) < reach && abs(a.pos.y - centre.y) < reach {
            let sp = a.species
            for f in 0...1 { let key = "animal:\(a.kind):\(f)"; if propMakers[key] == nil { propMakers[key] = { Figure3D.animal(sp, frame: f) } } }
            let d = a.to - a.pos
            let face = a.moving && d.length > 1 ? d : Vec2(a.facing, 0.4)
            out.append(PropOut(id: "a\(a.id)", key: "animal:\(a.kind):\(a.moving ? 1 : 0)", x: Float(a.pos.x / 16), y: ground(a.pos), z: Float(a.pos.y / 16), yaw: Float(atan2(face.x, face.y))))
        }
        for l in s.legionInfos() where abs(l.pos.x - centre.x) < reach * 1.5 && abs(l.pos.y - centre.y) < reach * 1.5 {
            let key = "std:\(l.color)"
            if propMakers[key] == nil { let c = l.color; propMakers[key] = { Figure3D.standard(color: RGBA(hex: c)) } }
            out.append(PropOut(id: "std\(l.id)", key: key, x: Float(l.pos.x / 16), y: ground(l.pos), z: Float(l.pos.y / 16), yaw: 0))
        }
        if s.realm.transportBox != nil {
            for v in s.net.vehicles where v.pos.distance(to: centre) <= reach + 160 {
                let key: String
                if v.kind == .car, let paint = v.paint {
                    let cm = v.carModel
                    key = "car:\(cm.rawValue):\(paint)"
                    if propMakers[key] == nil { propMakers[key] = { Figure3D.car(cm, paint: paint) } }
                } else {
                    let k = v.kind
                    key = "vehicle:\(k.rawValue)"
                    if propMakers[key] == nil { propMakers[key] = { Figure3D.vehicle(k) } }
                }
                let base: Float = v.kind.mode == .water ? ground(v.pos) + 0.35 : ground(v.pos)
                out.append(PropOut(id: "v\(v.id)", key: key, x: Float(v.x / 16), y: base + Float(v.z), z: Float(v.y / 16), yaw: Float(-v.heading)))
            }
        }
        for m in s.machinesInView() where abs(m.pos.x - centre.x) < reach * 1.5 && abs(m.pos.y - centre.y) < reach * 1.5 {
            let key = "machine:\(m.kind):\(m.color)"
            if propMakers[key] == nil { let k = m.kind, c = m.color; propMakers[key] = { Figure3D.machine(k, color: RGBA(hex: c)) } }
            let lift: Float = m.layer == .nearSpace ? 14 : (m.layer == .highAir ? 9 : (m.layer == .lowAir ? 5 : 0))
            out.append(PropOut(id: "m\(m.id)", key: key, x: Float(m.pos.x / 16), y: ground(m.pos) + lift, z: Float(m.pos.y / 16), yaw: 0))
        }
    }
    return hand(json(out))
}

/// The model listed under `key` (by mp_props): positions in tiles from its corner, coloured from the palette.
@_cdecl("mp_prop_mesh") public func mp_prop_mesh(_ key: UnsafePointer<CChar>?) -> OpaquePointer? {
    guard let key = key, let make = propMakers[String(cString: key)] else { return nil }
    let m = make()
    guard !m.isEmpty else { return nil }
    return OpaquePointer(Unmanaged.passRetained(MeshHandle(m, colors: [])).toOpaque())
}


// MARK: panels: the time and weather, nations, towns, the chronicle, the map

struct StatusOut: Encodable {
    let time, hour: Double
    let day, year: Int
    let night: Bool
    let weather: String
    let fall: Int, thunder: Bool, dim: Double
    let population, nations, towns: Int
}
@_cdecl("mp_status") public func mp_status(_ p: OpaquePointer?, _ x: Float, _ z: Float) -> UnsafePointer<CChar> {
    guard let s = world(p)?.society else { return hand("null") }
    let w = s.world
    let wx = s.weather(at: Vec2(Double(x) * 16, Double(z) * 16))
    let day = Int(w.time / MP.daySeconds)
    return hand(json(StatusOut(time: w.time, hour: w.hour, day: day, year: Int(w.time / MP.year) + 1, night: w.isNight, weather: s.weatherName,
                               fall: wx.fall, thunder: wx.thunder, dim: wx.dim, population: s.agents.count,
                               nations: s.realm.nations.filter { ($0.status ?? 0) != 2 }.count,
                               towns: s.settlements.values.filter { !$0.abandoned }.count)))
}

struct NationOut: Encodable {
    let id: Int, name, color, leader, tech: String
    let pop, towns, soldiers: Int
    let food, pressure, fatigue, share: Double
    let landless, atWar: Bool
    let allies, foes: [String]
    let founder: String?
    let legends: Int
    let crystals: Int
    let ruler: String?
}
struct RelationOut: Encodable { let a, b, ca, cb: String; let state: Int; let value: Double; let pact: Bool }
struct NationsOut: Encodable { let nations: [NationOut]; let relations: [RelationOut] }
@_cdecl("mp_nations") public func mp_nations(_ p: OpaquePointer?) -> UnsafePointer<CChar> {
    guard let s = world(p)?.society else { return hand("null") }
    let legendsBy = Dictionary(grouping: s.agents.values.filter { $0.alive && $0.legend != nil }, by: { $0.nation ?? 0 }).mapValues { $0.count }
    let ns = s.nationInfos().map { i in
        NationOut(id: i.id, name: i.name, color: i.color, leader: i.leader, tech: i.tech, pop: i.pop, towns: i.towns, soldiers: i.soldiers,
                  food: i.food, pressure: i.pressure, fatigue: i.fatigue, share: i.share, landless: i.landless, atWar: i.atWar,
                  allies: i.allies.map { $0.name }, foes: i.foes,
                  founder: s.realm.nation(i.id)?.founder.flatMap { Legends.byKey[$0]?.zh }, legends: legendsBy[i.id] ?? 0,
                  crystals: s.gacha.treasury?[i.id] ?? 0,
                  ruler: s.realm.nation(i.id).flatMap { s.agents[$0.leader] }.flatMap { s.legend(of: $0) }.map { "\($0.zh)（\($0.rarity.label)）" })
    }
    let rels = s.realm.relations.compactMap { r -> RelationOut? in
        guard let a = s.realm.nation(r.a), let b = s.realm.nation(r.b), (a.status ?? 0) != 2, (b.status ?? 0) != 2 else { return nil }
        return RelationOut(a: a.name(zh: true), b: b.name(zh: true), ca: a.color, cb: b.color, state: r.state, value: r.value, pact: r.pact)
    }
    return hand(json(NationsOut(nations: ns, relations: rels)))
}

struct TownOut: Encodable { let id: Int; let name, nation, color, kind: String; let capital: Bool; let pop: Int; let x, y, z: Float }
/// Every living town: where it is (tiles), whose it is, how many live there.
@_cdecl("mp_towns") public func mp_towns(_ p: OpaquePointer?) -> UnsafePointer<CChar> {
    guard let s = world(p)?.society else { return hand("[]") }
    let out = s.settlements.values.filter { !$0.abandoned }.sorted { $0.id < $1.id }.map { t -> TownOut in
        let n = t.nation.flatMap { s.realm.nation($0) }
        return TownOut(id: t.id, name: t.name(zh: true), nation: n?.name(zh: true) ?? "", color: n?.color ?? "#ffffff",
                       kind: s.cityInfo(t.id)?.kindName ?? "", capital: n?.capital == t.id, pop: t.members.count,
                       x: Float(t.center.x) + 0.5, y: Terrain3D.groundY(world: s.world, at: t.center.center), z: Float(t.center.y) + 0.5)
    }
    return hand(json(out))
}

struct CityOut: Encodable {
    let id: Int; let name, nation, color, kindName, former: String
    let capital, siege: Bool
    let pop, soldiers, homeless, beds: Int
    let stocks: [[String]]; let landmarks: [String]; let history: [String]
    let governance, unrest: Double
    let levels: [Int]
    let legends: [String]
}
@_cdecl("mp_city") public func mp_city(_ p: OpaquePointer?, _ sid: Int32) -> UnsafePointer<CChar> {
    guard let s = world(p)?.society, let c = s.cityInfo(Int(sid)), let t = s.settlements[Int(sid)] else { return hand("null") }
    let people = t.members.compactMap { s.agents[$0] }.filter { $0.alive }
    let levels = people.map { s.level(of: $0) }.sorted(by: >)
    return hand(json(CityOut(id: c.id, name: c.name, nation: c.nation, color: c.color, kindName: c.kindName, former: c.former,
                             capital: c.capital, siege: c.siege, pop: c.pop, soldiers: c.soldiers, homeless: c.homeless, beds: c.beds,
                             stocks: c.stocks.map { [$0.0, "\($0.1)"] }, landmarks: c.landmarks.map { $0.function.isEmpty ? $0.name : "\($0.name)（\($0.function)）" }, history: c.history,
                             governance: c.governance, unrest: c.unrest, levels: Array(levels.prefix(200)),
                             legends: people.compactMap { s.legend(of: $0).map { "\($0.zh)（\($0.rarity.label)）" } })))
}

struct ChronOut: Encodable { let t: Double; let day: Int; let text, place, kind: String; let major, gone: Bool; let x, z: Float }
@_cdecl("mp_chronicle") public func mp_chronicle(_ p: OpaquePointer?, _ majorOnly: Int32, _ limit: Int32) -> UnsafePointer<CChar> {
    guard let s = world(p)?.society else { return hand("[]") }
    let out = s.chronicleView(majorOnly: majorOnly != 0, limit: Int(max(1, limit))).map { v in
        ChronOut(t: v.entry.t, day: Int(v.entry.t / MP.daySeconds) + 1, text: v.entry.text, place: v.place, kind: v.entry.kind,
                 major: v.entry.major, gone: v.gone, x: Float(v.entry.x / 16), z: Float(v.entry.y / 16))
    }
    return hand(json(out))
}

nonisolated(unsafe) let worldMap = WorldMap()
nonisolated(unsafe) var mapPicture: [UInt8] = []
struct MapOut: Encodable {
    struct Marker: Encodable { let kind, name, color: String; let fx, fy: Double; let x, z: Int }
    let w, h: Int; let markers: [Marker]
    /// The tiles the picture covers: from (ox, oz), `span` tiles across and down.
    let ox, oz, span: Int
}
/// Paint the map round (x, z) tiles, `reach` chunks each way, political (nations) or terrain; the picture is
/// then copied with mp_map_pixels.
@_cdecl("mp_map") public func mp_map(_ p: OpaquePointer?, _ x: Float, _ z: Float, _ reach: Int32, _ political: Int32) -> UnsafePointer<CChar> {
    guard let s = world(p)?.society else { return hand("null") }
    worldMap.political = political != 0
    let (b, marks) = worldMap.render(s, centre: TilePos(Int(x), Int(z)), reach: Int(max(2, min(200, reach))), zh: true)
    mapPicture = b.px
    return hand(json(MapOut(w: b.w, h: b.h, markers: marks.map { .init(kind: $0.kind.rawValue, name: $0.name, color: $0.color, fx: $0.fx, fy: $0.fy, x: $0.tile.x, z: $0.tile.y) },
                            ox: worldMap.origin.x * 32, oz: worldMap.origin.y * 32, span: worldMap.side * 32)))
}
@_cdecl("mp_map_pixels") public func mp_map_pixels(_ out: UnsafeMutablePointer<UInt8>?, _ cap: Int32) -> Int32 {
    if let out = out, Int(cap) >= mapPicture.count { mapPicture.withUnsafeBufferPointer { out.update(from: $0.baseAddress!, count: mapPicture.count) } }
    return Int32(mapPicture.count)
}

// MARK: saving in the browser: the whole world as one JSON (the page packs it and keeps it in IndexedDB)

struct WebSave: Codable {
    var format = 1
    var seed: Int
    var world: OpenWorld.Snapshot
    var society: Society.Snapshot
    /// Every chunk that differs from what the generator makes (Chunk.encoded()).
    var chunks: [Data]
}

/// The world as one save (JSON, NUL-terminated); its byte length (without the NUL) in `len`.
@_cdecl("mp_save") public func mp_save(_ p: OpaquePointer?, _ len: UnsafeMutablePointer<Int32>?) -> UnsafePointer<CChar>? {
    guard let s = world(p)?.society else { return nil }
    let w = s.world
    let save = WebSave(seed: w.seed, world: w.snapshot(), society: s.snapshot(), chunks: w.changedChunks())
    guard let data = try? JSONEncoder().encode(save) else { return nil }
    len?.pointee = Int32(data.count)
    if let p = lastString { free(p) }
    let buf = malloc(data.count + 1)!.assumingMemoryBound(to: CChar.self)
    data.withUnsafeBytes { buf.update(from: $0.bindMemory(to: CChar.self).baseAddress!, count: data.count) }
    buf[data.count] = 0
    lastString = buf
    return UnsafePointer(buf)
}

/// A world from a save made by mp_save (`len` bytes at `bytes`); nil when it cannot be read.
@_cdecl("mp_world_load") public func mp_world_load(_ bytes: UnsafePointer<UInt8>?, _ len: Int32) -> OpaquePointer? {
    guard let bytes = bytes, len > 0,
          let save = try? JSONDecoder().decode(WebSave.self, from: Data(bytes: bytes, count: Int(len))), save.format <= 1 else { return nil }
    let w = OpenWorld(seed: save.seed, budget: MemoryBudget(overrideMB: 512))
    w.restore(save.world)
    w.adoptChunks(save.chunks)
    let s = Society(world: w, seed: save.seed)
    s.zh = true
    s.restore(save.society)
    return OpaquePointer(Unmanaged.passRetained(WorldHandle(s)).toOpaque())
}
