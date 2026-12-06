// The game's panels, as on iOS: the map (terrain or nations), the nations, the chronicle, and a town's card.
// Everything shown comes from the core (mp_nations, mp_chronicle, mp_city, mp_map); this only lays it out.

let api;
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

export function initPanels(opts) {
  api = opts;
  document.body.insertAdjacentHTML('beforeend', `
  <nav class="dock glass" id="dock">
    <button data-panel="map"><span>🗺️</span>地图</button>
    <button data-panel="nations"><span>🏳️</span>国家</button>
    <button data-panel="chronicle"><span>📜</span>纪事</button>
    <button data-panel="towns"><span>🏘️</span>城镇</button>
  </nav>
  <div class="sheet" id="sheet" hidden>
    <div class="sheet-card glass">
      <div class="sheet-head"><div class="sheet-title" id="sheet-title"></div><button class="gclose" id="sheet-close" aria-label="关闭">✕</button></div>
      <div class="sheet-tools" id="sheet-tools"></div>
      <div class="sheet-body" id="sheet-body"></div>
    </div>
  </div>`);
  for (const b of document.querySelectorAll('[data-panel]')) b.onclick = () => open(b.dataset.panel);
  $('sheet-close').onclick = close;
  $('sheet').addEventListener('click', (e) => { if (e.target.id === 'sheet') close(); });
}

let current = null, timer = 0;
function close() { $('sheet').hidden = true; current = null; clearInterval(timer); }
export function openCity(id) { open('city', id); }

async function open(name, arg) {
  current = name;
  $('sheet').hidden = false;
  $('sheet-tools').innerHTML = '';
  $('sheet-body').innerHTML = '<div class="sheet-empty">载入中…</div>';
  clearInterval(timer);
  const draw = { map, nations, chronicle, towns, city: () => city(arg) }[name];
  $('sheet-title').textContent = { map: '地图', nations: '国家', chronicle: '纪事', towns: '城镇', city: '城镇' }[name];
  await draw();
  // living panels refresh while open (the map only when asked)
  if (name !== 'map') timer = setInterval(() => { if (current === name) draw(); }, 2500);
}

// ---- nations --------------------------------------------------------------------------------------------------
async function nations() {
  const d = await api.request('nations');
  if (!d) return;
  const pct = (v) => Math.round(v * 100) + '%';
  $('sheet-body').innerHTML = `<div class="ncards">${d.nations.map((n) => `
    <div class="ncard" style="--nc:${esc(n.color)}">
      <div class="ncard-head"><i></i><b>${esc(n.name)}</b>${n.founder ? `<span class="tag pg">至神 ${esc(n.founder)} 所建</span>` : ''}${n.atWar ? '<span class="tag war">交战中</span>' : ''}${n.landless ? '<span class="tag">流亡</span>' : ''}</div>
      <div class="ncard-grid">
        <span>首领</span><b>${n.ruler ? '★ ' + esc(n.ruler) : esc(n.leader)}</b><span>人口</span><b>${n.pop}</b>
        <span>城镇</span><b>${n.towns}</b><span>士兵</span><b>${n.soldiers}</b>
        <span>科技</span><b>${esc(n.tech)}</b><span>名人</span><b>${n.legends}</b>
        <span>实力占比</span><b>${pct(n.share)}</b><span>人口压力</span><b>${pct(n.pressure)}</b>
        <span>国库月晶</span><b>${n.crystals}</b><span></span><b></b>
      </div>
      <div class="bar-line"><i style="width:${Math.min(100, n.share * 100)}%"></i></div>
      ${n.allies.length ? `<div class="ncard-line">盟友：${n.allies.map(esc).join('、')}</div>` : ''}
      ${n.foes.length ? `<div class="ncard-line war">敌国：${n.foes.map(esc).join('、')}</div>` : ''}
    </div>`).join('')}</div>
    <div class="rels-head">国家关系</div>
    <div class="rels">${d.relations.map((r) => `<div class="rel"><i style="background:${esc(r.ca)}"></i>${esc(r.a)}
      <span class="rel-state s${r.state}">${['和平', '战争', '停战'][r.state] ?? ''}${r.pact ? ' · 同盟' : ''}</span>
      <i style="background:${esc(r.cb)}"></i>${esc(r.b)}</div>`).join('')}</div>`;
}

// ---- chronicle ------------------------------------------------------------------------------------------------
let majorOnly = false;
async function chronicle() {
  if (!$('chron-major')) {
    $('sheet-tools').innerHTML = `<label class="toggle"><input type="checkbox" id="chron-major"> 只看大事</label>`;
    $('chron-major').checked = majorOnly;
    $('chron-major').onchange = () => { majorOnly = $('chron-major').checked; chronicle(); };
  }
  const list = await api.request('chronicle', { major: majorOnly ? 1 : 0, limit: 120 });
  if (!list) return;
  $('sheet-body').innerHTML = list.length ? `<div class="chron">${list.map((c) => `
    <button class="chron-item ${c.major ? 'major' : ''}" data-x="${c.x}" data-z="${c.z}">
      <span class="chron-day">第 ${c.day} 天</span><span class="chron-text">${esc(c.text)}</span>
      <span class="chron-place">${esc(c.place)}${c.gone ? '（已不存在）' : ''}</span>
    </button>`).join('')}</div>` : '<div class="sheet-empty">还没有记载</div>';
  for (const b of document.querySelectorAll('.chron-item')) b.onclick = () => { close(); api.flyTo({ x: +b.dataset.x, z: +b.dataset.z }); };
}

// ---- towns ----------------------------------------------------------------------------------------------------
async function towns() {
  const list = await api.request('towns');
  if (!list) return;
  const sorted = [...list].sort((a, b) => b.pop - a.pop);
  $('sheet-body').innerHTML = `<div class="tlist">${sorted.map((t) => `
    <button class="titem" data-id="${t.id}" style="--nc:${esc(t.color)}"><i></i><b>${esc(t.name)}</b>${t.capital ? '<span class="tag">首都</span>' : ''}
      <span>${esc(t.nation)}</span><span>${esc(t.kind)}</span><span class="tpop">${t.pop} 人</span></button>`).join('')}</div>`;
  for (const b of document.querySelectorAll('.titem')) b.onclick = () => open('city', +b.dataset.id);
}

async function city(id) {
  const c = await api.request('city', { id });
  if (!c) { $('sheet-body').innerHTML = '<div class="sheet-empty">这座城镇已不存在</div>'; return; }
  $('sheet-title').textContent = c.name;
  const avg = c.levels.length ? Math.round(c.levels.reduce((a, b) => a + b, 0) / c.levels.length) : 0;
  $('sheet-tools').innerHTML = `<button class="chip" id="city-go">去看看</button>`;
  $('city-go').onclick = async () => { const t = (await api.request('towns')).find((x) => x.id === id); if (t) { close(); api.flyTo(t); } };
  $('sheet-body').innerHTML = `
    <div class="ncard" style="--nc:${esc(c.color)}">
      <div class="ncard-head"><i></i><b>${esc(c.nation)}</b>${c.capital ? '<span class="tag">首都</span>' : ''}${c.siege ? '<span class="tag war">被围</span>' : ''}<span class="tag">${esc(c.kindName)}</span></div>
      <div class="ncard-grid">
        <span>人口</span><b>${c.pop}</b><span>士兵</span><b>${c.soldiers}</b>
        <span>床位</span><b>${c.beds}</b><span>无家可归</span><b>${c.homeless}</b>
        <span>平均等级</span><b>${avg}</b><span>最高等级</span><b>${c.levels[0] ?? 0}</b>
        <span>治理</span><b>${Math.round(c.governance * 100)}%</b><span>不满</span><b>${Math.round(c.unrest * 100)}%</b>
      </div>
    </div>
    ${c.legends.length ? `<div class="rels-head">名人</div><div class="chips">${c.legends.map((l) => `<span class="chip-s">${esc(l)}</span>`).join('')}</div>` : ''}
    <div class="rels-head">库存</div><div class="chips">${c.stocks.map(([k, n]) => `<span class="chip-s">${esc(k)} ${esc(n)}</span>`).join('') || '—'}</div>
    ${c.landmarks.length ? `<div class="rels-head">地标</div><div class="chips">${c.landmarks.map((l) => `<span class="chip-s">${esc(l)}</span>`).join('')}</div>` : ''}
    ${c.history.length ? `<div class="rels-head">城史</div><div class="chron">${c.history.slice(0, 30).map((h) => `<div class="chron-item"><span class="chron-text">${esc(h)}</span></div>`).join('')}</div>` : ''}`;
}

// ---- map ------------------------------------------------------------------------------------------------------
let political = true, reach = 24;
async function map() {
  if (!$('map-mode')) {
    $('sheet-tools').innerHTML = `<div class="seg"><button id="map-mode">${political ? '国土' : '地形'}</button><button id="map-in">＋</button><button id="map-out">－</button></div><span class="map-hint">点一下地图就去那里</span>`;
    $('map-mode').onclick = () => { political = !political; $('map-mode').textContent = political ? '国土' : '地形'; map(); };
    $('map-in').onclick = () => { reach = Math.max(6, Math.round(reach / 1.6)); map(); };
    $('map-out').onclick = () => { reach = Math.min(200, Math.round(reach * 1.6)); map(); };
  }
  const at = api.focus();
  const d = await api.request('map', { x: at.x, z: at.z, reach, political: political ? 1 : 0 });
  if (!d || !d.pixels) return;
  const c = document.createElement('canvas');
  c.width = d.w; c.height = d.h;
  c.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(d.pixels.buffer), d.w, d.h), 0, 0);
  const wrap = document.createElement('div');
  wrap.className = 'map-wrap';
  wrap.appendChild(c);
  const shown = d.markers.filter((m) => ['capital', 'town', 'city', 'army', 'player', 'monument'].includes(m.kind)).slice(0, 120);
  for (const m of shown) {
    const el = document.createElement('div');
    el.className = 'map-mark k-' + m.kind;
    el.style.left = (m.fx * 100) + '%'; el.style.top = (m.fy * 100) + '%';
    el.style.setProperty('--nc', m.color || '#fff');
    el.innerHTML = m.kind === 'army' ? '⚑' : `<i></i>${m.kind === 'capital' || m.kind === 'city' || m.kind === 'town' ? esc(m.name) : ''}`;
    wrap.appendChild(el);
  }
  // the camera's own spot
  const me = document.createElement('div');
  me.className = 'map-me';
  me.style.left = ((at.x - d.ox) / d.span * 100) + '%'; me.style.top = ((at.z - d.oz) / d.span * 100) + '%';
  wrap.appendChild(me);
  c.onclick = (e) => {
    const r = c.getBoundingClientRect();
    const fx = (e.clientX - r.left) / r.width, fy = (e.clientY - r.top) / r.height;
    close();
    api.flyTo({ x: d.ox + fx * d.span, z: d.oz + fy * d.span });
  };
  $('sheet-body').innerHTML = '';
  $('sheet-body').appendChild(wrap);
}
