import Foundation
import MoonPixelCore

// Famous battles and the wars of the world, for the web panels (JSON) and the battlefield (packed floats).

struct BattleGeneralOut: Encodable { let key, zh: String; let rarity: Int }
struct BattleSideOut: Encodable {
    let zh, color: String; let generals: [BattleGeneralOut]; let infantry, archers, cavalry: Int
    init(_ s: BattleSide) {
        zh = s.zh; color = s.color; infantry = s.infantry; archers = s.archers; cavalry = s.cavalry
        generals = s.generals.compactMap { k in Legends.byKey[k].map { BattleGeneralOut(key: k, zh: $0.zh, rarity: $0.rarity.rawValue) } }
    }
}
struct BattleOut: Encodable {
    let key, zh, year, place, history: String; let historic: Int
    let sides: [BattleSideOut]; let tactics: [String]
    init(_ b: FamousBattle) {
        key = b.key; zh = b.zh; year = b.yearLabel; place = b.placeZh; history = b.historyZh; historic = b.historic
        sides = b.sides.map(BattleSideOut.init); tactics = b.tactics.map { $0.noteZh }
    }
}

@_cdecl("mp_battles") public func mp_battles() -> UnsafePointer<CChar> { hand(json(Society.famousBattles.map(BattleOut.init))) }

/// Fight a famous battle near (x, z) tiles; 1 if it began.
@_cdecl("mp_battle_start") public func mp_battle_start(_ p: OpaquePointer?, _ key: UnsafePointer<CChar>?, _ x: Float, _ z: Float, _ scale: Float) -> Int32 {
    guard let s = world(p)?.society, let k = key.map({ String(cString: $0) }), let b = Society.famousBattle(k) else { return 0 }
    return s.startBattle(b, near: Vec2(Double(x) * 16, Double(z) * 16), scale: Double(max(0.25, min(4, scale)))) ? 1 : 0
}

struct CustomSideIn: Decodable { let zh: String?; let color: String?; let generals: [String]; let infantry, archers, cavalry: Int }
/// A free battle: JSON [side, side] with generals (legend keys) and troops.
@_cdecl("mp_battle_custom") public func mp_battle_custom(_ p: OpaquePointer?, _ spec: UnsafePointer<CChar>?, _ x: Float, _ z: Float) -> Int32 {
    guard let s = world(p)?.society, let t = spec.map({ String(cString: $0) }),
          let sides = try? JSONDecoder().decode([CustomSideIn].self, from: Data(t.utf8)), sides.count == 2 else { return 0 }
    let names = ["红军", "蓝军"], colors = ["#d8483a", "#3a5ad8"]
    let out = sides.enumerated().map { i, c in
        let g = c.generals.filter { Legends.byKey[$0] != nil }
        let first = g.first.flatMap { Legends.byKey[$0]?.zh }
        return BattleSide(zh: c.zh ?? (first.map { "\($0)军" } ?? names[i]), en: names[i], color: c.color ?? colors[i], generals: g,
                          infantry: max(0, min(300, c.infantry)), archers: max(0, min(300, c.archers)), cavalry: max(0, min(300, c.cavalry)))
    }
    return s.startCustomBattle(sides: out, near: Vec2(Double(x) * 16, Double(z) * 16)) ? 1 : 0
}

@_cdecl("mp_battle_stop") public func mp_battle_stop(_ p: OpaquePointer?) { world(p)?.society.stopBattle() }

struct BattleStateOut: Encodable {
    let key, zh, year, history: String; let historic: Int; let custom: Bool
    let t: Double; let over: Bool; let winner: Int?
    let morale: [Double]; let alive, fallen, start: [Int]
    let sides: [BattleSideOut]; let log: [String]
    let x, z: Float
}
@_cdecl("mp_battle_state") public func mp_battle_state(_ p: OpaquePointer?) -> UnsafePointer<CChar> {
    guard let s = world(p)?.society, let r = s.realm.battle else { return hand("null") }
    let b = r.battle
    return hand(json(BattleStateOut(key: b.key, zh: b.zh, year: b.yearLabel, history: b.historyZh, historic: b.historic, custom: r.custom,
                                    t: r.t, over: r.over, winner: r.winner, morale: r.morale,
                                    alive: [r.alive(0), r.alive(1)], fallen: [r.fallen(0), r.fallen(1)], start: r.startCount,
                                    sides: b.sides.map(BattleSideOut.init), log: Array(r.log.suffix(8)),
                                    x: Float(r.origin.x / 16), z: Float(r.origin.y / 16))))
}

nonisolated(unsafe) let legendIndex: [String: Int] = Dictionary(uniqueKeysWithValues: Legends.all.enumerated().map { ($1.key, $0) })

/// The fighters, 8 floats each: x, z (tiles), side, kind, facing (radians), flags (1 alive, 2 fled, 4 moving),
/// seconds since its last blow, legend index (-1 none). Returns how many were written.
@_cdecl("mp_battle_fighters") public func mp_battle_fighters(_ p: OpaquePointer?, _ out: UnsafeMutablePointer<Float>?, _ cap: Int32) -> Int32 {
    guard let s = world(p)?.society, let r = s.realm.battle, let out else { return 0 }
    var n = 0
    for f in r.fighters where !f.fled || f.alive {
        if n >= Int(cap) { break }
        let o = out + n * 8
        o[0] = Float(f.pos.x / 16); o[1] = Float(f.pos.y / 16)
        o[2] = Float(f.side); o[3] = Float(f.kind.rawValue)
        o[4] = Float(atan2(f.facing.y, f.facing.x))
        o[5] = Float((f.alive ? 1 : 0) | (f.fled ? 2 : 0) | (f.moving ? 4 : 0))
        o[6] = Float(min(99, r.t - f.striking))
        o[7] = Float(f.legend.flatMap { legendIndex[$0] } ?? -1)
        n += 1
    }
    return Int32(n)
}

struct ResultOut: Encodable { let key, zh: String; let winner: Int?; let historic: Int; let fallen, start: [Int]; let sides: [String]; let day: Int }
struct WarOut: Encodable { let a, b, ca, cb: String; let days: Int }
struct LegionOut: Encodable { let nation, color, state: String; let count: Int; let morale: Double; let x, z: Float }
struct FieldOut: Encodable { let key: String; let fallen: Int; let x, z: Float; let day: Int; let names: [String] }
struct WarsOut: Encodable { let wars: [WarOut]; let legions: [LegionOut]; let fields: [FieldOut]; let results: [ResultOut]; let fallen: Int }

/// The wars going on, the armies in the field, the latest battles fought and the famous battles refought.
@_cdecl("mp_wars") public func mp_wars(_ p: OpaquePointer?) -> UnsafePointer<CChar> {
    guard let s = world(p)?.society else { return hand("null") }
    let realm = s.realm, now = s.world.time
    let name = { (id: Int) -> String in realm.nation(id)?.name(zh: true) ?? "#\(id)" }
    let wars = realm.relations.filter { $0.state == 1 }.map {
        WarOut(a: name($0.a), b: name($0.b), ca: realm.nation($0.a)?.color ?? "#888", cb: realm.nation($0.b)?.color ?? "#888", days: Int((now - $0.since) / MP.daySeconds))
    }
    let legions = s.legionInfos().map { LegionOut(nation: name($0.nation), color: $0.color, state: $0.state, count: $0.count, morale: $0.morale, x: Float($0.pos.x / 16), z: Float($0.pos.y / 16)) }
    let fields = realm.ledger.battles.reversed().prefix(12).map { b in
        FieldOut(key: b.key, fallen: b.total, x: Float(b.x / 16), z: Float(b.y / 16), day: Int(b.last / MP.daySeconds) + 1, names: b.nations.map(name))
    }
    let results = (realm.battleLog ?? []).reversed().map {
        ResultOut(key: $0.key, zh: $0.zh, winner: $0.winner, historic: $0.historic, fallen: $0.fallen, start: $0.start, sides: $0.sides, day: Int($0.at / MP.daySeconds) + 1)
    }
    return hand(json(WarsOut(wars: wars, legions: legions, fields: Array(fields), results: Array(results), fallen: realm.ledger.total)))
}
