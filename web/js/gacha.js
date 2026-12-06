// Summoning legends from history: the panel (crystals, summon, trade, the album, the rules) and the summon
// itself, staged the way popular card games do it: a falling star whose colour tells the best card coming,
// a flash, then the cards turning over one by one, the rarest with light, shaking and a stamp.
// The game side (who comes, crystals, guarantees) is the core's (Gacha.swift); this only shows it.
import * as THREE from './vendor/three.module.min.js';

const RANKS = ['SP', 'LR', 'UR', 'God', 'PrimeGod'];
const RANK_ZH = { SP: 'SP', LR: 'LR', UR: 'UR', God: 'GOD', PrimeGod: 'PRIME GOD' };
const COLORS = ['#5ab0ff', '#b06cff', '#ffb02e', '#ff4a5e', '#fff3c4'];
const ROLE = { research: '研究', war: '军事', prosperity: '繁荣' };
const ROLE_ICON = { research: '📜', war: '⚔️', prosperity: '🌾' };
const BOOST = [2, 4, 7, 12, 20];

let api, legends = [], byKey = {}, state = null, busy = false;
const art = new Map();     // style:key -> data URL of the figure

export async function initGacha(opts) {
  api = opts;
  document.body.insertAdjacentHTML('beforeend', `
  <div class="gacha" id="gacha" hidden>
    <div class="gpanel glass">
      <div class="ghead">
        <div class="gtitle">天意召唤 <span>历史名人</span></div>
        <button class="gclose" id="gclose" aria-label="关闭">✕</button>
      </div>
      <div class="gtabs" role="tablist">
        <button data-tab="summon" class="on">召唤</button><button data-tab="album">图鉴</button><button data-tab="rules">概率</button>
      </div>
      <div class="gbody" id="gtab-summon">
        <div class="gbanner">
          <div class="gbanner-art" id="gbanner-art"></div>
          <div class="gbanner-text">
            <div class="gbanner-name">万古星河</div>
            <div class="gbanner-sub">PrimeGod · God · UR · LR · SP<br>召唤到的名人会来到离你最近的城镇，成为居民，并强化所在国家</div>
          </div>
        </div>
        <div class="gwallet"><span class="crystal"></span><b id="gcrystals">—</b> 月晶</div>
        <div class="gpity" id="gpity"></div>
        <div class="gbuttons">
          <button class="gbtn" id="g1"><b>召唤 ×1</b><span><i class="crystal"></i>160</span></button>
          <button class="gbtn gold" id="g10"><b>召唤 ×10</b><span><i class="crystal"></i>1600</span></button>
        </div>
        <div class="gtrade" id="gtrade"></div>
        <div class="gnote">你是旁观者，这是「天意」：名人降临到镜头附近的城镇。各国也会用自己挖到的矿自己召唤名人。月晶只能在游戏里获得：每个游戏日 80，或用居民上缴的月矿、金矿兑换。不涉及真钱。</div>
      </div>
      <div class="gbody" id="gtab-album" hidden><div class="galbum" id="galbum"></div></div>
      <div class="gbody" id="gtab-rules" hidden><div class="grules" id="grules"></div></div>
    </div>
    <div class="gstage" id="gstage" hidden>
      <canvas id="gsky"></canvas>
      <div class="gflash" id="gflash"></div>
      <div class="gcards" id="gcards"></div>
      <div class="gstamp" id="gstamp"></div>
      <button class="gskip glass" id="gskip">跳过</button>
      <div class="ghint" id="ghint">轻点继续</div>
    </div>
    <div class="gdetail" id="gdetail" hidden></div>
  </div>`);
  const $ = (id) => document.getElementById(id);
  legends = await api.request('legends');
  byKey = Object.fromEntries((legends || []).map((l) => [l.key, l]));
  $('gclose').onclick = close;
  for (const b of document.querySelectorAll('.gtabs button')) b.onclick = () => tab(b.dataset.tab);
  $('g1').onclick = () => summon(1);
  $('g10').onclick = () => summon(10);
  $('gskip').onclick = () => { skipAll = true; advance(); };
  $('gstage').addEventListener('click', (e) => { if (e.target.id !== 'gskip') advance(); });
  $('gdetail').onclick = () => { $('gdetail').hidden = true; };
  rules();
}

export async function openGacha() {
  document.getElementById('gacha').hidden = false;
  api.pause(true);
  await refresh();
  bannerArt();
}

function close() {
  if (busy) return;
  document.getElementById('gacha').hidden = true;
  api.pause(false);
}

function tab(name) {
  for (const b of document.querySelectorAll('.gtabs button')) b.classList.toggle('on', b.dataset.tab === name);
  for (const t of ['summon', 'album', 'rules']) document.getElementById('gtab-' + t).hidden = t !== name;
  if (name === 'album') album();
}

async function refresh() {
  state = await api.request('state');
  if (!state) return;
  document.getElementById('gcrystals').textContent = state.crystals.toLocaleString();
  document.getElementById('g1').disabled = state.crystals < state.cost;
  document.getElementById('g10').disabled = state.crystals < state.cost * 10;
  document.getElementById('gpity').innerHTML =
    `<span>UR 保底 <b>${10 - state.sinceUR}</b></span><span>神 保底 <b>${90 - state.sinceGod}</b></span><span>至神 保底 <b>${300 - state.sincePrime}</b></span><span>已召唤 <b>${state.pulls}</b></span>`;
  const names = { moon_ore: '月矿', gold_ore: '金矿' };
  document.getElementById('gtrade').innerHTML = Object.keys(state.rates).sort().map((k) =>
    `<div class="gtrade-row"><span>${names[k] ?? k} <b>${state.ore[k] ?? 0}</b> · 1 换 ${state.rates[k]} 月晶</span>
      <button data-ore="${k}" ${state.ore[k] ? '' : 'disabled'}>全部兑换</button></div>`).join('');
  for (const b of document.querySelectorAll('[data-ore]')) b.onclick = async () => {
    await api.request('trade', { ore: b.dataset.ore, count: state.ore[b.dataset.ore] });
    refresh();
  };
}

// ---- figures for the cards ---------------------------------------------------------------------------------
let figScene = null, figCam, figTarget, figCanvas;
async function figure(key, dark = false, plain = false) {
  const style = plain ? 'block' : api.style();
  const id = style + ':' + key + (dark ? ':dark' : '');
  if (art.has(id)) return art.get(id);
  const l = byKey[key];
  const anime3d = style === 'vrm' && api.vrmFigure ? await api.vrmFigure(l) : null;
  const mesh = anime3d ? null : await api.request('figure', { legend: l, style: style === 'anime' ? 'anime' : 'block' });
  if (!mesh && !anime3d) return '';
  if (!figScene) {
    // drawn by the page's own renderer into a picture (a second WebGL context would not share the
    // characters' materials)
    figTarget = new THREE.WebGLRenderTarget(240, 300, { samples: 4 });
    figTarget.texture.colorSpace = THREE.SRGBColorSpace;
    figCanvas = document.createElement('canvas');
    figCanvas.width = 240; figCanvas.height = 300;
    figScene = new THREE.Scene();
    figScene.add(new THREE.HemisphereLight(0xffffff, 0xb0a090, 0.75 * Math.PI));
    const sun = new THREE.DirectionalLight(0xfff0e0, 0.5 * Math.PI);
    sun.position.set(1, 2, 2);
    figScene.add(sun);
    figCam = new THREE.PerspectiveCamera(30, 240 / 300, 0.01, 20);
  }
  let m, g = null, mat = null, bb;
  if (anime3d) {
    m = anime3d;
    if (dark) { mat = new THREE.MeshBasicMaterial({ color: 0x0d1526 }); m.traverse((o) => { if (o.isMesh) o.material = mat; }); }
    m.rotation.y = -0.35;
    // (the character is scaled to stand one unit tall; its bone rig cannot be measured with a box)
    bb = new THREE.Box3(new THREE.Vector3(-0.35, 0, -0.35), new THREE.Vector3(0.35, 1, 0.35));
  } else {
    g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(mesh.pos, 3));
    g.setAttribute('normal', new THREE.BufferAttribute(mesh.nor, 3));
    g.setAttribute('uv', new THREE.BufferAttribute(mesh.uv, 2));
    g.setIndex(new THREE.BufferAttribute(mesh.idx, 1));
    g.computeBoundingBox();
    mat = dark ? new THREE.MeshBasicMaterial({ color: 0x0d1526 }) : new THREE.MeshLambertMaterial({ map: api.palette() });
    m = new THREE.Mesh(g, mat);
    if (!dark) m.add(new THREE.Mesh(g, api.outline()));
    m.rotation.y = -0.45;
    bb = g.boundingBox;
  }
  figScene.add(m);
  const h = bb.max.y - bb.min.y;
  figCam.position.set(0, bb.min.y + h * 0.55, h * (anime3d ? 1.75 : 2.25));
  figCam.lookAt(0, bb.min.y + h * 0.5, 0);
  const r = api.renderer();
  const prevTarget = r.getRenderTarget(), prevClear = r.getClearAlpha(), prevShadow = r.shadowMap.enabled;
  const prevColor = new THREE.Color(); r.getClearColor(prevColor);
  r.setRenderTarget(figTarget);
  r.setClearColor(0x000000, 0);
  r.clear();
  r.render(figScene, figCam);
  const px = new Uint8Array(240 * 300 * 4);
  r.readRenderTargetPixels(figTarget, 0, 0, 240, 300, px);
  r.setRenderTarget(prevTarget);
  r.setClearColor(prevColor, prevClear);
  // rows come bottom first
  const img = new ImageData(240, 300);
  for (let y = 0; y < 300; y++) img.data.set(px.subarray((299 - y) * 960, (300 - y) * 960), y * 960);
  figCanvas.getContext('2d').putImageData(img, 0, 0);
  const url = figCanvas.toDataURL('image/png');
  void prevShadow;
  figScene.remove(m); if (g) g.dispose(); if (mat) mat.dispose();
  art.set(id, url);
  return url;
}

async function bannerArt() {
  const top = legends.filter((l) => l.rank === 4).slice(0, 3);
  const urls = await Promise.all(top.map((l) => figure(l.key)));
  document.getElementById('gbanner-art').innerHTML = urls.map((u) => `<img src="${u}" alt="">`).join('');
}

function cardHTML(l, url, extra = '') {
  return `<div class="gcard r${l.rank}" style="--rc:${COLORS[l.rank]}">
    <div class="gcard-glow"></div>
    <div class="gcard-rank">${RANK_ZH[l.rarity]}</div>
    <div class="gcard-art">${url ? `<img src="${url}" alt="">` : ''}</div>
    <div class="gcard-name">${l.zh}</div>
    <div class="gcard-en">${l.en}</div>
    <div class="gcard-meta">${ROLE_ICON[l.role]} ${ROLE[l.role]} +${BOOST[l.rank]}%</div>
    <div class="gcard-years">${l.years}</div>
    ${extra}
  </div>`;
}

async function album() {
  await refresh();
  const owned = Object.fromEntries((state?.cards || []).map((c) => [c.key, c]));
  const list = [...legends].sort((a, b) => b.rank - a.rank || a.key.localeCompare(b.key));
  const el = document.getElementById('galbum');
  const have = list.filter((l) => owned[l.key]).length;
  el.innerHTML = `<div class="galbum-head">已收集 ${have} / ${list.length}</div>` + list.map((l) =>
    `<button class="galbum-item ${owned[l.key] ? '' : 'locked'}" data-key="${l.key}" style="--rc:${COLORS[l.rank]}">
      <span class="ai-art" data-art="${l.key}"></span>
      <span class="ai-rank">${RANK_ZH[l.rarity]}</span>
      <span class="ai-name">${owned[l.key] ? l.zh : '？？？'}</span>
      ${owned[l.key] && owned[l.key].copies > 1 ? `<span class="ai-copies">×${owned[l.key].copies}</span>` : ''}
    </button>`).join('');
  for (const b of el.querySelectorAll('.galbum-item')) b.onclick = () => detail(b.dataset.key, owned[b.dataset.key]);
  // pictures are made only for the items scrolled into view, one at a time (there are hundreds); locked
  // legends are a plain dark figure
  const queue = [];
  let running = false;
  const pump = async () => {
    if (running) return;
    running = true;
    while (queue.length) {
      const sEl = queue.shift(), k = sEl.dataset.art;
      const u = await figure(k, !owned[k], !owned[k]);
      if (u) sEl.style.backgroundImage = `url(${u})`;
      await new Promise((r) => requestAnimationFrame(r));
    }
    running = false;
  };
  const io = new IntersectionObserver((entries) => {
    for (const e of entries) if (e.isIntersecting) { io.unobserve(e.target); queue.push(e.target); }
    pump();
  }, { root: el.closest('.gbody'), rootMargin: '120px' });
  for (const sEl of el.querySelectorAll('[data-art]')) io.observe(sEl);
}

async function detail(key, card) {
  const l = byKey[key], d = document.getElementById('gdetail');
  const url = card ? await figure(key) : await figure(key, true);
  const copies = card ? card.copies : 0;
  const boost = BOOST[l.rank] * (1 + 0.25 * Math.min(6, Math.max(0, copies - 1)));
  d.innerHTML = `<div class="gdetail-card">${cardHTML(l, url)}
    <div class="gdetail-text glass">
      <div class="gd-title">${card ? l.zh : '尚未召唤'} <span>${l.titleZh}</span></div>
      <div class="gd-line">${l.regionZh} · ${l.years}</div>
      <div class="gd-blurb">${card ? l.blurbZh : '召唤后解锁生平。'}</div>
      <div class="gd-line">${ROLE_ICON[l.role]} 所在国家${ROLE[l.role]} +${boost.toFixed(1).replace(/\.0$/, '')}%${copies > 1 ? `（${copies} 张，含重复加成）` : ''}</div>
      ${card ? `<div class="gd-line">${card.alive ? '正在世界中生活' : '已离世（再次召唤会回来）'}</div>` : ''}
      ${card && card.alive ? `<button class="gbtn small" id="gd-visit">去看看</button>` : ''}
    </div></div>`;
  d.hidden = false;
  const v = document.getElementById('gd-visit');
  if (v) v.onclick = async (e) => { e.stopPropagation(); const at = await api.request('where', { agent: card.agent }); if (at) { close(); api.flyTo(at); } };
}

function rules() {
  document.getElementById('grules').innerHTML = `
    <table>
      <tr><th>稀有度</th><th>概率</th><th>每张加成</th><th>名人</th></tr>
      ${[4, 3, 2, 1, 0].map((r) => `<tr><td style="color:${COLORS[r]};font-weight:700">${RANK_ZH[RANKS[r]]}</td>
        <td>${['剩余（约 72.5%）', '20%', '6%', '1.2%', '0.3%'][r]}</td><td>+${BOOST[r]}%</td>
        <td>${legends.filter((l) => l.rank === r).length}</td></tr>`).join('')}
    </table>
    <ul>
      <li>每 10 次召唤必出 UR 或更高。</li>
      <li>第 74 次起，神或更高的概率每次提高 6%；第 90 次必出（其中五分之一为至神）。</li>
      <li>第 300 次必出至神。</li>
      <li>名人会成为离召唤点最近的城镇的居民，并按领域强化所在国家：研究速度、军事力量或每小时额外粮食。重复获得时，每张加成再提高 25%（最多 6 张），每个领域最多 +100%。</li>
      <li>名人会衰老、离世；再次召唤到同一位时，他（她）会回来。</li>
      <li>月晶只能在游戏中获得，不涉及真钱。同一个世界的召唤结果是固定的（由世界种子决定）。</li>
    </ul>`;
}

// ---- the summon --------------------------------------------------------------------------------------------
let queue = [], shown = 0, skipAll = false, onDone = null, stageStep = null;

async function summon(n) {
  if (busy) return;
  const got = await api.request('summon', { n });
  if (!got) { refresh(); return; }
  busy = true;
  const best = Math.max(...got.map((p) => p.rank));
  // models for the cards first, so nothing waits during the show
  const urls = await Promise.all(got.map((p) => figure(p.key)));
  queue = got.map((p, i) => ({ ...p, legend: byKey[p.key], url: urls[i] }));
  shown = 0; skipAll = false;
  const stage = document.getElementById('gstage');
  stage.hidden = false;
  document.getElementById('gcards').innerHTML = '';
  document.getElementById('gstamp').className = 'gstamp';
  document.getElementById('ghint').style.opacity = 0;
  await meteor(best, n);
  flash(best);
  if (n === 1) { stageStep = 'single'; revealSingle(0); }
  else { stageStep = 'fan'; layoutFan(); }
  await new Promise((r) => { onDone = r; });
  stage.hidden = true;
  busy = false;
  await refresh();
  if (n >= 1) summary(got);
}

function advance() {
  if (!stageStep) return;
  if (stageStep === 'single') { stageStep = null; finish(); return; }
  if (stageStep === 'fan') {
    if (skipAll) { while (shown < queue.length) flip(shown++, true); stageStep = 'done'; hint('轻点结束'); return; }
    if (shown < queue.length) { flip(shown++); if (shown === queue.length) { stageStep = 'done'; hint('轻点结束'); } return; }
  }
  if (stageStep === 'done') { stageStep = null; finish(); }
}

function finish() { const d = onDone; onDone = null; if (d) d(); }

function hint(t) { const h = document.getElementById('ghint'); h.textContent = t; h.style.opacity = 1; }

function revealSingle(i) {
  const p = queue[i];
  const box = document.getElementById('gcards');
  box.className = 'gcards single';
  box.innerHTML = `<div class="gslot big flipped">${cardHTML(p.legend, p.url, p.new ? '<div class="gnew">NEW</div>' : '')}</div>`;
  celebrate(p.rank);
  hint('轻点继续');
}

function layoutFan() {
  const box = document.getElementById('gcards');
  box.className = 'gcards fan';
  box.innerHTML = queue.map((p, i) => `<div class="gslot" style="--i:${i}" data-i="${i}">
    <div class="gback" style="--rc:${COLORS[p.rank]}"><div class="gback-mark">✦</div></div>
    ${cardHTML(p.legend, p.url, p.new ? '<div class="gnew">NEW</div>' : '')}
  </div>`).join('');
  for (const s of box.querySelectorAll('.gslot')) s.onclick = (e) => { e.stopPropagation(); const i = +s.dataset.i; if (!s.classList.contains('flipped')) flip(i); if ([...box.querySelectorAll('.gslot')].every((x) => x.classList.contains('flipped'))) { shown = queue.length; stageStep = 'done'; hint('轻点结束'); } };
  hint('轻点翻开');
}

function flip(i, quiet = false) {
  const s = document.querySelector(`.gslot[data-i="${i}"]`);
  if (!s || s.classList.contains('flipped')) return;
  s.classList.add('flipped');
  if (!quiet) celebrate(queue[i].rank);
}

function celebrate(rank) {
  const stage = document.getElementById('gstage');
  if (rank >= 2) burst(rank);
  if (rank >= 3) {
    stage.classList.remove('shake'); void stage.offsetWidth; stage.classList.add('shake');
    const st = document.getElementById('gstamp');
    st.textContent = rank === 4 ? 'PRIME GOD' : 'GOD';
    st.className = 'gstamp r' + rank; void st.offsetWidth; st.classList.add('show');
  }
}

function flash(rank) {
  const f = document.getElementById('gflash');
  f.style.background = rank === 4 ? 'radial-gradient(circle, #fff, #ffe9a8 40%, #ff9ad5 70%, #8ad8ff)' : `radial-gradient(circle, #fff, ${COLORS[rank]})`;
  f.classList.remove('go'); void f.offsetWidth; f.classList.add('go');
}

// the sky: stars, falling stars whose colour tells the best card, and bursts of light
let sky, ctx, particles = [], rays = 0, raf = 0;
function setupSky() {
  sky = document.getElementById('gsky');
  ctx = sky.getContext('2d');
  const dpr = Math.min(2, devicePixelRatio);
  sky.width = innerWidth * dpr; sky.height = innerHeight * dpr;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
}
const stars = Array.from({ length: 160 }, () => ({ x: Math.random(), y: Math.random(), r: Math.random() * 1.4 + 0.3, t: Math.random() * 6 }));

function drawSky(now, extra) {
  const w = innerWidth, h = innerHeight;
  const g = ctx.createLinearGradient(0, 0, 0, h);
  g.addColorStop(0, '#060b1e'); g.addColorStop(1, '#1b2350');
  ctx.fillStyle = g; ctx.fillRect(0, 0, w, h);
  for (const s of stars) {
    ctx.globalAlpha = 0.35 + 0.65 * Math.abs(Math.sin(now / 900 + s.t));
    ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.arc(s.x * w, s.y * h, s.r, 0, 7); ctx.fill();
  }
  ctx.globalAlpha = 1;
  if (rays > 0) {
    ctx.save(); ctx.translate(w / 2, h / 2); ctx.rotate(now / 2400);
    for (let i = 0; i < 16; i++) {
      ctx.rotate(Math.PI / 8);
      const gr = ctx.createLinearGradient(0, 0, Math.max(w, h), 0);
      gr.addColorStop(0, `rgba(255,240,200,${0.28 * rays})`); gr.addColorStop(1, 'rgba(255,240,200,0)');
      ctx.fillStyle = gr; ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(Math.max(w, h), -40); ctx.lineTo(Math.max(w, h), 40); ctx.fill();
    }
    ctx.restore();
  }
  if (extra) extra(now);
  particles = particles.filter((p) => p.life > 0);
  for (const p of particles) {
    p.x += p.vx; p.y += p.vy; p.vy += 0.04; p.life -= 1;
    ctx.globalAlpha = Math.min(1, p.life / 30);
    ctx.fillStyle = p.c; ctx.beginPath(); ctx.arc(p.x, p.y, p.r, 0, 7); ctx.fill();
  }
  ctx.globalAlpha = 1;
}

function loopSky() {
  cancelAnimationFrame(raf);
  const tick = (now) => {
    if (document.getElementById('gstage').hidden) return;
    drawSky(now, meteorDraw);
    raf = requestAnimationFrame(tick);
  };
  raf = requestAnimationFrame(tick);
}

let meteorDraw = null;
function meteor(rank, n) {
  setupSky();
  rays = rank >= 3 ? 1 : 0;
  particles = [];
  return new Promise((resolve) => {
    const w = innerWidth, h = innerHeight, t0 = performance.now(), dur = rank >= 3 ? 2200 : 1600;
    const count = n > 1 ? 5 : 1;
    const color = (i) => rank === 4 ? `hsl(${(performance.now() / 4 + i * 70) % 360},100%,75%)` : COLORS[Math.max(i === 0 ? rank : Math.min(rank, 2), 0)];
    meteorDraw = (now) => {
      const k = Math.min(1, (now - t0) / dur);
      for (let i = 0; i < count; i++) {
        const lag = i * 0.08, q = Math.max(0, Math.min(1, (k - lag) / (1 - lag)));
        if (q <= 0) continue;
        const sx = w * (1.1 - i * 0.07), sy = -h * 0.1 + i * 26, ex = w * (0.5 - i * 0.04), ey = h * (0.5 + i * 0.02);
        const e = 1 - Math.pow(1 - q, 3);
        const x = sx + (ex - sx) * e, y = sy + (ey - sy) * e;
        const c = color(i);
        const tail = ctx.createLinearGradient(x, y, x + (sx - ex) * 0.35, y + (sy - ey) * 0.35);
        tail.addColorStop(0, c); tail.addColorStop(1, 'rgba(255,255,255,0)');
        ctx.strokeStyle = tail; ctx.lineWidth = i === 0 ? 7 : 4; ctx.lineCap = 'round';
        ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x + (sx - ex) * 0.35, y + (sy - ey) * 0.35); ctx.stroke();
        ctx.fillStyle = '#fff'; ctx.shadowColor = c; ctx.shadowBlur = 30;
        ctx.beginPath(); ctx.arc(x, y, i === 0 ? 7 : 4, 0, 7); ctx.fill(); ctx.shadowBlur = 0;
        if (Math.random() < 0.6) particles.push({ x, y, vx: (Math.random() - 0.5) * 1.5, vy: (Math.random() - 0.5) * 1.5, r: Math.random() * 2 + 0.5, c, life: 40 });
      }
      if (k >= 1 && meteorDraw) { meteorDraw = null; resolve(); }
    };
    loopSky();
    setTimeout(() => { if (meteorDraw) { meteorDraw = null; resolve(); } }, dur + 400);
  });
}

function burst(rank) {
  const w = innerWidth, h = innerHeight;
  const n = [0, 0, 60, 120, 220][rank];
  for (let i = 0; i < n; i++) {
    const a = Math.random() * Math.PI * 2, v = Math.random() * (rank === 4 ? 9 : 6) + 1;
    const c = rank === 4 ? `hsl(${Math.random() * 360},100%,75%)` : COLORS[rank];
    particles.push({ x: w / 2, y: h / 2, vx: Math.cos(a) * v, vy: Math.sin(a) * v - 2, r: Math.random() * 3 + 1, c, life: 60 + Math.random() * 40 });
  }
  if (rank >= 3) rays = 1;
}

function summary(got) {
  // the panel shows what came last, best first
  const el = document.getElementById('gtab-summon');
  let box = document.getElementById('glast');
  if (!box) { box = document.createElement('div'); box.id = 'glast'; box.className = 'glast'; el.appendChild(box); }
  const sorted = [...got].sort((a, b) => b.rank - a.rank);
  box.innerHTML = `<div class="glast-head">刚刚召唤</div><div class="glast-row">${sorted.map((p) =>
    `<button class="glast-item" data-key="${p.key}" style="--rc:${COLORS[p.rank]}"><span>${RANK_ZH[p.rarity]}</span>${byKey[p.key].zh}${p.new ? '<i>NEW</i>' : ''}</button>`).join('')}</div>`;
  for (const b of box.querySelectorAll('.glast-item')) b.onclick = () => detail(b.dataset.key, state.cards.find((c) => c.key === b.dataset.key));
}
