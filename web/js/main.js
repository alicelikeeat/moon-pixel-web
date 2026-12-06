// MoonPixel on the web: the page draws (Three.js), the worker runs the game (the Swift core as WebAssembly).
import * as THREE from './vendor/three.module.min.js';

const params = new URLSearchParams(location.search);
const seed = Number(params.get('seed') ?? 7) || 7;
const coarse = matchMedia('(pointer: coarse)').matches;
const VIEW = Number(params.get('view') ?? (coarse ? 2 : 3));   // chunks shown round the focus, each way
const $ = (id) => document.getElementById(id);

// ---- scene --------------------------------------------------------------------------------------------------
const canvas = $('view');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance', preserveDrawingBuffer: params.has('shot') });
renderer.setPixelRatio(Math.min(devicePixelRatio, coarse ? 2 : 1.5));
renderer.outputColorSpace = THREE.LinearSRGBColorSpace;   // the core's colours are final: pass them through as they are
const scene = new THREE.Scene();
const sky = new THREE.Color(0xa9d4f5);
scene.background = sky;
scene.fog = new THREE.Fog(sky, VIEW * 32 * 0.75, VIEW * 32 * 1.35);
const camera = new THREE.PerspectiveCamera(50, 1, 0.1, 2000);

// Standing parts and people are coloured from the core's palette picture through their texture coordinates,
// as on iOS. Front faces only: the anime look draws each solid twice, the second time as a dark shell turned
// inside out (the outline), which must be seen from behind only.
const solidMat = new THREE.MeshBasicMaterial({ side: THREE.FrontSide });
const peopleMat = new THREE.MeshBasicMaterial({ side: THREE.FrontSide });
let spriteMat = null;
// the palette's v is counted from the bottom (RealityKit's way): rows turned over to match (?palflip=0: as is)
const palFlip = params.get('palflip') !== '0';

function resize() {
  // the visual viewport is what is really on screen (iOS Safari changes it when turned and as its bars move)
  const vv = window.visualViewport;
  const w = Math.round(vv ? vv.width : innerWidth), h = Math.round(vv ? vv.height : innerHeight);
  renderer.setSize(w, h, false);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
}
addEventListener('resize', resize);
if (window.visualViewport) visualViewport.addEventListener('resize', resize);
// turning the phone: sizes settle a moment after the event on iOS, so look again shortly after
addEventListener('orientationchange', () => { resize(); setTimeout(resize, 250); setTimeout(resize, 700); });
resize();

// ---- camera: orbit round a point on the ground -------------------------------------------------------------
const cam = { x: 0, y: 0, z: 0, yaw: Math.PI * 0.25, pitch: 0.85, dist: 46, placed: false };
function placeCamera() {
  cam.pitch = Math.min(1.45, Math.max(0.12, cam.pitch));
  cam.dist = Math.min(220, Math.max(6, cam.dist));
  const c = Math.cos(cam.pitch);
  camera.position.set(cam.x + Math.sin(cam.yaw) * c * cam.dist, cam.y + Math.sin(cam.pitch) * cam.dist, cam.z + Math.cos(cam.yaw) * c * cam.dist);
  camera.lookAt(cam.x, cam.y, cam.z);
}
function pan(dx, dz) {   // screen-relative move, tiles
  const s = Math.sin(cam.yaw), c = Math.cos(cam.yaw);
  cam.x += dx * c + dz * s;
  cam.z += -dx * s + dz * c;
}

const pointers = new Map();
let pinch = null;
canvas.addEventListener('pointerdown', (e) => { canvas.setPointerCapture(e.pointerId); pointers.set(e.pointerId, { x: e.clientX, y: e.clientY, button: e.button, shift: e.shiftKey }); pinch = null; hideHint(); });
canvas.addEventListener('pointerup', (e) => { pointers.delete(e.pointerId); pinch = null; });
canvas.addEventListener('pointercancel', (e) => { pointers.delete(e.pointerId); pinch = null; });
canvas.addEventListener('contextmenu', (e) => e.preventDefault());
canvas.addEventListener('pointermove', (e) => {
  const p = pointers.get(e.pointerId);
  if (!p) return;
  const dx = e.clientX - p.x, dy = e.clientY - p.y;
  p.x = e.clientX; p.y = e.clientY;
  const k = cam.dist / Math.min(innerWidth, innerHeight) * 1.6;
  if (pointers.size === 1) {
    if (p.button === 2 || p.shift) pan(-dx * k, -dy * k);
    else { cam.yaw -= dx * 0.006; cam.pitch += dy * 0.005; }
  } else if (pointers.size === 2) {
    const [a, b] = [...pointers.values()];
    const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, gap = Math.hypot(a.x - b.x, a.y - b.y);
    if (pinch) {
      cam.dist *= pinch.gap / Math.max(1, gap);
      pan(-(mid.x - pinch.mid.x) * k, -(mid.y - pinch.mid.y) * k);
    }
    pinch = { mid, gap };
  }
});
canvas.addEventListener('wheel', (e) => { e.preventDefault(); cam.dist *= Math.exp(e.deltaY * 0.0012); hideHint(); }, { passive: false });

const keys = new Set();
addEventListener('keydown', (e) => {
  keys.add(e.key.toLowerCase());
  if (e.key.toLowerCase() === 'p') $('perf').hidden = !$('perf').hidden;
});
addEventListener('keyup', (e) => keys.delete(e.key.toLowerCase()));

// the on-screen stick (touch screens)
const stick = { x: 0, y: 0, id: null };
const stickEl = $('stick'), knob = $('knob');
function stickMove(e) {
  const r = stickEl.getBoundingClientRect();
  let x = (e.clientX - r.left - r.width / 2) / (r.width / 2), y = (e.clientY - r.top - r.height / 2) / (r.height / 2);
  const l = Math.hypot(x, y);
  if (l > 1) { x /= l; y /= l; }
  stick.x = x; stick.y = y;
  knob.style.transform = `translate(${x * 33}px, ${y * 33}px)`;
}
stickEl.addEventListener('pointerdown', (e) => { stickEl.setPointerCapture(e.pointerId); stick.id = e.pointerId; stickMove(e); hideHint(); });
stickEl.addEventListener('pointermove', (e) => { if (e.pointerId === stick.id) stickMove(e); });
const stickEnd = (e) => { if (e.pointerId !== stick.id) return; stick.id = null; stick.x = stick.y = 0; knob.style.transform = ''; };
stickEl.addEventListener('pointerup', stickEnd);
stickEl.addEventListener('pointercancel', stickEnd);

let hintTimer = setTimeout(hideHint, 9000);
function hideHint() { clearTimeout(hintTimer); $('hint').classList.add('gone'); }

// ---- the worker --------------------------------------------------------------------------------------------
const worker = new Worker(new URL('./worker.js', import.meta.url), { type: 'module' });
const base = new URL('../', import.meta.url).href;
worker.postMessage({ t: 'start', base, seed, villages: Number(params.get('villages') ?? 4), per: Number(params.get('per') ?? 24) });

const chunks = new Map();     // "cx,cy" -> THREE.Group | 'pending'
const people = new Map();     // id -> THREE.Mesh
let ready = false, lastFrame = null, chunkMs = [];
const perf = { fps: 0, frames: 0, at: performance.now(), simMs: 0 };

function geometry(m, opts) {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(m.pos, 3));
  if (opts.uv && m.uv) g.setAttribute('uv', new THREE.BufferAttribute(m.uv, 2));
  if (opts.col && m.col) g.setAttribute('color', new THREE.BufferAttribute(m.col, 4, true));
  g.setIndex(new THREE.BufferAttribute(m.idx, 1));
  g.computeBoundingSphere();
  return g;
}

function addChunk(msg) {
  const key = msg.cx + ',' + msg.cy;
  if (chunks.get(key) !== 'pending') return;   // dropped while it was being made
  const group = new THREE.Group();
  if (msg.ground) {
    const tex = new THREE.DataTexture(msg.tex.data, msg.tex.w, msg.tex.h, THREE.RGBAFormat);
    tex.magFilter = THREE.NearestFilter; tex.minFilter = THREE.NearestFilter; tex.generateMipmaps = false;
    tex.needsUpdate = true;
    group.add(new THREE.Mesh(geometry(msg.ground, { uv: true }), new THREE.MeshBasicMaterial({ map: tex, side: THREE.DoubleSide })));
  }
  if (msg.solid) group.add(new THREE.Mesh(geometry(msg.solid, { uv: true }), solidMat));
  if (msg.sprites && spriteMat) group.add(new THREE.Mesh(geometry(msg.sprites, { uv: true }), spriteMat));
  // the core's chunk meshes are in world tiles; if a build hands them out chunk-local, move them into place
  const any = msg.ground || msg.solid;
  if (any) {
    let minX = Infinity, minZ = Infinity;
    for (let i = 0; i < any.pos.length; i += 3) { minX = Math.min(minX, any.pos[i]); minZ = Math.min(minZ, any.pos[i + 2]); }
    const ox = msg.cx * 32, oz = msg.cy * 32;
    if (Math.abs(minX - ox) > 8 || Math.abs(minZ - oz) > 8) group.position.set(ox, 0, oz);
  }
  chunks.set(key, group);
  scene.add(group);
  chunkMs.push(msg.ms);
  if (chunkMs.length > 20) chunkMs.shift();
}

function stream() {
  const cx = Math.floor(cam.x / 32), cy = Math.floor(cam.z / 32);
  for (const [key, g] of chunks) {
    const [x, y] = key.split(',').map(Number);
    if (Math.abs(x - cx) > VIEW + 1 || Math.abs(y - cy) > VIEW + 1) {
      if (g === 'pending') worker.postMessage({ t: 'drop', cx: x, cy: y });
      else {
        scene.remove(g);
        g.traverse((o) => { if (o.geometry) o.geometry.dispose(); if (o.material && o.material.map && o.material !== spriteMat) { o.material.map.dispose(); o.material.dispose(); } });
      }
      chunks.delete(key);
    }
  }
  for (let dy = -VIEW; dy <= VIEW; dy++) for (let dx = -VIEW; dx <= VIEW; dx++) {
    const key = (cx + dx) + ',' + (cy + dy);
    if (!chunks.has(key)) { chunks.set(key, 'pending'); worker.postMessage({ t: 'chunk', cx: cx + dx, cy: cy + dy }); }
  }
}

// following a villager: the camera's focus moves with them (F, or the button; a drag or a move lets go)
let follow = null;
function followNext() {
  const ids = [...people.keys()].sort((a, b) => a - b);
  if (!ids.length) return;
  follow = ids[(ids.indexOf(follow) + 1) % ids.length];
  const m = people.get(follow);
  cam.x = m.position.x; cam.z = m.position.z;
  if (cam.dist > 16) cam.dist = 12;
  hideHint();
}
window.__moonpixelFollow = followNext;
$('follow').addEventListener('click', followNext);
addEventListener('keydown', (e) => { if (e.key.toLowerCase() === 'f') followNext(); });

function updatePeople(list) {
  const seen = new Set();
  for (const p of list) {
    seen.add(p.id);
    let mesh = people.get(p.id);
    if (p.mesh) {
      if (p.mesh.fresh || !mesh) {
        if (!p.mesh.idx) continue;            // a re-pose for a model this page no longer has: wait for a fresh one
        const g = geometry(p.mesh, { uv: true });
        if (mesh) { mesh.geometry.dispose(); mesh.geometry = g; }
        else { mesh = new THREE.Mesh(g, peopleMat); people.set(p.id, mesh); scene.add(mesh); }
      } else if (mesh) {
        const attr = mesh.geometry.getAttribute('position');
        if (attr.array.length === p.mesh.pos.length) { attr.array.set(p.mesh.pos); attr.needsUpdate = true; }
      }
    }
    if (!mesh) continue;
    mesh.position.set(p.x, p.y, p.z);
    mesh.rotation.set(0, p.heading, p.sleeping ? Math.PI / 2 : 0, 'YXZ');
  }
  for (const [id, m] of people) if (!seen.has(id)) { scene.remove(m); m.geometry.dispose(); people.delete(id); if (follow === id) follow = null; }
}

worker.onmessage = (e) => {
  const m = e.data;
  if (m.t === 'progress') {
    $('status').textContent =
      m.stage === 'download' ? `正在下载游戏核心 ${(m.done / 1048576).toFixed(0)} / ${(m.total / 1048576).toFixed(0)} MB` :
      m.stage === 'cached' ? '从缓存读取游戏核心…' :
      m.stage === 'compile' ? `正在编译核心（${m.mb.toFixed(0)} MB）…` : '正在生成世界…';
    if (m.stage === 'download') $('substatus').textContent = '只有第一次需要下载，之后从浏览器缓存读取';
  } else if (m.t === 'ready') {
    const atlas = new THREE.DataTexture(m.atlas.data, m.atlas.w, m.atlas.h, THREE.RGBAFormat);
    atlas.magFilter = THREE.NearestFilter; atlas.minFilter = THREE.NearestFilter; atlas.generateMipmaps = false; atlas.needsUpdate = true;
    spriteMat = new THREE.MeshBasicMaterial({ map: atlas, alphaTest: 0.5, side: THREE.DoubleSide });
    const pal = m.palette, row = pal.w * 4, px = new Uint8Array(pal.data.length);
    for (let y = 0; y < pal.h; y++) px.set(pal.data.subarray((palFlip ? pal.h - 1 - y : y) * row, (palFlip ? pal.h - y : y + 1) * row), y * row);
    const palTex = new THREE.DataTexture(px, pal.w, pal.h, THREE.RGBAFormat);
    palTex.magFilter = THREE.NearestFilter; palTex.minFilter = THREE.NearestFilter; palTex.generateMipmaps = false; palTex.needsUpdate = true;
    solidMat.map = palTex; peopleMat.map = palTex; solidMat.needsUpdate = peopleMat.needsUpdate = true;
    console.log(`MoonPixel core ${m.version}: loaded in ${m.loadMs.toFixed(0)} ms, world made in ${m.worldMs.toFixed(0)} ms`);
    perf.version = m.version; perf.loadMs = m.loadMs; perf.worldMs = m.worldMs;
    ready = true;
  } else if (m.t === 'frame') {
    lastFrame = m;
    if (!cam.placed && m.people.length) {     // start where most villagers are together
      let best = m.people[0], most = -1;
      for (const p of m.people) {
        let n = 0;
        for (const q of m.people) if (Math.abs(q.x - p.x) < 12 && Math.abs(q.z - p.z) < 12) n++;
        if (n > most) { most = n; best = p; }
      }
      cam.x = best.x; cam.z = best.z; cam.dist = 26; cam.placed = true;
      worker.postMessage({ t: 'focus', x: cam.x, z: cam.z, half: (VIEW + 0.5) * 32 });
    }
    if (m.simMs !== undefined) perf.simMs = m.simMs;
    updatePeople(m.people);
    $('pop').textContent = `人口 ${m.population}`;
    $('clock').textContent = clock(m.time);
    if (!$('loading').classList.contains('done') && chunks.size && [...chunks.values()].some((g) => g !== 'pending')) {
      $('loading').classList.add('done');
      window.__moonpixelReady = true;
    }
  } else if (m.t === 'chunk') {
    addChunk(m);
  } else if (m.t === 'error') {
    $('loading').classList.add('error');
    $('status').textContent = '启动失败';
    $('substatus').textContent = m.message.split('\n')[0];
    console.error(m.message);
    window.__moonpixelError = m.message;
  }
};
worker.onerror = (e) => { $('status').textContent = '启动失败'; $('substatus').textContent = e.message; window.__moonpixelError = e.message; };

function clock(t) {
  const s = Math.floor(t), h = Math.floor(s / 3600), mm = Math.floor(s / 60) % 60, ss = s % 60;
  return (h ? h + ':' + String(mm).padStart(2, '0') : mm) + ':' + String(ss).padStart(2, '0');
}

for (const b of document.querySelectorAll('[data-speed]')) {
  b.addEventListener('click', () => {
    for (const o of document.querySelectorAll('[data-speed]')) o.classList.toggle('on', o === b);
    worker.postMessage({ t: 'speed', speed: Number(b.dataset.speed) });
  });
}

// ---- the loop ------------------------------------------------------------------------------------------------
let prev = performance.now(), focusSent = 0;
function frame(now) {
  const dt = Math.min(0.1, (now - prev) / 1000);
  prev = now;
  let mx = 0, mz = 0;
  if (keys.has('w') || keys.has('arrowup')) mz -= 1;
  if (keys.has('s') || keys.has('arrowdown')) mz += 1;
  if (keys.has('a') || keys.has('arrowleft')) mx -= 1;
  if (keys.has('d') || keys.has('arrowright')) mx += 1;
  if (keys.has('q')) cam.yaw += dt * 1.5;
  if (keys.has('e')) cam.yaw -= dt * 1.5;
  mx += stick.x; mz += stick.y;
  if (mx || mz || pointers.size) follow = null;
  const f = follow !== null && people.get(follow);
  if (f) { cam.x += (f.position.x - cam.x) * Math.min(1, dt * 5); cam.z += (f.position.z - cam.z) * Math.min(1, dt * 5); }
  if (mx || mz) pan(mx * dt * cam.dist * 0.9, mz * dt * cam.dist * 0.9);
  if (lastFrame) cam.y += (lastFrame.focusY - cam.y) * Math.min(1, dt * 4);
  placeCamera();
  if (ready && cam.placed) {
    stream();
    if (now - focusSent > 150) { worker.postMessage({ t: 'focus', x: cam.x, z: cam.z, half: (VIEW + 0.5) * 32 }); focusSent = now; }
  }
  renderer.render(scene, camera);
  perf.frames++;
  if (now - perf.at > 1000) {
    perf.fps = perf.frames * 1000 / (now - perf.at); perf.frames = 0; perf.at = now;
    const avg = chunkMs.length ? chunkMs.reduce((a, b) => a + b, 0) / chunkMs.length : 0;
    $('perf').textContent = `core ${perf.version ?? '…'}\nfps ${perf.fps.toFixed(0)}  sim ${perf.simMs.toFixed(1)} ms/turn\nchunk ${avg.toFixed(0)} ms  shown ${[...chunks.values()].filter((g) => g !== 'pending').length}\npeople ${people.size}  draws ${renderer.info.render.calls}`;
    window.__moonpixelPerf = { fps: perf.fps, simMs: perf.simMs, chunkMs: avg, people: people.size, chunks: chunks.size, loadMs: perf.loadMs, worldMs: perf.worldMs };
  }
  requestAnimationFrame(frame);
}
if (params.has('perf')) $('perf').hidden = false;
requestAnimationFrame(frame);
