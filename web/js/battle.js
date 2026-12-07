// 世界名战: famous battles of history fought again in this world, free battles between legends, and the
// nations' own wars to watch. The fighting is the core's (FamousBattles.swift): this asks for it, draws the
// fighters (instanced, a handful of draw calls for hundreds of soldiers), shows the score and the verdict
// against history, and lists the wars going on.

import * as THREE from './vendor/three.module.min.js';

let api, scene;
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const RCOL = ['#5ab0ff', '#b06cff', '#ffb02e', '#ff4a5e', '#ffe9a8'];
const RNAME = ['SP', 'LR', 'UR', 'God', 'PrimeGod'];
const KIND_ZH = ['步兵', '弓兵', '骑兵', '将领'];

let catalogue = null, legends = null;
let state = null, lastKey = null, shownResult = false;
let snapA = null, snapB = null, snapAt = 0, snapGap = 0.2;
let polling = false, lastPoll = 0, lastState = 0;
let tab = 'famous', scale = 1;
const custom = [{ generals: [], infantry: 30, archers: 10, cavalry: 8 }, { generals: [], infantry: 30, archers: 10, cavalry: 8 }];

export function initBattle(opts) {
  api = opts; scene = opts.scene;
  document.getElementById('dock')?.insertAdjacentHTML('beforeend', '<button id="dock-battle"><span>⚔️</span>名战</button>');
  document.body.insertAdjacentHTML('beforeend', `
  <div class="bhud glass" id="bhud" hidden>
    <div class="bhud-title"><b id="bh-name"></b><span id="bh-year"></span><span id="bh-time"></span></div>
    <div class="bhud-sides">
      <div class="bside" id="bh-s0"></div><div class="bvs">VS</div><div class="bside r" id="bh-s1"></div>
    </div>
    <div class="bhud-log" id="bh-log"></div>
    <div class="bhud-btns"><button id="bh-watch">🎥 观战</button><button id="bh-stop">结束</button></div>
  </div>
  <div class="bresult" id="bresult" hidden><div class="bresult-card glass" id="bresult-card"></div></div>
  <div class="sheet" id="bsheet" hidden>
    <div class="sheet-card glass">
      <div class="sheet-head"><div class="sheet-title">⚔️ 世界名战</div><button class="gclose" id="bsheet-close" aria-label="关闭">✕</button></div>
      <div class="sheet-tools"><div class="seg" id="btabs">
        <button data-t="famous">历史名战</button><button data-t="free">名人对决</button><button data-t="wars">国战观战</button><button data-t="log">战报</button>
      </div></div>
      <div class="sheet-body" id="bsheet-body"></div>
    </div>
  </div>
  <div class="labels" id="blabels"></div>`);
  $('dock-battle').onclick = () => openSheet();
  $('bsheet-close').onclick = closeSheet;
  $('bsheet').addEventListener('click', (e) => { if (e.target.id === 'bsheet') closeSheet(); });
  for (const b of document.querySelectorAll('#btabs button')) b.onclick = () => { tab = b.dataset.t; drawSheet(); };
  $('bh-watch').onclick = () => { if (state) api.watch({ x: state.x, z: state.z }); };
  $('bh-stop').onclick = async () => { await api.request('battleStop'); clearField(); };
  buildModels();
}

// ---- the panel ------------------------------------------------------------------------------------------------
let sheetTimer = 0;
async function openSheet() {
  $('bsheet').hidden = false;
  if (!catalogue) catalogue = await api.request('battles');
  if (!legends) legends = await api.request('legends');
  drawSheet();
  clearInterval(sheetTimer);
  sheetTimer = setInterval(() => { if (!$('bsheet').hidden && (tab === 'wars' || tab === 'log')) drawSheet(); }, 3000);
}
function closeSheet() { $('bsheet').hidden = true; clearInterval(sheetTimer); }
export function openBattles() { openSheet(); }

async function drawSheet() {
  for (const b of document.querySelectorAll('#btabs button')) b.classList.toggle('on', b.dataset.t === tab);
  const body = $('bsheet-body');
  if (tab === 'famous') body.innerHTML = famousHTML();
  else if (tab === 'free') body.innerHTML = freeHTML();
  else if (tab === 'wars') body.innerHTML = await warsHTML();
  else body.innerHTML = await logHTML();
  wire(body);
}

const gens = (side) => side.generals.map((g) => `<span class="bgen" style="--rc:${RCOL[g.rarity]}">${esc(g.zh)}<i>${RNAME[g.rarity]}</i></span>`).join('');
const men = (s) => s.infantry + s.archers + s.cavalry + s.generals.length;

function famousHTML() {
  const scales = [0.5, 1, 2].map((k) => `<button data-scale="${k}" class="${k === scale ? 'on' : ''}">${k}×</button>`).join('');
  return `<div class="bnote">在镜头所在的地方重演。AI 真打：兵力、地形、名将与当时的形势决定胜负，<b>可能改写历史</b>。</div>
  <div class="brow"><span>兵力规模</span><div class="seg">${scales}</div></div>
  <div class="bcards">${catalogue.map((b) => `
    <div class="bcard">
      <div class="bcard-head"><b>${esc(b.zh)}</b><span>${esc(b.year)} · ${esc(b.place)}</span></div>
      <div class="bcard-sides">
        <div style="--nc:${b.sides[0].color}"><i></i>${esc(b.sides[0].zh)} <em>${men(b.sides[0])}</em><div>${gens(b.sides[0])}</div></div>
        <div style="--nc:${b.sides[1].color}"><i></i>${esc(b.sides[1].zh)} <em>${men(b.sides[1])}</em><div>${gens(b.sides[1])}</div></div>
      </div>
      ${b.tactics.length ? `<div class="bcard-tac">${b.tactics.map((t) => `<span>✦ ${esc(t)}</span>`).join('')}</div>` : ''}
      <div class="bcard-hist">史实：${esc(b.history)}</div>
      <button class="gbtn gold small" data-start="${b.key}">⚔️ 在此重演</button>
    </div>`).join('')}</div>`;
}

function freeHTML() {
  const side = (i) => {
    const c = custom[i];
    const chosen = c.generals.map((k) => legends.find((l) => l.key === k)).filter(Boolean);
    return `<div class="bfree-side" style="--nc:${['#d8483a', '#3a5ad8'][i]}">
      <div class="bfree-title"><i></i>${['红方', '蓝方'][i]}</div>
      <div class="bfree-gens">${chosen.map((l) => `<button class="bgen" style="--rc:${RCOL[l.rank]}" data-drop="${i}:${l.key}">${esc(l.zh)}<i>${RNAME[l.rank]}</i> ✕</button>`).join('') || '<span class="bdim">还没有将领</span>'}</div>
      <input class="bsearch" data-search="${i}" placeholder="搜索名人作为将领（最多 3 位）" ${chosen.length >= 3 ? 'disabled' : ''}>
      <div class="bpick" id="bpick${i}"></div>
      ${['infantry', 'archers', 'cavalry'].map((k, j) => `<label class="bslider">${KIND_ZH[j]} <b id="bv${i}${k}">${c[k]}</b>
        <input type="range" min="0" max="120" step="2" value="${c[k]}" data-troop="${i}:${k}"></label>`).join('')}
    </div>`;
  };
  return `<div class="bnote">任选古今名人统兵对决，稀有度越高的名将越能鼓舞士气。</div>
    <div class="bfree">${side(0)}${side(1)}</div>
    <button class="gbtn gold small" id="bfree-go">⚔️ 开战</button>`;
}

async function warsHTML() {
  const d = await api.request('wars');
  if (!d) return '<div class="sheet-empty">载入中…</div>';
  const wars = d.wars.length ? d.wars.map((w) => `<div class="rel"><i style="background:${w.ca}"></i>${esc(w.a)}<span class="rel-state s1">⚔ 交战 ${w.days} 天</span><i style="background:${w.cb}"></i>${esc(w.b)}</div>`).join('')
    : '<div class="bdim">天下太平，眼下没有国家在打仗。</div>';
  const legions = d.legions.map((l) => `<button class="titem" data-fly="${l.x},${l.z}"><i style="--nc:${l.color};background:${l.color}"></i>${esc(l.nation)}军 <span>${esc(l.state)}</span><span>士气 ${Math.round(l.morale * 100)}%</span><b class="tpop">${l.count} 人</b> 🎥</button>`).join('');
  const fields = d.fields.map((f) => `<button class="titem" data-fly="${f.x},${f.z}">🪦 第 ${f.day} 天 · ${f.names.map(esc).join(' 与 ')}<b class="tpop">阵亡 ${f.fallen}</b></button>`).join('');
  return `<div class="rels-head">正在进行的战争</div><div class="rels">${wars}</div>
    <div class="rels-head">出征的军团 ${d.legions.length ? '' : '<span class="bdim">（无）</span>'}</div><div class="tlist">${legions}</div>
    <div class="rels-head">最近的战场 · 历来阵亡 ${d.fallen}</div><div class="tlist">${fields || '<span class="bdim">还没有战场</span>'}</div>`;
}

async function logHTML() {
  const d = await api.request('wars');
  const r = d?.results ?? [];
  if (!r.length) return '<div class="sheet-empty">还没有打过名战。去「历史名战」挑一场吧。</div>';
  return `<div class="tlist">${r.map((x) => {
    const won = x.winner === null || x.winner === undefined ? '不分胜负' : `${esc(x.sides[x.winner])}胜`;
    const badge = x.historic < 0 ? '' : x.winner === x.historic ? '<span class="tag">同史实</span>' : '<span class="tag war">改写历史</span>';
    return `<div class="titem">第 ${x.day} 天 · <b>${esc(x.zh)}</b> ${won} ${badge}<span class="tpop">${x.fallen[0]} / ${x.fallen[1]} 阵亡</span></div>`;
  }).join('')}</div>`;
}

function wire(body) {
  for (const b of body.querySelectorAll('[data-scale]')) b.onclick = () => { scale = +b.dataset.scale; drawSheet(); };
  for (const b of body.querySelectorAll('[data-start]')) b.onclick = () => start({ op: 'battleStart', key: b.dataset.start, scale });
  for (const b of body.querySelectorAll('[data-fly]')) b.onclick = () => { const [x, z] = b.dataset.fly.split(',').map(Number); closeSheet(); api.watch({ x, z }); };
  for (const b of body.querySelectorAll('[data-drop]')) b.onclick = () => { const [i, k] = b.dataset.drop.split(':'); custom[i].generals = custom[i].generals.filter((g) => g !== k); drawSheet(); };
  for (const r of body.querySelectorAll('[data-troop]')) r.oninput = () => { const [i, k] = r.dataset.troop.split(':'); custom[i][k] = +r.value; $(`bv${i}${k}`).textContent = r.value; };
  for (const inp of body.querySelectorAll('[data-search]')) inp.oninput = () => {
    const i = +inp.dataset.search, q = inp.value.trim();
    const hits = q ? legends.filter((l) => l.zh.includes(q) || l.en.toLowerCase().includes(q.toLowerCase())).slice(0, 8) : [];
    $(`bpick${i}`).innerHTML = hits.map((l) => `<button class="bgen" style="--rc:${RCOL[l.rank]}" data-add="${i}:${l.key}">${esc(l.zh)}<i>${RNAME[l.rank]}</i></button>`).join('');
    for (const b of $(`bpick${i}`).querySelectorAll('[data-add]')) b.onclick = () => {
      const [j, k] = b.dataset.add.split(':');
      if (!custom[j].generals.includes(k) && custom[j].generals.length < 3) custom[j].generals.push(k);
      drawSheet();
    };
  };
  const go = body.querySelector('#bfree-go');
  if (go) go.onclick = () => start({ op: 'battleCustom', sides: custom.map((c) => ({ ...c })) });
}

async function start(req) {
  if (state && !state.over && !confirm('已有一场战斗正在进行，结束它并开始新的吗？')) return;
  const at = api.focus();
  const { op, ...rest } = req;
  const ok = await api.request(op, { ...rest, x: at.x, z: at.z });
  if (!ok) { api.caption('这里找不到能摆开阵势的空地，换个地方试试'); return; }
  closeSheet();
  clearField();
  await pollState();
  if (state) { api.watch({ x: state.x, z: state.z }, 36); api.caption(`${state.zh} · ${state.sides[0].zh} 对 ${state.sides[1].zh}`); }
}

// ---- the field ------------------------------------------------------------------------------------------------
// Each kind of fighter is a few instanced parts that share one matrix: a body in the side's colour, a head,
// and what they carry. The dead lie where they fell until the field clears.
const parts = [];          // { kind, mesh, color: 'side'|'fixed', base }
const MAX = 1400;
function box(w, h, d, x, y, z) { const g = new THREE.BoxGeometry(w, h, d); g.translate(x, y, z); return g; }
function buildModels() {
  const skin = 0xf0c8a0, steel = 0x9aa4b0, wood = 0x7a5232, horse = 0x6a4a32, gold = 0xe8c050;
  const def = {
    0: [['side', box(0.42, 0.55, 0.28, 0, 0.55, 0)], [skin, box(0.26, 0.26, 0.26, 0, 0.97, 0)], [steel, box(0.3, 0.1, 0.3, 0, 1.14, 0)],
        [steel, box(0.05, 1.5, 0.05, 0.27, 0.8, 0.12)], ['side', box(0.06, 0.42, 0.34, -0.26, 0.6, 0.05)], [0x3a3a44, box(0.36, 0.3, 0.24, 0, 0.15, 0)]],
    1: [['side', box(0.38, 0.52, 0.26, 0, 0.53, 0)], [skin, box(0.25, 0.25, 0.25, 0, 0.93, 0)], [wood, box(0.04, 0.95, 0.06, 0.24, 0.62, 0.16)],
        [0x6a4a2a, box(0.12, 0.42, 0.12, -0.12, 0.62, -0.18)], [0x4a4a3a, box(0.34, 0.28, 0.22, 0, 0.14, 0)]],
    2: [[horse, box(0.42, 0.42, 1.1, 0, 0.62, 0)], [horse, box(0.22, 0.42, 0.3, 0, 0.95, 0.55)], [horse, box(0.36, 0.5, 0.9, 0, 0.25, 0)],
        ['side', box(0.38, 0.5, 0.26, 0, 1.12, -0.05)], [skin, box(0.24, 0.24, 0.24, 0, 1.5, -0.05)], [steel, box(0.05, 0.05, 1.7, 0.26, 1.2, 0.35)]],
    3: [['side', box(0.5, 0.65, 0.34, 0, 0.65, 0)], [skin, box(0.3, 0.3, 0.3, 0, 1.13, 0)], [gold, box(0.36, 0.12, 0.36, 0, 1.33, 0)],
        ['side', box(0.5, 0.7, 0.06, 0, 0.75, -0.22)], [wood, box(0.05, 2.4, 0.05, -0.32, 1.2, -0.1)], ['side', box(0.03, 0.5, 0.7, -0.32, 2.1, -0.45)],
        [gold, box(0.46, 0.3, 0.3, 0, 0.17, 0)]],
  };
  for (const [kind, list] of Object.entries(def)) {
    for (const [col, geo] of list) {
      const mat = new THREE.MeshLambertMaterial({ color: 0xffffff });
      const mesh = new THREE.InstancedMesh(geo, mat, MAX);
      mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      mesh.count = 0; mesh.castShadow = true; mesh.frustumCulled = false;
      mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(MAX * 3), 3);
      scene.add(mesh);
      parts.push({ kind: +kind, mesh, side: col === 'side', base: new THREE.Color(col === 'side' ? 0xffffff : col) });
    }
  }
  // arrows in flight
  const ag = box(0.04, 0.04, 0.7, 0, 0, 0);
  arrows.mesh = new THREE.InstancedMesh(ag, new THREE.MeshBasicMaterial({ color: 0x3a2a1a }), 300);
  arrows.mesh.count = 0; arrows.mesh.frustumCulled = false;
  scene.add(arrows.mesh);
  // the battlefield's banner ring
  ring = new THREE.Mesh(new THREE.RingGeometry(26, 27, 64), new THREE.MeshBasicMaterial({ color: 0xffd060, transparent: true, opacity: 0.35, side: THREE.DoubleSide, depthWrite: false }));
  ring.rotation.x = -Math.PI / 2; ring.visible = false;
  scene.add(ring);
}
const arrows = { mesh: null, list: [] };
let ring = null;

function clearField() {
  for (const p of parts) p.mesh.count = 0;
  arrows.list = []; if (arrows.mesh) arrows.mesh.count = 0;
  snapA = snapB = null;
  for (const el of genLabels.values()) el.remove();
  genLabels.clear();
  $('bhud').hidden = true;
  if (ring) ring.visible = false;
}

async function pollState() {
  state = await api.request('battleState');
  if (state && !legends) legends = await api.request('legends');
  if (!state) { if (lastKey) { clearField(); lastKey = null; } return; }
  const key = state.key + state.x + ',' + state.z;
  if (key !== lastKey) { lastKey = key; shownResult = false; $('bresult').hidden = true; }
  drawHud();
  if (state.over && !shownResult) { shownResult = true; showResult(); }
}

async function pollFighters(now) {
  const r = await api.request('fighters');
  if (!r || !r.n) { snapB = null; return; }
  snapA = snapB && snapB.f.length <= r.f.length ? snapB : r;
  snapB = r;
  snapGap = Math.max(0.08, Math.min(0.5, (now - snapAt) / 1000));
  snapAt = now;
  // archers who just loosed: an arrow
  for (let i = 0; i < r.n; i++) {
    const o = i * 9;
    if (r.f[o + 3] === 1 && r.f[o + 6] < 0.12 && (r.f[o + 5] & 1) && arrows.list.length < 300) {
      const a = r.f[o + 4];
      arrows.list.push({ x: r.f[o], z: r.f[o + 1], y: r.f[o + 8] + 1.1, dx: Math.cos(a), dz: Math.sin(a), t: 0, len: 4 + Math.random() * 3 });
    }
  }
}

const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), v = new THREE.Vector3(), s1 = new THREE.Vector3(1, 1, 1), c = new THREE.Color();
const sideCol = [new THREE.Color(), new THREE.Color()];
const genLabels = new Map();

export function battleFrame(now, dt, camera) {
  if (!polling && now - lastPoll > 180) {
    polling = true; lastPoll = now;
    const both = now - lastState > 700 ? (lastState = now, pollState()) : Promise.resolve();
    both.then(() => (state ? pollFighters(now) : null)).finally(() => { polling = false; });
  }
  if (!state || !snapB) { for (const p of parts) p.mesh.count = 0; return; }
  sideCol[0].set(state.sides[0].color); sideCol[1].set(state.sides[1].color);
  ring.visible = !state.over; ring.position.set(state.x, (snapB.f[8] ?? 0) + 0.05, state.z);
  const k = Math.min(1, (now - snapAt) / 1000 / snapGap);
  const counts = new Map();
  const n = snapB.n, A = snapA.f, B = snapB.f;
  const seenGen = new Set();
  for (let i = 0; i < n; i++) {
    const o = i * 9;
    const kind = B[o + 3], side = B[o + 2], flags = B[o + 5], alive = flags & 1, moving = flags & 4;
    const has = o + 8 < A.length;
    const x = has ? A[o] + (B[o] - A[o]) * k : B[o], z = has ? A[o + 1] + (B[o + 1] - A[o + 1]) * k : B[o + 1];
    const y = has ? A[o + 8] + (B[o + 8] - A[o + 8]) * k : B[o + 8];
    const a = B[o + 4];
    const yaw = Math.atan2(Math.cos(a), Math.sin(a));
    const strike = B[o + 6] + k * snapGap;
    let lunge = 0, bob = 0;
    if (alive && strike < 0.3) lunge = Math.sin(strike / 0.3 * Math.PI) * 0.3;
    if (alive && moving) bob = Math.abs(Math.sin(now / 1000 * (kind === 2 ? 14 : 10) + i)) * 0.08;
    if (alive) { e.set(0, yaw, 0); v.set(x + Math.cos(a) * lunge, y + bob, z + Math.sin(a) * lunge); }
    else { e.set(-Math.PI / 2, yaw, 0, 'YXZ'); v.set(x, y + 0.15, z); }
    q.setFromEuler(e);
    const sc = kind === 3 ? 1.25 : 1;
    m4.compose(v, q, s1.set(sc, sc, sc));
    const at = counts.get(kind) ?? 0;
    counts.set(kind, at + 1);
    for (const p of parts) {
      if (p.kind !== kind) continue;
      p.mesh.setMatrixAt(at, m4);
      c.copy(p.side ? sideCol[side] : p.base);
      if (!alive) c.multiplyScalar(0.45);
      p.mesh.setColorAt(at, c);
    }
    e.order = 'XYZ';
    // the generals carry their names
    if (kind === 3 && legends && B[o + 7] >= 0) {
      const l = legends[B[o + 7]];
      if (l) {
        seenGen.add(i);
        let el = genLabels.get(i);
        if (!el) { el = document.createElement('div'); el.className = 'glabel'; $('blabels').appendChild(el); genLabels.set(i, el); }
        el.style.setProperty('--rc', RCOL[l.rank]);
        el.innerHTML = `${alive ? '' : '✝ '}${esc(l.zh)}<i>${RNAME[l.rank]}</i>`;
        el.classList.toggle('dead', !alive);
        const p = new THREE.Vector3(x, y + 3.1, z).project(camera);
        el.hidden = p.z > 1 || Math.abs(p.x) > 1.1 || Math.abs(p.y) > 1.1;
        el.style.transform = `translate(${(p.x + 1) / 2 * innerWidth}px, ${(1 - p.y) / 2 * innerHeight}px) translate(-50%, -100%)`;
      }
    }
  }
  for (const [i, el] of genLabels) if (!seenGen.has(i)) { el.remove(); genLabels.delete(i); }
  for (const p of parts) {
    p.mesh.count = counts.get(p.kind) ?? 0;
    p.mesh.instanceMatrix.needsUpdate = true;
    if (p.mesh.instanceColor) p.mesh.instanceColor.needsUpdate = true;
  }
  // arrows: a short arc forward
  let an = 0;
  arrows.list = arrows.list.filter((r) => (r.t += dt) < 0.7);
  for (const r of arrows.list) {
    const u = r.t / 0.7, d = r.len * u, h = Math.sin(u * Math.PI) * 1.6;
    v.set(r.x + r.dx * d, r.y + h, r.z + r.dz * d);
    e.set(-Math.cos(u * Math.PI) * 0.8, Math.atan2(r.dx, r.dz), 0, 'YXZ');
    q.setFromEuler(e); e.order = 'XYZ';
    m4.compose(v, q, s1.set(1, 1, 1));
    arrows.mesh.setMatrixAt(an++, m4);
  }
  arrows.mesh.count = an; arrows.mesh.instanceMatrix.needsUpdate = true;
}

/// Where the director should look, while a battle is being fought.
export function battleFocus() { return state && !state.over ? { x: state.x, z: state.z } : null; }

function drawHud() {
  const s = state, h = $('bhud');
  h.hidden = false;
  $('bh-name').textContent = s.zh;
  $('bh-year').textContent = s.custom ? '' : s.year;
  const t = Math.floor(s.t);
  $('bh-time').textContent = s.over ? '已结束' : `${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')}`;
  for (const i of [0, 1]) {
    const side = s.sides[i];
    $(`bh-s${i}`).innerHTML = `<div class="bs-name" style="--nc:${side.color}"><i></i>${esc(side.zh)}</div>
      <div class="bs-gens">${side.generals.map((g) => `<span style="color:${RCOL[g.rarity]}">${esc(g.zh)}</span>`).join(' ')}</div>
      <div class="bs-bar"><i style="width:${Math.round(100 * s.alive[i] / Math.max(1, s.start[i]))}%;background:${side.color}"></i></div>
      <div class="bs-num">兵 ${s.alive[i]}/${s.start[i]} · 士气 ${Math.round(s.morale[i] * 100)}%</div>`;
  }
  $('bh-log').textContent = s.log[s.log.length - 1] ?? '';
}

function showResult() {
  const s = state;
  const winner = s.winner === null || s.winner === undefined ? null : s.winner;
  const title = winner === null ? '不分胜负' : `${s.sides[winner].zh} 获胜`;
  let verdict = '';
  if (!s.custom && s.historic >= 0) {
    verdict = winner === s.historic
      ? `<div class="bverdict same">与史实相同</div>`
      : `<div class="bverdict new">改写历史！</div><div class="bhist-real">史实：${esc(s.sides[s.historic].zh)}获胜</div>`;
  }
  $('bresult-card').innerHTML = `
    <div class="bres-name">${esc(s.zh)}${s.custom ? '' : ` · ${esc(s.year)}`}</div>
    <div class="bres-win" style="color:${winner === null ? '#666' : s.sides[winner].color}">${esc(title)}</div>
    ${verdict}
    <div class="bres-grid">
      ${[0, 1].map((i) => `<div style="--nc:${s.sides[i].color}"><b><i></i>${esc(s.sides[i].zh)}</b><span>出阵 ${s.start[i]}</span><span>阵亡 ${s.fallen[i]}</span><span>存活 ${s.alive[i]}</span></div>`).join('')}
    </div>
    ${s.custom || !s.history ? '' : `<div class="bcard-hist">${esc(s.history)}</div>`}
    <div class="bres-btns"><button class="gbtn small" id="bres-close">关闭</button><button class="gbtn gold small" id="bres-more">再来一场</button></div>`;
  $('bresult').hidden = false;
  api.caption(`${s.zh}：${title}`);
  $('bres-close').onclick = () => { $('bresult').hidden = true; };
  $('bres-more').onclick = () => { $('bresult').hidden = true; tab = s.custom ? 'free' : 'famous'; openSheet(); };
}
