// The game runs here, off the page's thread: the core (MoonPixelWeb.wasm, the same Swift code as iOS and PC)
// ticks the world, and this worker hands the page what to draw: chunk meshes on request, people every frame.
import { WASI, File, OpenFile, ConsoleStdout } from './vendor/wasi/index.js';

const PERSON = 88;            // sizeof(MPPerson)
const MAX_PEOPLE = 160;
const NEAR = 14;              // tiles: full model inside, the lighter crowd model outside
const MP_MOVING = 1, MP_SLEEPING = 2, MP_WORKING = 4;

let X, mem, world = 0;
let speed = 1, paused = false;
let style = 'block';          // 'block': iOS's plain 3D figures (shared models, four frames); 'anime': rigged anime figures
const sentModels = new Set(); // block models the page already has, by key
let focus = { x: 0, z: 0, half: 112 };
const queue = [];             // chunk requests
const posedAt = new Map();    // person id -> real time last posed
const shape = new Map();      // person id -> "vertices/indices" last sent
const clips = {};

const u8 = (p, n) => new Uint8Array(mem.buffer, p, n);
const f32 = (p, n) => new Float32Array(mem.buffer, p, n);
const u32 = (p, n) => new Uint32Array(mem.buffer, p, n);
const cstr = (s) => { const b = new TextEncoder().encode(s + '\0'); const p = X.mp_alloc(b.length); u8(p, b.length).set(b); return p; };
const readCstr = (p) => { const a = new Uint8Array(mem.buffer); let e = p; while (a[e]) e++; return new TextDecoder().decode(a.subarray(p, e)); };

/** A mesh handed out by the core, copied out of wasm memory and freed. */
function takeMesh(m, want) {
  if (!m) return null;
  const counts = X.mp_alloc(8);
  X.mp_mesh_counts(m, counts, counts + 4);
  const [vc, ic] = new Int32Array(mem.buffer, counts, 2);
  X.mp_dealloc(counts);
  if (!vc || !ic) { X.mp_mesh_free(m); return null; }
  const pos = X.mp_alloc(vc * 12), nor = X.mp_alloc(vc * 12), uv = X.mp_alloc(vc * 8), idx = X.mp_alloc(ic * 4);
  X.mp_mesh_copy(m, pos, nor, uv, idx);
  const out = { vc, ic, pos: f32(pos, vc * 3).slice() };
  if (want.uv) out.uv = f32(uv, vc * 2).slice();
  if (want.nor) out.nor = f32(nor, vc * 3).slice();
  if (want.idx) out.idx = u32(idx, ic).slice();
  if (want.col) { const c = X.mp_alloc(vc * 4); X.mp_mesh_colors(m, c); out.col = u8(c, vc * 4).slice(); X.mp_dealloc(c); }
  for (const p of [pos, nor, uv, idx]) X.mp_dealloc(p);
  X.mp_mesh_free(m);
  return out;
}

function picture(fn) {
  const wh = fn(0, 0), w = wh >>> 16, h = wh & 0xffff;
  const p = X.mp_alloc(w * h * 4);
  fn(p, w * h * 4);
  const data = u8(p, w * h * 4).slice();
  X.mp_dealloc(p);
  return { w, h, data };
}

function chunk(cx, cy) {
  const t0 = performance.now();
  const ground = takeMesh(X.mp_chunk_mesh(world, cx, cy, 0), { uv: true, idx: true, nor: true });
  const solid = takeMesh(X.mp_chunk_mesh(world, cx, cy, 1), { uv: true, idx: true, nor: true });
  const sprites = takeMesh(X.mp_chunk_mesh(world, cx, cy, 2), { uv: true, idx: true });
  let tex = null;
  if (ground) {
    const side = X.mp_chunk_ground_rgba(world, cx, cy, 0, 0);
    const p = X.mp_alloc(side * side * 4);
    X.mp_chunk_ground_rgba(world, cx, cy, p, side * side * 4);
    tex = { w: side, h: side, data: u8(p, side * side * 4).slice() };
    X.mp_dealloc(p);
  }
  const msg = { t: 'chunk', cx, cy, ground, solid, sprites, tex, ms: performance.now() - t0 };
  const transfer = [];
  for (const m of [ground, solid, sprites]) if (m) for (const k of ['pos', 'nor', 'uv', 'idx', 'col']) if (m[k]) transfer.push(m[k].buffer);
  if (tex) transfer.push(tex.data.buffer);
  postMessage(msg, transfer);
}

// The core comes in pieces (core/manifest.json): small requests survive a phone's patchy connection, each is
// retried, and once whole the module is kept in the browser's cache, so the next visit loads it from there.
async function download(base) {
  const manifest = await fetchRetry(base + 'core/manifest.json?' + Date.now(), 'json');
  const cacheName = 'moonpixel-core';
  const key = base + 'core/' + manifest.sha + '.wasm';
  let cache = null;
  try { cache = await caches.open(cacheName); } catch { /* no cache here: download every time */ }
  if (cache) {
    try {
      const hit = await cache.match(key);
      if (hit) { postMessage({ t: 'progress', stage: 'cached' }); return await hit.arrayBuffer(); }
    } catch { /* a broken cache entry: download again */ }
  }
  const out = new Uint8Array(manifest.size);
  let done = 0, next = 0;
  const report = () => postMessage({ t: 'progress', stage: 'download', done, total: manifest.packed ?? manifest.size });
  report();
  async function lane() {
    while (next < manifest.parts.length) {
      const i = next++, part = manifest.parts[i];
      const buf = new Uint8Array(await fetchRetry(base + 'core/' + part.name, manifest.gzip ? 'gunzip' : 'arrayBuffer'));
      if (buf.length !== part.size) throw new Error(`第 ${i + 1} 块大小不对（${buf.length} / ${part.size}）`);
      out.set(buf, part.offset);
      done += part.packed ?? buf.length;
      report();
    }
  }
  await Promise.all([lane(), lane(), lane()]);
  if (cache) {
    try {
      for (const k of await cache.keys()) if (k.url !== new URL(key, location.href).href) await cache.delete(k);
      await cache.put(key, new Response(out, { headers: { 'content-type': 'application/wasm' } }));
    } catch { /* out of room: fine, it is downloaded again next time */ }
  }
  return out.buffer;
}

async function fetchRetry(url, as) {
  let last;
  for (let attempt = 0; attempt < 6; attempt++) {
    try {
      const res = await fetch(url, { cache: attempt ? 'reload' : 'default' });
      if (!res.ok) throw new Error(`${res.status}`);
      if (as === 'gunzip') {
        if (typeof DecompressionStream === 'undefined') throw new Error('这个浏览器太旧，不支持解压（需要 iOS 16.4 / Chrome 80 以上）');
        return await new Response(res.body.pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
      }
      return await res[as]();
    } catch (e) {
      last = e;
      await new Promise((r) => setTimeout(r, 600 * (attempt + 1)));
    }
  }
  throw new Error(`下载失败：${url.split('/').pop().split('?')[0]}（${last && last.message || last}）`);
}

// Normals averaged over every vertex at the same place: smooth shading, and an outline that grows evenly
// round the figure instead of splitting at every edge. The grouping is worked out once per model shape.
function groupsOf(pos) {
  const map = new Map(), g = new Int32Array(pos.length / 3);
  for (let i = 0; i < g.length; i++) {
    const k = Math.round(pos[i * 3] * 2000) + ',' + Math.round(pos[i * 3 + 1] * 2000) + ',' + Math.round(pos[i * 3 + 2] * 2000);
    let id = map.get(k);
    if (id === undefined) { id = map.size; map.set(k, id); }
    g[i] = id;
  }
  return { g, n: map.size };
}
function smooth(mesh, groups) {
  const { g, n } = groups, acc = new Float32Array(n * 3), nor = mesh.nor;
  for (let i = 0; i < g.length; i++) { const j = g[i] * 3; acc[j] += nor[i * 3]; acc[j + 1] += nor[i * 3 + 1]; acc[j + 2] += nor[i * 3 + 2]; }
  for (let j = 0; j < n; j++) { const l = Math.hypot(acc[j * 3], acc[j * 3 + 1], acc[j * 3 + 2]) || 1; acc[j * 3] /= l; acc[j * 3 + 1] /= l; acc[j * 3 + 2] /= l; }
  for (let i = 0; i < g.length; i++) { const j = g[i] * 3; nor[i * 3] = acc[j]; nor[i * 3 + 1] = acc[j + 1]; nor[i * 3 + 2] = acc[j + 2]; }
}
const groupsById = new Map();

// ---- legends and summons ----------------------------------------------------------------------------------
const gachaTransfer = [];
const parse = (p) => JSON.parse(readCstr(p));
function gacha(m) {
  if (!world) return null;
  if (m.op === 'legends') return parse(X.mp_legends());
  if (m.op === 'state') return parse(X.mp_gacha_state(world));
  if (m.op === 'summon') return parse(X.mp_gacha_summon(world, m.n, focus.x, focus.z));
  if (m.op === 'trade') { const o = cstr(m.ore); const got = X.mp_gacha_trade(world, o, m.count); X.mp_dealloc(o); return got; }
  if (m.op === 'props') return parse(X.mp_props(world, m.x, m.z, m.half));
  if (m.op === 'propMesh') {
    const k = cstr(m.key);
    const mesh = takeMesh(X.mp_prop_mesh(k), { uv: true, idx: true, nor: true });
    X.mp_dealloc(k);
    if (mesh) gachaTransfer.push(mesh.pos.buffer, mesh.uv.buffer, mesh.idx.buffer, mesh.nor.buffer);
    return mesh;
  }
  if (m.op === 'status') return parse(X.mp_status(world, focus.x, focus.z));
  if (m.op === 'nations') return parse(X.mp_nations(world));
  if (m.op === 'towns') return parse(X.mp_towns(world));
  if (m.op === 'city') return parse(X.mp_city(world, m.id));
  if (m.op === 'chronicle') return parse(X.mp_chronicle(world, m.major, m.limit));
  if (m.op === 'map') {
    const d = parse(X.mp_map(world, m.x, m.z, m.reach, m.political));
    if (!d) return null;
    const n = X.mp_map_pixels(0, 0), p = X.mp_alloc(n);
    X.mp_map_pixels(p, n);
    d.pixels = u8(p, n).slice();
    X.mp_dealloc(p);
    gachaTransfer.push(d.pixels.buffer);
    return d;
  }
  if (m.op === 'battles') return parse(X.mp_battles());
  if (m.op === 'battleStart') { const k = cstr(m.key); const ok = X.mp_battle_start(world, k, m.x ?? focus.x, m.z ?? focus.z, m.scale || 1); X.mp_dealloc(k); return !!ok; }
  if (m.op === 'battleCustom') { const k = cstr(JSON.stringify(m.sides)); const ok = X.mp_battle_custom(world, k, m.x ?? focus.x, m.z ?? focus.z); X.mp_dealloc(k); return !!ok; }
  if (m.op === 'battleStop') { X.mp_battle_stop(world); return true; }
  if (m.op === 'battleState') return parse(X.mp_battle_state(world));
  if (m.op === 'fighters') {
    const cap = 2048, p = X.mp_alloc(cap * 32);
    const n = X.mp_battle_fighters(world, p, cap);
    const raw = new Float32Array(mem.buffer, p, n * 8).slice();
    X.mp_dealloc(p);
    // nine floats each: the eight from the core, then the ground's height under the fighter
    const f = new Float32Array(n * 9);
    for (let i = 0; i < n; i++) {
      for (let k = 0; k < 8; k++) f[i * 9 + k] = raw[i * 8 + k];
      f[i * 9 + 8] = X.mp_ground_y(world, raw[i * 8], raw[i * 8 + 1]);
    }
    gachaTransfer.push(f.buffer);
    return { n, f };
  }
  if (m.op === 'wars') return parse(X.mp_wars(world));
  if (m.op === 'save') {
    const lp = X.mp_alloc(4);
    const p = X.mp_save(world, lp);
    const n = new Int32Array(mem.buffer, lp, 1)[0];
    X.mp_dealloc(lp);
    if (!p) return null;
    const data = u8(p, n).slice();
    gachaTransfer.push(data.buffer);
    return { data, time: X.mp_world_time(world), population: X.mp_world_population(world) };
  }
  if (m.op === 'where') {
    const o = X.mp_alloc(8); X.mp_agent_xz(world, m.agent, o); const [x, z] = new Float32Array(mem.buffer, o, 2); X.mp_dealloc(o);
    return Number.isNaN(x) ? null : { x, z, y: X.mp_ground_y(world, x, z) };
  }
  if (m.op === 'figure') {
    // a person made up from the legend's look, modelled as the block figure (frame 0) or the anime one (idle)
    const L = m.legend, p = X.mp_alloc(PERSON);
    const b = new Uint8Array(mem.buffer, p, PERSON); b.fill(0);
    const d = new DataView(mem.buffer, p, PERSON);
    const hex = (h) => parseInt(h.replace('#', ''), 16) >>> 0;
    d.setFloat32(16, 1, true);
    d.setInt32(20, L.female ? 8 : 0, true);
    [L.skin, L.hair, L.shirt, L.pants, L.shoes].forEach((c, i) => d.setUint32(24 + i * 4, hex(c), true));
    d.setInt32(44, L.style, true);
    new Uint8Array(mem.buffer, p + 72, 16).set(new TextEncoder().encode(L.held.slice(0, 15)));
    const mesh = m.style === 'anime'
      ? takeMesh(X.mp_person_mesh(p, clips.idle, 0.4, 0), { uv: true, idx: true, nor: true })
      : takeMesh(X.mp_person_block_mesh(p, 0), { uv: true, idx: true, nor: true });
    X.mp_dealloc(p);
    if (mesh) smooth(mesh, groupsOf(mesh.pos));
    if (mesh) gachaTransfer.push(mesh.pos.buffer, mesh.uv.buffer, mesh.idx.buffer, mesh.nor.buffer);
    return mesh;
  }
  return null;
}

let peopleBuf = 0;
const MP_FEMALE = 8, MP_CHILD = 16;
function people(now) {
  const n = X.mp_people_near(world, focus.x, focus.z, focus.half, focus.half, peopleBuf, MAX_PEOPLE);
  const simTime = X.mp_world_time(world);
  const list = [], transfer = [], models = [], seen = new Set();
  let reset = false;
  if (style === 'block' && sentModels.size > 2500) { sentModels.clear(); reset = true; }
  for (let i = 0; i < n; i++) {
    const p = peopleBuf + i * PERSON;
    let d = new DataView(mem.buffer, p, PERSON);
    const id = d.getInt32(0, true), x = d.getFloat32(4, true), z = d.getFloat32(8, true);
    const fx = d.getFloat32(12, true), fz = d.getFloat32(16, true), flags = d.getInt32(20, true);
    seen.add(id);
    const rec = { id, x, y: X.mp_ground_y(world, x, z), z, heading: Math.atan2(fx, fz), sleeping: !!(flags & MP_SLEEPING) };
    if (flags & MP_MOVING) rec.moving = true;
    if (flags & MP_WORKING) rec.working = true;
    if (flags & 8) rec.female = true;
    if (flags & 16) rec.child = true;
    rec.level = (flags >>> 11) & 0xfffff;
    const legend = (flags >> 8) & 7;
    if (legend) rec.legend = legend - 1;
    if (style === 'block') {
      // the frame from the game clock: two steps a walk cycle, a swing while working
      const phase = Math.floor(simTime * 4 + (id % 7) * 0.5);
      const frame = flags & MP_MOVING ? 1 + (phase & 1) : (flags & MP_WORKING ? ((phase >> 1) & 1 ? 3 : 0) : 0);
      d = new DataView(mem.buffer, p, PERSON);
      let key = (flags & (MP_FEMALE | MP_CHILD)) + ':' + frame + ':';
      for (let b = 24; b < PERSON; b += 4) key += d.getUint32(b, true).toString(36) + '.';
      rec.model = key;
      if (!sentModels.has(key)) {
        const mesh = takeMesh(X.mp_person_block_mesh(p, frame), { uv: true, idx: true, nor: true });
        if (mesh) smooth(mesh, groupsOf(mesh.pos));
        sentModels.add(key);
        if (mesh) { models.push({ key, mesh }); transfer.push(mesh.pos.buffer, mesh.uv.buffer, mesh.idx.buffer, mesh.nor.buffer); }
      }
    } else {
      const near = Math.hypot(x - focus.x, z - focus.z) < NEAR;
      const every = near ? 1 / 12 : 0.25;
      if (!posedAt.has(id) || now - posedAt.get(id) >= every * 1000) {
        const clip = flags & MP_MOVING ? clips.walk : (flags & MP_WORKING ? clips.work : clips.idle);
        const m = X.mp_person_mesh(p, clip, simTime + (id % 97) * 0.37, near ? 0 : 1);
        // vertex count and triangles change only when the model does (near/far, a new look): send them then
        const counts = X.mp_alloc(8);
        if (m) X.mp_mesh_counts(m, counts, counts + 4);
        const [vc, ic] = m ? new Int32Array(mem.buffer, counts, 2) : [0, 0];
        X.mp_dealloc(counts);
        const key = vc + '/' + ic;
        const fresh = shape.get(id) !== key;
        const mesh = takeMesh(m, { uv: fresh, idx: fresh, nor: true });
        if (mesh) {
          if (fresh || !groupsById.has(id)) groupsById.set(id, groupsOf(mesh.pos));
          smooth(mesh, groupsById.get(id));
          mesh.fresh = fresh;
          rec.mesh = mesh;
          transfer.push(mesh.pos.buffer, mesh.nor.buffer);
          if (fresh) transfer.push(mesh.idx.buffer, mesh.uv.buffer);
          shape.set(id, key);
        }
        posedAt.set(id, now);
      }
    }
    list.push(rec);
  }
  for (const id of [...shape.keys()]) if (!seen.has(id)) { shape.delete(id); posedAt.delete(id); groupsById.delete(id); }
  return { list, transfer, models, reset };
}

let last = performance.now(), simMs = 0, frames = 0, statsAt = performance.now();
function loop() {
  const now = performance.now();
  const dt = Math.min(0.25, (now - last) / 1000);
  last = now;
  const t0 = performance.now();
  if (!paused && dt > 0) X.mp_world_tick(world, dt * speed);
  simMs += performance.now() - t0;
  frames++;
  // at most one chunk a turn, nearest first, so people keep moving while the ground streams in
  if (queue.length) {
    queue.sort((a, b) => Math.hypot(a.cx * 32 + 16 - focus.x, a.cy * 32 + 16 - focus.z) - Math.hypot(b.cx * 32 + 16 - focus.x, b.cy * 32 + 16 - focus.z));
    const c = queue.shift();
    chunk(c.cx, c.cy);
  }
  const { list, transfer, models, reset } = people(now);
  const msg = { t: 'frame', style, people: list, models, reset, time: X.mp_world_time(world), population: X.mp_world_population(world), focusY: X.mp_ground_y(world, focus.x, focus.z) };
  if (now - statsAt > 1000) { msg.simMs = simMs / frames; simMs = 0; frames = 0; statsAt = now; }
  postMessage(msg, transfer);
  setTimeout(loop, 33);
}

onmessage = async (e) => {
  const m = e.data;
  if (m.t === 'start') {
    try {
      const t0 = performance.now();
      const wasi = new WASI([], [], [new OpenFile(new File([])), ConsoleStdout.lineBuffered((l) => console.log('[core]', l)), ConsoleStdout.lineBuffered((l) => console.warn('[core]', l))]);
      const imports = { wasi_snapshot_preview1: wasi.wasiImport };
      let inst;
      const bytes = await download(m.base);
      postMessage({ t: 'progress', stage: 'compile', mb: bytes.byteLength / 1048576 });
      inst = (await WebAssembly.instantiate(bytes, imports)).instance;
      wasi.initialize(inst);
      X = inst.exports; mem = X.memory;
      for (const c of ['idle', 'walk', 'work']) clips[c] = cstr(c);
      peopleBuf = X.mp_alloc(PERSON * MAX_PEOPLE);
      const size = X.mp_person_size();
      if (size !== PERSON) throw new Error(`MPPerson 是 ${size} 字节，不是 ${PERSON}`);
      postMessage({ t: 'progress', stage: 'world' });
      const t1 = performance.now();
      if (m.save) {
        // a saved world (the page unpacked it from IndexedDB)
        postMessage({ t: 'progress', stage: 'restore' });
        const b = new Uint8Array(m.save), p = X.mp_alloc(b.length);
        u8(p, b.length).set(b);
        world = X.mp_world_load(p, b.length);
        X.mp_dealloc(p);
        if (!world) postMessage({ t: 'saveBroken' });
      }
      if (!world) world = X.mp_world_create(BigInt(m.seed), m.villages, m.per);
      style = m.style || style;
      // ?warm=N: run the world N game seconds before showing it (towns already built up)
      for (let t = 0; t < (m.save ? 0 : (m.warm || 0)); t += 5) { X.mp_world_tick(world, 5); if (t % 300 === 0) postMessage({ t: 'progress', stage: 'warm', done: t, total: m.warm }); }
      const atlas = picture((p, n) => X.mp_atlas_rgba(p, n));
      const palette = picture((p, n) => X.mp_palette_rgba(p, n));
      postMessage({ t: 'ready', version: readCstr(X.mp_version()), loadMs: t1 - t0, worldMs: performance.now() - t1, atlas, palette }, [atlas.data.buffer, palette.data.buffer]);
      last = performance.now();
      loop();
    } catch (err) {
      postMessage({ t: 'error', message: String(err && err.stack || err) });
    }
  } else if (m.t === 'focus') {
    focus = { x: m.x, z: m.z, half: m.half };
  } else if (m.t === 'chunk') {
    if (!queue.some((c) => c.cx === m.cx && c.cy === m.cy)) queue.push({ cx: m.cx, cy: m.cy });
  } else if (m.t === 'drop') {
    const i = queue.findIndex((c) => c.cx === m.cx && c.cy === m.cy);
    if (i >= 0) queue.splice(i, 1);
  } else if (m.t === 'gacha') {
    postMessage({ t: 'gacha', id: m.id, data: gacha(m) }, gachaTransfer.splice(0));
  } else if (m.t === 'style') {
    style = m.style; sentModels.clear(); shape.clear(); posedAt.clear(); groupsById.clear();
  } else if (m.t === 'speed') {
    speed = m.speed; paused = m.speed === 0;
  }
};
