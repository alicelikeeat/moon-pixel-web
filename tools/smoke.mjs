// The core as WebAssembly, called from Node the way the page's worker calls it: make a world, run it, read
// people, a chunk and a posed person. Usage: node tools/smoke.mjs path/to/MoonPixelWeb.wasm
import { readFile } from 'node:fs/promises';
import { WASI } from 'node:wasi';

const file = process.argv[2] ?? 'site/MoonPixelWeb.wasm';
const bytes = await readFile(file);
console.log(`wasm: ${(bytes.length / 1048576).toFixed(1)} MB`);
const wasi = new WASI({ version: 'preview1' });
const t0 = performance.now();
const { instance } = await WebAssembly.instantiate(bytes, { wasi_snapshot_preview1: wasi.wasiImport });
wasi.initialize(instance);
const X = instance.exports, mem = X.memory;
console.log(`instantiated in ${(performance.now() - t0).toFixed(0)} ms`);
const str = (p) => { const a = new Uint8Array(mem.buffer); let e = p; while (a[e]) e++; return Buffer.from(a.subarray(p, e)).toString(); };
let failed = false;
const check = (ok, what) => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}`); if (!ok) failed = true; };

check(X.mp_person_size() === 88, `MPPerson is ${X.mp_person_size()} bytes`);
console.log(`core ${str(X.mp_version())}, abi ${X.mp_abi()}`);
let t = performance.now();
const w = X.mp_world_create(7n, 4, 24);
console.log(`world made in ${(performance.now() - t).toFixed(0)} ms`);
check(w !== 0, 'world');
t = performance.now();
for (let i = 0; i < 60; i++) X.mp_world_tick(w, 1 / 30);
const tickMs = (performance.now() - t) / 60;
console.log(`tick (1/30 s of game time): ${tickMs.toFixed(2)} ms`);
check(X.mp_world_population(w) > 0, `population ${X.mp_world_population(w)}, time ${X.mp_world_time(w).toFixed(2)}`);

const buf = X.mp_alloc(88 * 64);
const n = X.mp_people_near(w, 0, 0, 200, 200, buf, 64);
check(n > 0, `${n} people near the origin`);
const d = new DataView(mem.buffer, buf, 88);
console.log(`first person: id ${d.getInt32(0, true)} at ${d.getFloat32(4, true).toFixed(1)}, ${d.getFloat32(8, true).toFixed(1)}`);

const counts = X.mp_alloc(8);
for (const part of [0, 1, 2]) {
  t = performance.now();
  const m = X.mp_chunk_mesh(w, 0, 0, part);
  const ms = performance.now() - t;
  if (!m) { console.log(`chunk 0,0 part ${part}: empty`); continue; }
  X.mp_mesh_counts(m, counts, counts + 4);
  const [vc, ic] = new Int32Array(mem.buffer, counts, 2);
  const pos = X.mp_alloc(vc * 12);
  X.mp_mesh_copy(m, pos, 0, 0, 0);
  const p = new Float32Array(mem.buffer, pos, vc * 3);
  let minX = Infinity, maxX = -Infinity;
  for (let i = 0; i < p.length; i += 3) { minX = Math.min(minX, p[i]); maxX = Math.max(maxX, p[i]); }
  let minY = Infinity, maxY = -Infinity;
  for (let i = 1; i < p.length; i += 3) { minY = Math.min(minY, p[i]); maxY = Math.max(maxY, p[i]); }
  console.log(`  y ${minY.toFixed(2)}..${maxY.toFixed(2)}`);
  console.log(`chunk 0,0 part ${part}: ${vc} vertices, ${ic / 3} triangles, x ${minX.toFixed(1)}..${maxX.toFixed(1)} (${ms.toFixed(0)} ms)`);
  X.mp_dealloc(pos);
  X.mp_mesh_free(m);
  if (part === 0) check(vc > 0, 'ground');
}
const side = X.mp_chunk_ground_rgba(w, 0, 0, 0, 0);
check(side > 0, `ground picture ${side} px`);
const wh = X.mp_atlas_rgba(0, 0);
check(wh > 0, `atlas ${wh >>> 16} x ${wh & 0xffff}`);

if (n > 0) {
  const clip = X.mp_alloc(8);
  new Uint8Array(mem.buffer, clip, 5).set(Buffer.from('walk\0'));
  t = performance.now();
  const m = X.mp_person_mesh(buf, clip, 1.0, 0);
  X.mp_mesh_counts(m, counts, counts + 4);
  const [vc] = new Int32Array(mem.buffer, counts, 2);
  console.log(`person model: ${vc} vertices (${(performance.now() - t).toFixed(0)} ms, first time)`);
  {
    const pos = X.mp_alloc(vc * 12), uv = X.mp_alloc(vc * 8);
    X.mp_mesh_copy(m, pos, 0, uv, 0);
    const p = new Float32Array(mem.buffer, pos, vc * 3), u = new Float32Array(mem.buffer, uv, vc * 2);
    const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
    for (let i = 0; i < p.length; i++) { lo[i % 3] = Math.min(lo[i % 3], p[i]); hi[i % 3] = Math.max(hi[i % 3], p[i]); }
    let ulo = [Infinity, Infinity], uhi = [-Infinity, -Infinity];
    for (let i = 0; i < u.length; i++) { ulo[i % 2] = Math.min(ulo[i % 2], u[i]); uhi[i % 2] = Math.max(uhi[i % 2], u[i]); }
    const dv = new DataView(mem.buffer, buf, 88), px = dv.getFloat32(4, true), pz = dv.getFloat32(8, true);
    console.log(`person box ${lo.map((v) => v.toFixed(2))} .. ${hi.map((v) => v.toFixed(2))}, uv ${ulo.map((v) => v.toFixed(3))} .. ${uhi.map((v) => v.toFixed(3))}`);
    console.log(`ground under the person: ${X.mp_ground_y(w, px, pz).toFixed(2)}; flags ${dv.getInt32(20, true)}`);
    X.mp_dealloc(pos); X.mp_dealloc(uv);
  }
  t = performance.now();
  for (let i = 0; i < 20; i++) X.mp_mesh_free(X.mp_person_mesh(buf, clip, 1 + i * 0.05, 0));
  console.log(`re-pose: ${((performance.now() - t) / 20).toFixed(2)} ms`);
  check(vc > 0, 'person model');
  X.mp_mesh_free(m);
}

// do people move? positions and flags before and after 30 s of game time, and whether a walk pose changes
{
  const read = () => {
    const k = X.mp_people_near(w, 0, 0, 400, 400, buf, 64), out = new Map();
    for (let i = 0; i < k; i++) { const v = new DataView(mem.buffer, buf + i * 88, 88); out.set(v.getInt32(0, true), [v.getFloat32(4, true), v.getFloat32(8, true), v.getInt32(20, true)]); }
    return out;
  };
  const a = read();
  for (let i = 0; i < 60; i++) X.mp_world_tick(w, 0.5);
  const b = read();
  let moved = 0, far = 0;
  const flags = {};
  for (const [id, [x, z]] of a) { const q = b.get(id); if (!q) continue; const dd = Math.hypot(q[0] - x, q[1] - z); if (dd > 0.05) moved++; far = Math.max(far, dd); }
  for (const [, [, , f]] of b) flags[f] = (flags[f] ?? 0) + 1;
  console.log('debug: ' + str(X.mp_debug(w)));
  console.log(`after 30 s: ${moved} of ${a.size} people moved (farthest ${far.toFixed(1)} tiles); flags ${JSON.stringify(flags)}`);
  check(moved > 0, 'people move');
  const clip = X.mp_alloc(8);
  new Uint8Array(mem.buffer, clip, 5).set(Buffer.from('walk\0'));
  const pose = (t) => { const m = X.mp_person_mesh(buf, clip, t, 0); X.mp_mesh_counts(m, counts, counts + 4); const [vc] = new Int32Array(mem.buffer, counts, 2); const p = X.mp_alloc(vc * 12); X.mp_mesh_copy(m, p, 0, 0, 0); const r = new Float32Array(mem.buffer, p, vc * 3).slice(); X.mp_dealloc(p); X.mp_mesh_free(m); return r; };
  const p1 = pose(0.1), p2 = pose(0.4);
  let diff = 0;
  for (let i = 0; i < p1.length; i++) diff = Math.max(diff, Math.abs(p1[i] - p2[i]));
  console.log(`walk pose at 0.1 s vs 0.4 s: largest vertex move ${diff.toFixed(3)} tiles`);
  check(diff > 0.01, 'the walk is animated');
}

// a longer run: a minute of game time
t = performance.now();
for (let i = 0; i < 120; i++) X.mp_world_tick(w, 0.5);
console.log(`60 s of game time in ${(performance.now() - t).toFixed(0)} ms; population ${X.mp_world_population(w)}`);
console.log(`memory: ${(mem.buffer.byteLength / 1048576).toFixed(0)} MB`);
// save and load: the world comes back the same
{
  const lp = X.mp_alloc(4);
  t = performance.now();
  const sp = X.mp_save(w, lp);
  const n = new Int32Array(mem.buffer, lp, 1)[0];
  const bytes = new Uint8Array(mem.buffer, sp, n).slice();
  console.log(`save: ${(n / 1048576).toFixed(2)} MB in ${(performance.now() - t).toFixed(0)} ms`);
  const p = X.mp_alloc(n);
  new Uint8Array(mem.buffer, p, n).set(bytes);
  t = performance.now();
  const w2 = X.mp_world_load(p, n);
  console.log(`load: ${(performance.now() - t).toFixed(0)} ms`);
  check(w2 !== 0, 'the save loads');
  check(X.mp_world_population(w2) === X.mp_world_population(w), `same people (${X.mp_world_population(w2)})`);
  check(Math.abs(X.mp_world_time(w2) - X.mp_world_time(w)) < 1e-6, 'same time');
  for (let i = 0; i < 20; i++) X.mp_world_tick(w2, 0.5);
  check(X.mp_world_population(w2) > 0, 'and it runs on');
  X.mp_world_destroy(w2);
}
// a famous battle: fought to the end, with a verdict against history
{
  const cs = (txt) => { const b = Buffer.from(txt + '\0'); const p = X.mp_alloc(b.length); new Uint8Array(mem.buffer, p, b.length).set(b); return p; };
  const list = JSON.parse(str(X.mp_battles()));
  check(list.length >= 15, `${list.length} famous battles`);
  const k = cs('gaixia');
  const px = new DataView(mem.buffer).getFloat32(0, true);
  const t = performance.now();
  check(X.mp_battle_start(w, k, 0, 0, 1) === 1, 'Gaixia begins');
  let st = JSON.parse(str(X.mp_battle_state(w)));
  const out = X.mp_alloc(2048 * 32);
  const n = X.mp_battle_fighters(w, out, 2048);
  check(n > 100, `${n} fighters on the field`);
  let ticks = 0;
  while (st && !st.over && ticks < 4000) { X.mp_world_tick(w, 0.1); ticks++; if (ticks % 100 === 0) st = JSON.parse(str(X.mp_battle_state(w))); }
  st = JSON.parse(str(X.mp_battle_state(w)));
  console.log(`battle: ${st?.t?.toFixed(0)} s in ${(performance.now() - t).toFixed(0)} ms; winner ${st?.winner}; fallen ${st?.fallen}; log ${JSON.stringify(st?.log)}`);
  check(st && st.over, 'the battle ends');
  check(st && st.fallen[0] + st.fallen[1] > 20, 'and is fought (people fell)');
  const wars = JSON.parse(str(X.mp_wars(w)));
  check(wars.results.length === 1, 'and is in the record');
  const cu = cs(JSON.stringify([{ generals: ['napoleon'], infantry: 20, archers: 6, cavalry: 6 }, { generals: ['hanxin', 'nope'], infantry: 20, archers: 6, cavalry: 6 }]));
  check(X.mp_battle_custom(w, cu, 10, 10) === 1, 'a free battle begins');
  for (let i = 0; i < 50; i++) X.mp_world_tick(w, 0.1);
  X.mp_battle_stop(w);
  check(str(X.mp_battle_state(w)) === 'null', 'and can be stopped');
  void px;
}
X.mp_world_destroy(w);
if (failed) process.exit(1);
console.log('smoke ok');
