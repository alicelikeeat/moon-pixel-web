// A legend's profile card, in the manner of the "every human who ever lived" card games: a pixel scene with
// the figure in it, a serial number, rarity and an overall score, life dates, a radar of six abilities with
// grades, talents (three shown, the rest behind 查看更多), a holographic foil that moves as you tilt, a heart
// to keep favourites, and a share button. The numbers come from who the legend is (rarity, role) and a hash
// of their key, so every card is always the same.

const COLORS = ['#5ab0ff', '#b06cff', '#ffb02e', '#ff4a5e', '#f5d36a'];
const RANK_TAG = ['SP', 'LR', 'UR', 'GOD', 'PG'];
const STATS = ['统率', '智力', '政治', '名气', '魅力', '武力'];
// which abilities each kind of legend leans on (weights for the six above)
const LEAN = {
  war: [1.25, 0.95, 0.8, 1.0, 0.9, 1.25],
  research: [0.7, 1.3, 0.9, 1.05, 0.95, 0.65],
  prosperity: [0.95, 1.05, 1.3, 1.0, 1.15, 0.75],
};
const TALENTS = {
  war: ['用兵如神', '奇袭', '以少胜多', '阵法精通', '骑兵统帅', '攻城略地', '坚守不退', '治军严明', '鼓舞士气', '远交近攻', '料敌先机', '百战百胜'],
  research: ['创意联想', '空间推理', '实验设计', '博闻强记', '格物致知', '著书立说', '洞察本质', '数理天赋', '妙手巧思', '观星测天', '触类旁通', '开宗立派'],
  prosperity: ['治国理政', '知人善任', '开源节流', '兴修水利', '变法图强', '纵横捭阖', '安抚百姓', '通商四海', '礼贤下士', '雄才大略', '整顿吏治', '文化昌盛'],
};
const KEEP = 'moonpixel.favourites';

function hash(s) { let h = 2166136261; for (const c of s) { h ^= c.codePointAt(0); h = Math.imul(h, 16777619); } return h >>> 0; }
function rng(seed) { let x = seed || 1; return () => { x ^= x << 13; x ^= x >>> 17; x ^= x << 5; return ((x >>> 0) % 100000) / 100000; }; }
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

/** The card's numbers: six abilities (each with a grade), talents with grades, the overall score, a serial. */
export function profileOf(l) {
  const r = rng(hash(l.key));
  const base = [62, 78, 96, 118, 142][l.rank];
  const lean = LEAN[l.role] || LEAN.prosperity;
  const stats = STATS.map((name, i) => {
    let v = base * lean[i] + (r() - 0.4) * 34;
    if (name === '名气') v += l.rank * 9;
    return Math.max(18, Math.round(v));
  });
  const pool = [...(TALENTS[l.role] || TALENTS.prosperity)];
  for (let i = pool.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [pool[i], pool[j]] = [pool[j], pool[i]]; }
  const talents = pool.slice(0, 4 + l.rank + Math.floor(r() * 3)).map((name, i) => ({ name, grade: Math.max(0, Math.min(4, l.rank - (i < 3 ? 0 : 1 + Math.floor(r() * 2)))) }));
  const score = Math.round(stats.reduce((a, b) => a + b, 0) / 6 * 1.08);
  const serial = String(hash(l.key + ':no') % 1e11).padStart(11, '0');
  return { stats, talents, score, serial };
}
/** A grade for one ability, on the game's own scale. */
function grade(v) { return v >= 170 ? 4 : v >= 145 ? 3 : v >= 120 ? 2 : v >= 100 ? 1 : v >= 85 ? 0 : -1; }

function favourites() { try { return new Set(JSON.parse(localStorage.getItem(KEEP) || '[]')); } catch { return new Set(); } }
function setFavourite(key, on) {
  const f = favourites(); if (on) f.add(key); else f.delete(key);
  try { localStorage.setItem(KEEP, JSON.stringify([...f])); } catch {}
}
export function isFavourite(key) { return favourites().has(key); }

// ---- the pixel scene ---------------------------------------------------------------------------------------
/** A small pixel picture: the sky of their rarity, ground tiles, trees and lamps, the figure in the middle. */
export async function scene(l, figureURL, locked) {
  const W = 120, H = 70;
  const cv = document.createElement('canvas'); cv.width = W; cv.height = H;
  const g = cv.getContext('2d'); g.imageSmoothingEnabled = false;
  const r = rng(hash(l.key + ':scene'));
  const skies = [['#9fd0ff', '#e8f4ff'], ['#7a5cc8', '#f0b8e0'], ['#ff9a5a', '#ffe2a8'], ['#4a2a6a', '#ff7a8a'], ['#2a2050', '#f5d36a']];
  const [top, bottom] = skies[l.rank];
  const sky = g.createLinearGradient(0, 0, 0, 26); sky.addColorStop(0, top); sky.addColorStop(1, bottom);
  g.fillStyle = sky; g.fillRect(0, 0, W, 26);
  // ground: tiles in two tones, by what kind of legend
  const grounds = { war: ['#b8a888', '#a8987a'], research: ['#9a9aa8', '#8a8a98'], prosperity: ['#8ab868', '#7aa858'] };
  const [ga, gb] = grounds[l.role] || grounds.prosperity;
  for (let y = 22; y < H; y += 4) for (let x = 0; x < W; x += 4) { g.fillStyle = ((x + y) / 4) % 2 ? ga : gb; g.fillRect(x, y, 4, 4); }
  // a road across
  g.fillStyle = '#6a6a78'; for (let x = 0; x < W; x += 2) g.fillRect(x, 54 + Math.round(Math.sin(x / 14) * 2), 2, 5);
  // buildings at the back
  for (let i = 0; i < 2 + Math.floor(r() * 2); i++) {
    const bx = Math.floor(r() * (W - 24)), bw = 16 + Math.floor(r() * 10), bh = 12 + Math.floor(r() * 8);
    if (Math.abs(bx + bw / 2 - W / 2) < 18) continue;
    g.fillStyle = ['#b86a4a', '#c89a6a', '#8a7a9a'][i % 3]; g.fillRect(bx, 34 - bh, bw, bh);
    g.fillStyle = '#5a3a3a'; g.fillRect(bx - 1, 34 - bh - 3, bw + 2, 3);
    g.fillStyle = '#4a6aa8'; for (let wx = bx + 3; wx < bx + bw - 3; wx += 5) g.fillRect(wx, 34 - bh + 4, 2, 3);
  }
  // trees and lamps
  for (let i = 0; i < 7; i++) {
    const x = Math.floor(r() * W), y = 30 + Math.floor(r() * 34);
    if (Math.abs(x - W / 2) < 14 && y > 38) continue;
    if (r() < 0.55) { g.fillStyle = '#6a4a2a'; g.fillRect(x, y - 4, 2, 5); g.fillStyle = r() < 0.5 ? '#4a9a4a' : '#6ab85a'; g.fillRect(x - 3, y - 10, 8, 7); }
    else { g.fillStyle = '#3a3030'; g.fillRect(x, y - 9, 1, 10); g.fillStyle = '#ffe08a'; g.fillRect(x - 1, y - 11, 3, 2); }
  }
  // the figure, pixelated: drawn small and blown up
  if (figureURL) {
    const img = await new Promise((ok) => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => ok(null); i.src = figureURL; });
    if (img) {
      const h = 40, w = Math.round(img.width / img.height * h);
      const small = document.createElement('canvas'); small.width = w; small.height = h;
      const s = small.getContext('2d'); s.imageSmoothingEnabled = true; s.drawImage(img, 0, 0, w, h);
      g.fillStyle = 'rgba(0,0,0,.25)'; g.fillRect(W / 2 - 7, 63, 14, 2);
      if (locked) { s.globalCompositeOperation = 'source-in'; s.fillStyle = '#20202a'; s.fillRect(0, 0, w, h); }
      g.drawImage(small, Math.round(W / 2 - w / 2), 64 - h);
    }
  }
  return cv.toDataURL();
}

// ---- the radar ----------------------------------------------------------------------------------------------
function radar(stats, locked) {
  const cx = 110, cy = 100, R = 62, max = 190;
  const pt = (i, v) => { const a = -Math.PI / 2 + i * Math.PI / 3; return [cx + Math.cos(a) * R * v, cy + Math.sin(a) * R * v]; };
  const ring = (k) => STATS.map((_, i) => pt(i, k).join(',')).join(' ');
  const shape = stats.map((v, i) => pt(i, Math.min(1.08, v / max)));
  const labels = STATS.map((name, i) => {
    const [x, y] = pt(i, 1.52), gr = grade(stats[i]);
    return `<g class="rl" transform="translate(${x},${y})"><text class="rn" y="-6">${name}</text>
      <text class="rv ${gr >= 2 ? 'hi' : ''}" y="12" style="${gr >= 0 ? `fill:${COLORS[gr]}` : ''}">${locked ? '?' : stats[i]}</text>
      ${!locked && gr >= 1 ? `<g transform="translate(${String(stats[i]).length * 5 + 6},6)"><rect x="0" y="-1" width="${RANK_TAG[gr].length * 6.4 + 6}" height="11" rx="2" fill="${COLORS[gr]}"/><text class="rt" x="3" y="8">${RANK_TAG[gr]}</text></g>` : ''}</g>`;
  }).join('');
  return `<svg class="pradar" viewBox="-12 -18 244 240">
    ${[1, 0.75, 0.5, 0.25].map((k) => `<polygon points="${ring(k)}" class="rg"/>`).join('')}
    ${STATS.map((_, i) => `<line x1="${cx}" y1="${cy}" x2="${pt(i, 1)[0]}" y2="${pt(i, 1)[1]}" class="rg"/>`).join('')}
    ${locked ? '' : `<polygon points="${shape.map((p) => p.join(',')).join(' ')}" class="rs"/>
    ${shape.map(([x, y], i) => `<circle cx="${x}" cy="${y}" r="${grade(stats[i]) >= 2 ? 4.5 : 3}" class="rp"/>`).join('')}`}
    ${labels}
  </svg>`;
}

// ---- the card ----------------------------------------------------------------------------------------------
/**
 * Show a legend's profile in `host`. `card` is the owned card (or null when not yet summoned); `extra` holds
 * what the game knows: { boost, copies, alive, onVisit, onBack }.
 */
export async function showProfile(host, l, card, figureURL, extra) {
  const locked = !card;
  const p = profileOf(l);
  const pic = await scene(l, figureURL, locked);
  const fav = isFavourite(l.key);
  const life = (() => { const m = l.years.match(/^(前)?(\d+)–(前)?(\d+)$/); if (!m) return null; const b = (m[1] ? -1 : 1) * +m[2], d = (m[3] ? -1 : 1) * +m[4]; return d - b; })();
  const shown = p.talents.slice(0, 3), more = p.talents.length - 3;
  const tchip = (t) => `<span class="ptal g${t.grade}" style="--tc:${COLORS[t.grade]}"><i>${RANK_TAG[t.grade]}</i>${esc(t.name)}</span>`;
  host.innerHTML = `
  <div class="pwrap">
    <div class="ptop"><button class="pback" id="p-back">← 返回图鉴</button><button class="pfav ${fav ? 'on' : ''}" id="p-fav" aria-label="收藏">${fav ? '♥' : '♡'}</button></div>
    <div class="pcard r${l.rank}" id="p-card" style="--rc:${COLORS[l.rank]}">
      <div class="pfoil"></div><div class="pshine"></div>
      <div class="pscene"><img src="${pic}" alt=""><span class="pno">NO. ${p.serial}</span></div>
      <div class="pbody">
        <div class="pname"><span class="prank" style="background:${COLORS[l.rank]}">${RANK_TAG[l.rank]}</span>
          <b>${locked ? '？？？' : esc(l.zh)}</b><span class="pscore" title="综合">${locked ? '?' : p.score}</span></div>
        <div class="pmeta">${esc(l.years)} · ${esc(l.regionZh)}${locked ? '' : ` · ${esc(l.titleZh)}`}</div>
        <div class="pmeta">${esc(l.en)} · ${l.role === 'war' ? '军事' : l.role === 'research' ? '研究' : '繁荣'} · ${l.female ? '女' : '男'}</div>
        <div class="pstrip">
          <div><span>享年</span><b>${life != null ? `${life}岁` : '—'}</b></div>
          <div><span>持有</span><b>${card ? `${card.copies}张` : '未召唤'}</b></div>
          <div><span>国家加成</span><b>+${extra.boost.toFixed(1).replace(/\.0$/, '')}%</b></div>
        </div>
        <div class="pstate">${card ? (card.alive ? '● 正在世界中生活' : '○ 已离世（再次召唤会回来）') : '召唤后解锁生平与天赋'}</div>
        ${radar(p.stats, locked)}
        <div class="psec">天赋</div>
        <div class="ptals" id="p-tals">${locked ? '<span class="pdim">？？？</span>' : shown.map(tchip).join('') + (more > 0 ? `<button class="pmore" id="p-more">查看更多 <i>${more}</i></button>` : '')}</div>
        ${locked ? '' : `<div class="pbio">${esc(l.blurbZh)}</div>`}
      </div>
    </div>
    <div class="pbtns">
      ${card && card.alive ? '<button class="pbtn" id="p-visit">📍 去看看</button>' : ''}
      <button class="pbtn" id="p-share">⧉ 分享</button>
    </div>
  </div>`;
  const $ = (id) => host.querySelector('#' + id);
  $('p-back').onclick = (e) => { e.stopPropagation(); extra.onBack(); };
  $('p-fav').onclick = (e) => {
    e.stopPropagation();
    const on = !isFavourite(l.key); setFavourite(l.key, on);
    e.currentTarget.classList.toggle('on', on); e.currentTarget.textContent = on ? '♥' : '♡';
  };
  const m = $('p-more');
  if (m) m.onclick = (e) => { e.stopPropagation(); $('p-tals').innerHTML = p.talents.map(tchip).join(''); };
  const v = $('p-visit');
  if (v) v.onclick = (e) => { e.stopPropagation(); extra.onVisit(); };
  $('p-share').onclick = async (e) => {
    e.stopPropagation();
    const text = `我在 MoonPixel 收集到了 ${RANK_TAG[l.rank]}「${l.zh}」（${l.titleZh}，${l.years}），综合 ${p.score}，天赋：${p.talents.slice(0, 3).map((t) => t.name).join('、')}。`;
    try {
      if (navigator.share) await navigator.share({ title: 'MoonPixel 名人卡', text, url: location.href.split('?')[0] });
      else { await navigator.clipboard.writeText(text + ' ' + location.href.split('?')[0]); e.target.textContent = '✓ 已复制'; }
    } catch {}
  };
  for (const el of host.querySelectorAll('.pcard, .pbtns, .ptop')) el.addEventListener('click', (ev) => ev.stopPropagation());
  tilt($('p-card'));
}

/** The foil follows the finger (or the phone's tilt). */
function tilt(card) {
  const set = (x, y) => {
    card.style.setProperty('--mx', `${x * 100}%`); card.style.setProperty('--my', `${y * 100}%`);
    card.style.transform = `perspective(900px) rotateY(${(x - 0.5) * 10}deg) rotateX(${(0.5 - y) * 10}deg)`;
  };
  card.addEventListener('pointermove', (e) => { const b = card.getBoundingClientRect(); set((e.clientX - b.left) / b.width, (e.clientY - b.top) / b.height); });
  card.addEventListener('pointerleave', () => { card.style.transform = ''; });
  const o = (e) => { if (!card.isConnected) { removeEventListener('deviceorientation', o); return; } if (e.gamma != null) set(0.5 + Math.max(-1, Math.min(1, e.gamma / 40)) / 2, 0.5 + Math.max(-1, Math.min(1, (e.beta - 40) / 40)) / 2); };
  addEventListener('deviceorientation', o);
  let t = 0; const drift = () => { if (!card.isConnected) return; t += 0.01; if (!card.matches(':hover')) card.style.setProperty('--mx', `${50 + Math.sin(t) * 40}%`); requestAnimationFrame(drift); };
  drift();
}
