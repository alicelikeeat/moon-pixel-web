// MoonPixel on the web: the page draws (Three.js), the worker runs the game (the Swift core as WebAssembly).
import * as THREE from './vendor/three.module.min.js';
import { initGacha, openGacha } from './gacha.js';
import { Crowd } from './vrm.js';
import { initPanels, openCity } from './panels.js';
import { initBattle, battleFrame, battleFocus } from './battle.js';
import { readSave, writeSave, saveInfo, clearSave } from './saves.js';

const params = new URLSearchParams(location.search);
const seed = Number(params.get('seed') ?? 7) || 7;
const coarse = matchMedia('(pointer: coarse)').matches;
const VIEW = Number(params.get('view') ?? (coarse ? 2 : 3));   // chunks shown round the focus, each way
const $ = (id) => document.getElementById(id);

// ---- scene --------------------------------------------------------------------------------------------------
const canvas = $('view');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance', preserveDrawingBuffer: params.has('shot') });
renderer.setPixelRatio(Math.min(devicePixelRatio, coarse ? 2 : 1.5));
renderer.outputColorSpace = THREE.SRGBColorSpace;   // the core's pictures are sRGB (marked so below), as are the VRM characters'
const scene = new THREE.Scene();
const sky = new THREE.Color(0xa9d4f5);
scene.background = sky;
scene.fog = new THREE.Fog(sky, VIEW * 32 * 0.75, VIEW * 32 * 1.35);
const camera = new THREE.PerspectiveCamera(50, 1, 0.1, 2000);

// light: a sky-and-ground fill and a sun from the south-east that casts shadows round the focus. Three.js
// divides diffuse light by pi, so intensities are given times pi: a top face in full sun comes out about as
// bright as its colour, the side away from the sun and anything in shadow about 30% darker.
const shadows = params.get('shadows') !== '0';
renderer.shadowMap.enabled = shadows;
renderer.shadowMap.type = THREE.PCFShadowMap;
scene.add(new THREE.HemisphereLight(0xffffff, 0xd8c8a8, 0.68 * Math.PI));
const sun = new THREE.DirectionalLight(0xfff4e0, 0.42 * Math.PI);
sun.castShadow = shadows;
const SHADOW_SPAN = coarse ? 34 : 48;      // tiles each way from the focus
sun.shadow.mapSize.set(coarse ? 1024 : 2048, coarse ? 1024 : 2048);
Object.assign(sun.shadow.camera, { left: -SHADOW_SPAN, right: SHADOW_SPAN, top: SHADOW_SPAN, bottom: -SHADOW_SPAN, near: 1, far: 260 });
sun.shadow.bias = -0.0006;
sun.shadow.normalBias = 0.04;
scene.add(sun, sun.target);
const SUN_DIR = new THREE.Vector3(0.55, 1.1, 0.45).normalize();

// Standing parts and people are coloured from the core's palette picture through their texture coordinates,
// as on iOS. Front faces only: the anime look draws each solid twice, the second time as a dark shell turned
// inside out (the outline), which must be seen from behind only.
const solidMat = new THREE.MeshLambertMaterial({ side: THREE.FrontSide });
const peopleMat = new THREE.MeshLambertMaterial({ side: THREE.FrontSide });
// one clean ink line round each figure: the figure again, a touch bigger along its smoothed normals, seen
// from inside. The width follows the distance so the line stays about two pixels wide on screen.
const outlineMat = new THREE.ShaderMaterial({
  side: THREE.BackSide,
  uniforms: { ink: { value: new THREE.Color(0x1c1828) } },
  vertexShader: `
    void main() {
      vec4 mv = modelViewMatrix * vec4(position, 1.0);
      vec3 n = normalize(normalMatrix * normal);
      mv.xyz += n * clamp(-mv.z * 0.0018, 0.006, 0.09);
      gl_Position = projectionMatrix * mv;
    }`,
  fragmentShader: `uniform vec3 ink; void main() { gl_FragColor = vec4(ink, 1.0);
    #include <colorspace_fragment>
  }`,
});
const outlines = params.get('outline') !== '0';
function figureMesh(g) {
  const m = new THREE.Mesh(g, peopleMat);
  m.castShadow = true;
  if (outlines) m.add(new THREE.Mesh(g, outlineMat));
  return m;
}
function setFigure(m, g) { m.geometry = g; if (m.children[0]) m.children[0].geometry = g; }
let spriteMat = null;

// people: 'block' (iOS's plain 3D figures) or 'anime' (the rigged anime figures); remembered on this device
// people: 'vrm' (anime 3D characters near the camera, block figures beyond), 'block' (iOS's plain 3D figures),
// 'anime' (the core's rigged chibi figures); remembered on this device
const saved = (k) => { try { return localStorage.getItem('moonpixel.' + k); } catch { return null; } };
const save = (k, v) => { try { localStorage.setItem('moonpixel.' + k, v); } catch { /* private mode */ } };
let style = params.get('style') || saved('style') || 'vrm';
if (!['vrm', 'block', 'anime'].includes(style)) style = 'vrm';
const workerStyle = () => (style === 'anime' ? 'anime' : 'block');
const STYLE_NAMES = { vrm: '日漫', block: '方块', anime: 'Q版' };
// how big people are drawn (1 = the core's size; houses and ground stay as they are)
let peopleScale = Number(params.get('size') || saved('size') || 1.5);
// the director camera (on by default; below): declared here, the buttons read it as the page starts
let director = (saved('director') ?? '1') === '1' && !params.has('shot');
const blockModels = new Map();   // model key -> shared BufferGeometry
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
canvas.addEventListener('pointerdown', (e) => { handsOn(); canvas.setPointerCapture(e.pointerId); pointers.set(e.pointerId, { x: e.clientX, y: e.clientY, button: e.button, shift: e.shiftKey }); pinch = null; hideHint(); });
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
canvas.addEventListener('wheel', (e) => { e.preventDefault(); handsOn(); cam.dist *= Math.exp(e.deltaY * 0.0012); hideHint(); }, { passive: false });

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
const crowd = new Crowd(scene, base, { renderer, max: Number(params.get('vrmmax') || (coarse ? 10 : 24)), range: coarse ? 20 : 30 });
crowd.enabled = style === 'vrm';
crowd.scale = peopleScale;
// the autosaved world, if there is one (?new starts a fresh world and leaves the save alone until it is replaced)
(async () => {
  const sv = params.has('new') || params.has('shot') ? null : await readSave();
  if (sv && sv.cam) { Object.assign(cam, sv.cam); cam.placed = true; }
  if (sv) $('status').textContent = '正在读取存档…';
  worker.postMessage({ t: 'start', base, save: sv ? sv.data : null, warm: Number(params.get('warm') || 0), style: workerStyle(), seed, villages: Number(params.get('villages') ?? 4), per: Number(params.get('per') ?? 24) }, sv ? [sv.data] : []);
})();

const chunks = new Map();     // "cx,cy" -> THREE.Group | 'pending'
const people = new Map();     // id -> THREE.Mesh
let ready = false, lastFrame = null, chunkMs = [];
const perf = { fps: 0, frames: 0, at: performance.now(), simMs: 0 };

function geometry(m, opts) {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(m.pos, 3));
  if (opts.uv && m.uv) g.setAttribute('uv', new THREE.BufferAttribute(m.uv, 2));
  if (m.nor) g.setAttribute('normal', new THREE.BufferAttribute(m.nor, 3));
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
    tex.magFilter = THREE.NearestFilter; tex.minFilter = THREE.NearestFilter; tex.generateMipmaps = false; tex.colorSpace = THREE.SRGBColorSpace;
    tex.needsUpdate = true;
    const ground = new THREE.Mesh(geometry(msg.ground, { uv: true }), new THREE.MeshLambertMaterial({ map: tex, side: THREE.DoubleSide }));
    ground.receiveShadow = true;
    group.add(ground);
  }
  if (msg.solid) {
    const solid = new THREE.Mesh(geometry(msg.solid, { uv: true }), solidMat);
    solid.castShadow = solid.receiveShadow = true;
    group.add(solid);
  }
  if (msg.sprites && spriteMat) group.add(billboards(msg.sprites));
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

// Plants, rocks and ore come from the core as two crossed upright pictures each (8 vertices). Drawn here as
// one picture that always turns to face the camera (about the vertical), which reads well from above too.
const billboardMat = () => new THREE.ShaderMaterial({
  uniforms: THREE.UniformsUtils.merge([THREE.UniformsLib.fog, { map: { value: null } }]),
  fog: true, side: THREE.DoubleSide,
  vertexShader: `
    attribute vec2 corner; attribute vec2 size;
    varying vec2 vUv;
    #include <fog_pars_vertex>
    void main() {
      vUv = uv;
      vec3 right = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
      right = normalize(vec3(right.x, 0.0, right.z) + vec3(1e-5, 0.0, 0.0));
      vec4 world = modelMatrix * vec4(position, 1.0);
      world.xyz += right * corner.x * size.x + vec3(0.0, corner.y * size.y, 0.0);
      vec4 mvPosition = viewMatrix * world;
      gl_Position = projectionMatrix * mvPosition;
      #include <fog_vertex>
    }`,
  fragmentShader: `
    uniform sampler2D map;
    varying vec2 vUv;
    #include <fog_pars_fragment>
    void main() {
      vec4 c = texture2D(map, vUv);
      if (c.a < 0.5) discard;
      gl_FragColor = vec4(c.rgb, 1.0);
      #include <colorspace_fragment>
      #include <fog_fragment>
    }`,
});
function billboards(m) {
  if (m.vc % 8 !== 0) return new THREE.Mesh(geometry(m, { uv: true }), spriteMat);   // not the usual shape: as given
  const n = m.vc / 8;
  const pos = new Float32Array(n * 12), uv = new Float32Array(n * 8), corner = new Float32Array(n * 8), size = new Float32Array(n * 8);
  const idx = new Uint32Array(n * 6);
  for (let o = 0; o < n; o++) {
    const b = o * 8;
    let cx = 0, cz = 0, y0 = Infinity, y1 = -Infinity, u0 = Infinity, u1 = -Infinity, v0 = Infinity, v1 = -Infinity, w = 0;
    for (let k = 0; k < 8; k++) { cx += m.pos[(b + k) * 3]; cz += m.pos[(b + k) * 3 + 2]; const y = m.pos[(b + k) * 3 + 1]; y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
    cx /= 8; cz /= 8;
    for (let k = 0; k < 4; k++) {
      const u = m.uv[(b + k) * 2], v = m.uv[(b + k) * 2 + 1];
      u0 = Math.min(u0, u); u1 = Math.max(u1, u); v0 = Math.min(v0, v); v1 = Math.max(v1, v);
      w = Math.max(w, Math.hypot(m.pos[(b + k) * 3] - cx, m.pos[(b + k) * 3 + 2] - cz));
    }
    // which v is the top of the picture: the v of the first quad's highest vertex
    let vTop = v0, best = -Infinity;
    for (let k = 0; k < 4; k++) if (m.pos[(b + k) * 3 + 1] > best) { best = m.pos[(b + k) * 3 + 1]; vTop = m.uv[(b + k) * 2 + 1]; }
    const vBottom = vTop === v0 ? v1 : v0;
    const corners = [[-1, 0, u0, vBottom], [1, 0, u1, vBottom], [1, 1, u1, vTop], [-1, 1, u0, vTop]];
    for (let k = 0; k < 4; k++) {
      const q = o * 4 + k;
      pos.set([cx, y0, cz], q * 3);
      corner.set(corners[k].slice(0, 2), q * 2);
      uv.set(corners[k].slice(2), q * 2);
      size.set([w, y1 - y0], q * 2);
    }
    idx.set([o * 4, o * 4 + 1, o * 4 + 2, o * 4, o * 4 + 2, o * 4 + 3], o * 6);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  g.setAttribute('corner', new THREE.BufferAttribute(corner, 2));
  g.setAttribute('size', new THREE.BufferAttribute(size, 2));
  g.setIndex(new THREE.BufferAttribute(idx, 1));
  g.computeBoundingSphere();
  g.boundingSphere.radius += 3;      // the pictures stand up and turn: room for them
  const mesh = new THREE.Mesh(g, spriteBillboardMat);
  return mesh;
}
let spriteBillboardMat = null;

function stream() {
  const cx = Math.floor(cam.x / 32), cy = Math.floor(cam.z / 32);
  for (const [key, g] of chunks) {
    const [x, y] = key.split(',').map(Number);
    if (Math.abs(x - cx) > VIEW + 1 || Math.abs(y - cy) > VIEW + 1) {
      if (g === 'pending') worker.postMessage({ t: 'drop', cx: x, cy: y });
      else {
        scene.remove(g);
        g.traverse((o) => { if (o.geometry) o.geometry.dispose(); if (o.material && o.material.map && o.material !== spriteMat && o.material !== solidMat) { o.material.map.dispose(); o.material.dispose(); } });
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
window.__moonpixelSample = () => [...people].map(([id, m]) => [id, m.position.x, m.position.z]);
window.__moonpixelStyle = setStyleSoon;
function setStyleSoon(s) { setStyle(s); }
$('follow').addEventListener('click', () => { handsOn(); followNext(); $('settings').hidden = true; });
$('director').addEventListener('click', () => setDirector(!director));
$('director').classList.toggle('on', director);
addEventListener('keydown', (e) => { if (e.key.toLowerCase() === 'f') followNext(); });

const ringGeo = new THREE.RingGeometry(0.38, 0.52, 32);
const RING_COLORS = [0x5ab0ff, 0xb06cff, 0xffb02e, 0xff4a5e, 0xfff3c4];
function dropPerson(id) {
  const m = people.get(id);
  if (!m) return;
  scene.remove(m);
  if (!m.userData.shared) m.geometry.dispose();
  if (m.userData.ring) m.userData.ring.material.dispose();
  people.delete(id);
  if (follow === id) follow = null;
}
function updatePeople(frame) {
  if (frame.style !== workerStyle()) return;       // a frame made before the switch
  if (frame.reset) { for (const id of [...people.keys()]) dropPerson(id); for (const g of blockModels.values()) g.dispose(); blockModels.clear(); }
  for (const { key, mesh } of frame.models) blockModels.set(key, geometry(mesh, { uv: true }));
  const list = frame.people;
  const seen = new Set();
  for (const p of list) {
    seen.add(p.id);
    let mesh = people.get(p.id);
    if (p.model) {
      const g = blockModels.get(p.model);
      if (g) {
        if (!mesh) { mesh = figureMesh(g); mesh.userData.shared = true; people.set(p.id, mesh); scene.add(mesh); }
        else if (mesh.geometry !== g) setFigure(mesh, g);
      }
    } else if (p.mesh) {
      if (p.mesh.fresh || !mesh) {
        if (!p.mesh.idx) continue;            // a re-pose for a model this page no longer has: wait for a fresh one
        const g = geometry(p.mesh, { uv: true });
        if (mesh) { mesh.geometry.dispose(); setFigure(mesh, g); }
        else { mesh = figureMesh(g); people.set(p.id, mesh); scene.add(mesh); }
      } else if (mesh) {
        const attr = mesh.geometry.getAttribute('position');
        if (attr.array.length === p.mesh.pos.length) {
          attr.array.set(p.mesh.pos); attr.needsUpdate = true;
          const nor = mesh.geometry.getAttribute('normal');
          if (nor && p.mesh.nor && nor.array.length === p.mesh.nor.length) { nor.array.set(p.mesh.nor); nor.needsUpdate = true; }
        }
      }
    }
    if (!mesh) continue;
    // a summoned legend stands in a ring of their rarity's colour
    if (p.legend !== undefined && !mesh.userData.ring) {
      const ring = new THREE.Mesh(ringGeo, new THREE.MeshBasicMaterial({ color: RING_COLORS[p.legend], transparent: true, opacity: 0.85, depthWrite: false, side: THREE.DoubleSide }));
      ring.rotation.x = -Math.PI / 2; ring.position.y = 0.04;
      mesh.userData.ring = ring; mesh.add(ring);
    }
    mesh.position.set(p.x, p.y, p.z);
    mesh.scale.setScalar(peopleScale);
    mesh.rotation.set(0, p.heading, p.sleeping ? Math.PI / 2 : 0, 'YXZ');
  }
  for (const id of [...people.keys()]) if (!seen.has(id)) dropPerson(id);
}

let rpcId = 0;
const rpcWait = new Map();
function request(op, extra = {}) {
  return new Promise((resolve) => { const id = ++rpcId; rpcWait.set(id, resolve); worker.postMessage({ t: 'gacha', id, op, ...extra }); });
}
let palTex = null, speedBefore = 1, curSpeed = 1;

worker.onmessage = (e) => {
  const m = e.data;
  if (m.t === 'saveBroken') { console.warn('the save could not be read: a new world'); toastSave('存档读不出来，已开新世界（旧存档在下次存档前仍保留）'); return; }
  if (m.t === 'gacha') { const r = rpcWait.get(m.id); rpcWait.delete(m.id); if (r) r(m.data); return; }
  if (m.t === 'progress') {
    $('status').textContent =
      m.stage === 'download' ? `正在下载游戏核心 ${(m.done / 1048576).toFixed(0)} / ${(m.total / 1048576).toFixed(0)} MB` :
      m.stage === 'cached' ? '从缓存读取游戏核心…' :
      m.stage === 'compile' ? `正在编译核心（${m.mb.toFixed(0)} MB）…` :
      m.stage === 'warm' ? `世界正在发展 ${Math.round(m.done / m.total * 100)}%` : '正在生成世界…';
    if (m.stage === 'download') $('substatus').textContent = '只有第一次需要下载，之后从浏览器缓存读取';
  } else if (m.t === 'ready') {
    const atlas = new THREE.DataTexture(m.atlas.data, m.atlas.w, m.atlas.h, THREE.RGBAFormat);
    atlas.colorSpace = THREE.SRGBColorSpace;
    atlas.magFilter = THREE.NearestFilter; atlas.minFilter = THREE.NearestFilter; atlas.generateMipmaps = false; atlas.needsUpdate = true;
    spriteMat = new THREE.MeshBasicMaterial({ map: atlas, alphaTest: 0.5, side: THREE.DoubleSide });
    spriteBillboardMat = billboardMat();
    spriteBillboardMat.uniforms.map.value = atlas;
    const pal = m.palette, row = pal.w * 4, px = new Uint8Array(pal.data.length);
    for (let y = 0; y < pal.h; y++) px.set(pal.data.subarray((palFlip ? pal.h - 1 - y : y) * row, (palFlip ? pal.h - y : y + 1) * row), y * row);
    palTex = new THREE.DataTexture(px, pal.w, pal.h, THREE.RGBAFormat);
    palTex.colorSpace = THREE.SRGBColorSpace;
    palTex.magFilter = THREE.NearestFilter; palTex.minFilter = THREE.NearestFilter; palTex.generateMipmaps = false; palTex.needsUpdate = true;
    solidMat.map = palTex; peopleMat.map = palTex; solidMat.needsUpdate = peopleMat.needsUpdate = true;
    console.log(`MoonPixel core ${m.version}: loaded in ${m.loadMs.toFixed(0)} ms, world made in ${m.worldMs.toFixed(0)} ms`);
    perf.version = m.version; perf.loadMs = m.loadMs; perf.worldMs = m.worldMs;
    ready = true;
    initGacha({
      request, style: () => style, palette: () => palTex, outline: () => outlineMat,
      vrmFigure: (l) => crowd.figure(l.female, l.key), renderer: () => renderer,
      pause: (on) => { if (on) { speedBefore = curSpeed; worker.postMessage({ t: 'speed', speed: 0 }); } else worker.postMessage({ t: 'speed', speed: speedBefore }); },
      flyTo: (at) => { follow = null; cam.x = at.x; cam.z = at.z; cam.dist = 9; },
    }).then(() => { $('summon').disabled = false; });
    initPanels({ request, flyTo: (at) => { follow = null; cam.x = at.x; cam.z = at.z; if (cam.dist > 60) cam.dist = 40; }, focus: () => ({ x: cam.x, z: cam.z }) });
    initBattle({ request, THREE, scene, caption, focus: () => ({ x: cam.x, z: cam.z }),
      // watch a place: the camera goes there and, with the director on, stays with the fighting
      watch: (at, dist = 30) => { follow = null; dirHandsOff = 0; dirTarget = null; cam.x = at.x; cam.z = at.z; cam.dist = dist; cam.pitch = 0.8; } });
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
    updatePeople(m);
    $('pop').textContent = `人口 ${m.population}`;
    if (!status) $('clock').textContent = clock(m.time);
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

// ---- what stands in the world: roofs, monuments, animals, legion standards, war machines ----------------
const props = new Map();          // id -> Mesh
const propModels = new Map();     // model key -> BufferGeometry | Promise
let propsBusy = false, propsAt = 0;
function propModel(key) {
  if (!propModels.has(key)) {
    propModels.set(key, request('propMesh', { key }).then((m) => {
      const g = m ? geometry(m, { uv: true }) : null;
      propModels.set(key, g);
      return g;
    }));
  }
  return propModels.get(key);
}
async function updateProps(now) {
  if (propsBusy || now - propsAt < 400 || !palTex) return;
  propsBusy = true; propsAt = now;
  try {
    const list = (await request('props', { x: cam.x, z: cam.z, half: (VIEW + 0.5) * 32 })) || [];
    const seen = new Set();
    for (const p of list) {
      seen.add(p.id);
      let g = propModel(p.key);
      if (g instanceof Promise) g = await g;
      if (!g) continue;
      let m = props.get(p.id);
      if (!m) { m = new THREE.Mesh(g, solidMat); m.castShadow = m.receiveShadow = true; props.set(p.id, m); scene.add(m); }
      else if (m.geometry !== g) m.geometry = g;
      m.position.set(p.x, p.y, p.z);
      m.rotation.y = p.yaw;
    }
    for (const [id, m] of props) if (!seen.has(id)) { scene.remove(m); props.delete(id); }
  } finally { propsBusy = false; }
}

// ---- time of day, weather, and town names ----------------------------------------------------------------
let status = null, statusAt = 0, townsAt = 0, townList = [];
const SKY_DAY = new THREE.Color(0xa9d4f5), SKY_NIGHT = new THREE.Color(0x141a38), SKY_DUSK = new THREE.Color(0xf0a878);
const hemi = scene.children.find((o) => o.isHemisphereLight);
const fallGeo = new THREE.BufferGeometry();
const FALL_N = coarse ? 900 : 1800;
fallGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(FALL_N * 3), 3));
const fallMat = new THREE.PointsMaterial({ size: 0.18, color: 0xb8d0ff, transparent: true, opacity: 0.8, depthWrite: false });
const fall = new THREE.Points(fallGeo, fallMat);
fall.frustumCulled = false; fall.visible = false;
scene.add(fall);
let flashUntil = 0;
async function updateStatus(now) {
  if (now - statusAt < 1000) return;
  statusAt = now;
  status = await request('status');
  if (!status) return;
  const h = Math.floor(status.hour), m = Math.floor((status.hour % 1) * 60);
  $('clock').textContent = `第${status.day + 1}天 ${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')} · ${status.weather}`;
  if (now - townsAt > 3000) { townsAt = now; townList = (await request('towns')) || []; }
}
function applySky(now, dt) {
  if (!status) return;
  const h = status.hour;
  const day = Math.max(0, Math.min(1, Math.sin((h - 5.5) / 15 * Math.PI) * 1.6));      // 0 at night, 1 by mid-morning
  const dusk = Math.max(0, 1 - Math.abs(h - 19) / 1.6) + Math.max(0, 1 - Math.abs(h - 6) / 1.4);
  const dim = 1 - (status.dim || 0);
  sky.copy(SKY_NIGHT).lerp(SKY_DAY, day).lerp(SKY_DUSK, Math.min(0.45, dusk * 0.45)).multiplyScalar(0.55 + 0.45 * dim);
  if (now < flashUntil) sky.lerp(new THREE.Color(0xffffff), 0.6);
  scene.fog.color.copy(sky);
  if (hemi) hemi.intensity = (0.22 + 0.48 * day) * dim * Math.PI;
  const a = (h - 6) / 12 * Math.PI;                                                    // the sun crosses the sky east to west
  SUN_DIR.set(Math.cos(a) * 0.9, Math.max(0.12, Math.sin(a)) * 1.1, 0.45).normalize();
  sun.intensity = (day > 0.02 ? 0.45 * day : 0.06) * dim * Math.PI;
  sun.color.set(day > 0.02 ? 0xfff4e0 : 0x8aa0ff);
  // rain, snow; fog draws the view in
  const kind = status.fall;
  fall.visible = kind === 1 || kind === 2;
  if (fall.visible) {
    fallMat.size = kind === 2 ? 0.34 : 0.16; fallMat.color.set(kind === 2 ? 0xffffff : 0xb8d0ff);
    const p = fallGeo.attributes.position.array, speed = kind === 2 ? 3 : 22;
    for (let i = 0; i < FALL_N; i++) {
      if (p[i * 3 + 1] === 0 && p[i * 3] === 0) { p[i * 3] = (Math.random() - 0.5) * 70; p[i * 3 + 1] = Math.random() * 30; p[i * 3 + 2] = (Math.random() - 0.5) * 70; }
      p[i * 3 + 1] -= speed * dt;
      if (kind === 2) p[i * 3] += Math.sin(now / 700 + i) * dt * 0.6;
      if (p[i * 3 + 1] < 0) p[i * 3 + 1] += 30;
    }
    fallGeo.attributes.position.needsUpdate = true;
    fall.position.set(cam.x, cam.y, cam.z);
  }
  const near = kind === 3 ? 8 : VIEW * 32 * 0.75, far = kind === 3 ? 60 : VIEW * 32 * 1.35;
  scene.fog.near += (near - scene.fog.near) * Math.min(1, dt * 2); scene.fog.far += (far - scene.fog.far) * Math.min(1, dt * 2);
  if (status.thunder && Math.random() < dt * 0.15) flashUntil = now + 120;
}
const labels = new Map();
function placeLabels() {
  const box = $('labels');
  const seen = new Set();
  for (const t of townList) {
    if (Math.hypot(t.x - cam.x, t.z - cam.z) > VIEW * 32 * 1.2) continue;
    const v = new THREE.Vector3(t.x, t.y + 5, t.z).project(camera);
    if (v.z > 1 || Math.abs(v.x) > 1.1 || Math.abs(v.y) > 1.1) continue;
    seen.add(t.id);
    let el = labels.get(t.id);
    if (!el) { el = document.createElement('button'); el.className = 'tlabel'; el.onclick = () => openCity(t.id); box.appendChild(el); labels.set(t.id, el); }
    el.innerHTML = `<i style="background:${t.color}"></i>${t.name}${t.capital ? ' ★' : ''} <span>${t.pop}</span>`;
    el.style.transform = `translate(${(v.x + 1) / 2 * innerWidth}px, ${(1 - v.y) / 2 * innerHeight}px) translate(-50%, -100%)`;
  }
  for (const [id, el] of labels) if (!seen.has(id)) { el.remove(); labels.delete(id); }
}

// ---- the director: the camera goes where history is being made --------------------------------------------
// New entries of the chronicle (wars, cities founded and taken, legends arriving, crowned, summoned) are
// filmed one after another with a caption; between them the camera visits legends and towns. Touching the
// controls hands the camera back for half a minute.
const STORY = new Set(['famous_battle', 'famous_battle_end', 'war', 'truce', 'peace', 'captured', 'capture', 'founded', 'revived', 'unified', 'split', 'annex', 'monument',
  'legend_arrives', 'legend_realm', 'legend_crowned', 'nation_summons', 'legend_recruits', 'extinct', 'ally_aid', 'pact', 'capital_moved']);
let dirAt = 0, dirShotUntil = 0, dirLastT = -1, dirQueue = [], dirHandsOff = 0, dirTarget = null, dirOrbit = 0;
function setDirector(on) {
  director = on; save('director', on ? '1' : '0');
  $('director').classList.toggle('on', on);
  if (!on) { dirTarget = null; $('caption').classList.remove('show'); }
}
function caption(text) {
  const c = $('caption');
  c.textContent = text;
  c.classList.remove('show'); void c.offsetWidth; c.classList.add('show');
}
async function directorTick(now, dt) {
  if (!director || now < dirHandsOff) return;
  if (now - dirAt > 3000) {
    dirAt = now;
    const list = (await request('chronicle', { major: 0, limit: 12 })) || [];
    if (dirLastT < 0) dirLastT = list.length ? list[0].t : 0;            // start from now, not from the past
    for (const e of [...list].reverse()) if (e.t > dirLastT && (STORY.has(e.kind) || e.major)) dirQueue.push(e);
    if (list.length) dirLastT = Math.max(dirLastT, list[0].t);
    if (dirQueue.length > 6) dirQueue = dirQueue.slice(-6);
  }
  // a famous battle being fought: the camera stays on it, circling slowly
  const bf = battleFocus();
  if (bf) {
    follow = null;
    dirTarget = bf; dirOrbit = 0.1;
    if (cam.dist > 50 || cam.dist < 18) cam.dist = 34;
    dirShotUntil = now + 4000;
  } else if (now > dirShotUntil) {
    const e = dirQueue.shift();
    if (e) {
      follow = null;
      dirTarget = { x: e.x, z: e.z }; dirOrbit = 0.12;
      cam.dist = 28; cam.pitch = 0.75;
      caption(`第 ${e.day} 天 · ${e.text}`);
      dirShotUntil = now + 9000;
    } else {
      // nothing new: a legend, or else a town, for a while
      const legends = lastFrame ? lastFrame.people.filter((p) => p.legend !== undefined) : [];
      if (legends.length && Math.random() < 0.6) {
        const p = legends[Math.floor(Math.random() * legends.length)];
        dirTarget = null; follow = p.id; cam.dist = 11; dirOrbit = 0.08;
      } else if (townList.length) {
        const t = townList[Math.floor(Math.random() * townList.length)];
        follow = null; dirTarget = { x: t.x, z: t.z }; cam.dist = 42; cam.pitch = 0.9; dirOrbit = 0.06;
      }
      dirShotUntil = now + 14000;
    }
  }
  if (dirTarget) { cam.x += (dirTarget.x - cam.x) * Math.min(1, dt * 1.2); cam.z += (dirTarget.z - cam.z) * Math.min(1, dt * 1.2); }
  cam.yaw += dirOrbit * dt;
}
function handsOn() { if (director) { dirHandsOff = performance.now() + 30000; dirTarget = null; } }

// ---- autosave: every two minutes, and whenever the page is hidden -------------------------------------------
let saving = false, lastSaveAt = 0;
function toastSave(text) { const c = $('caption'); c.textContent = text; c.classList.remove('show'); void c.offsetWidth; c.classList.add('show'); }
function fmtTime(t) { const d = new Date(t); return d.getHours() + ':' + String(d.getMinutes()).padStart(2, '0'); }
async function autosave(manual = false) {
  if (saving || !ready || params.has('shot')) return;
  saving = true;
  try {
    const r = await request('save');
    if (!r) throw new Error('core');
    const rec = await writeSave(r.data, { time: r.time, population: r.population, cam: { x: cam.x, z: cam.z, dist: cam.dist, yaw: cam.yaw, pitch: cam.pitch } });
    lastSaveAt = rec.at;
    $('savestat').textContent = `已自动存档 ${fmtTime(rec.at)} · ${(rec.size / 1048576).toFixed(1)} MB`;
    if (manual) toastSave('已存档');
  } catch (e) {
    console.warn('save failed', e);
    $('savestat').textContent = '存档失败（浏览器空间不足或无痕模式）';
    if (manual) toastSave('存档失败');
  } finally { saving = false; }
}
setInterval(() => { if (document.visibilityState === 'visible') autosave(); }, 120000);
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') autosave(); });
addEventListener('pagehide', () => autosave());
saveInfo().then((i) => { if (i) $('savestat').textContent = `上次存档 ${new Date(i.at).toLocaleString()}`; });
$('savenow').addEventListener('click', () => autosave(true));
$('newworld').addEventListener('click', async () => {
  if (!confirm('开一个新世界？当前的存档会被删除。')) return;
  await clearSave();
  location.href = location.pathname + '?new';
});

function clock(t) {
  const s = Math.floor(t), h = Math.floor(s / 3600), mm = Math.floor(s / 60) % 60, ss = s % 60;
  return (h ? h + ':' + String(mm).padStart(2, '0') : mm) + ':' + String(ss).padStart(2, '0');
}

function setStyle(next) {
  const before = workerStyle();
  style = next;
  save('style', style);
  $('style').textContent = STYLE_NAMES[style];
  crowd.enabled = style === 'vrm';
  crowd.clear(people);
  if (workerStyle() === before) return;
  for (const id of [...people.keys()]) dropPerson(id);
  for (const g of blockModels.values()) g.dispose();
  blockModels.clear();
  worker.postMessage({ t: 'style', style: workerStyle() });
}
$('style').textContent = STYLE_NAMES[style];
$('summon').addEventListener('click', () => openGacha());
$('style').addEventListener('click', () => setStyle({ vrm: 'block', block: 'anime', anime: 'vrm' }[style]));
// settings: the size of people
$('gear').addEventListener('click', () => { $('settings').hidden = !$('settings').hidden; });
$('size').value = peopleScale;
$('sizeval').textContent = peopleScale.toFixed(1) + '×';
$('size').addEventListener('input', () => {
  peopleScale = Number($('size').value);
  crowd.scale = peopleScale;
  $('sizeval').textContent = peopleScale.toFixed(1) + '×';
  save('size', peopleScale);
});

for (const b of document.querySelectorAll('[data-speed]')) {
  b.addEventListener('click', () => {
    for (const o of document.querySelectorAll('[data-speed]')) o.classList.toggle('on', o === b);
    curSpeed = Number(b.dataset.speed);
    worker.postMessage({ t: 'speed', speed: curSpeed });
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
  if (mx || mz) handsOn();
  if (mx || mz || (pointers.size && !director)) follow = null;
  const f = follow !== null && people.get(follow);
  if (f) { cam.x += (f.position.x - cam.x) * Math.min(1, dt * 5); cam.z += (f.position.z - cam.z) * Math.min(1, dt * 5); }
  if (mx || mz) pan(mx * dt * cam.dist * 0.9, mz * dt * cam.dist * 0.9);
  if (lastFrame) cam.y += (lastFrame.focusY - cam.y) * Math.min(1, dt * 4);
  placeCamera();
  sun.target.position.set(cam.x, cam.y, cam.z);
  sun.position.set(cam.x + SUN_DIR.x * 120, cam.y + SUN_DIR.y * 120, cam.z + SUN_DIR.z * 120);
  if (ready && cam.placed) {
    stream();
    if (now - focusSent > 150) { worker.postMessage({ t: 'focus', x: cam.x, z: cam.z, half: (VIEW + 0.5) * 32 }); focusSent = now; }
  }
  if (ready && cam.placed) { updateProps(now); updateStatus(now); applySky(now, dt); placeLabels(); directorTick(now, dt); }
  if (ready && cam.placed) { try { battleFrame(now, dt, camera); } catch (e) { if (!window.__battleError) { window.__battleError = e; console.error('battle:', e); } } }
  // the level of the villager being followed, over their head
  const lv = $('lvl');
  const fp = follow !== null && lastFrame && lastFrame.people.find((q) => q.id === follow);
  if (fp) {
    const v = new THREE.Vector3(fp.x, fp.y + 1.25 * peopleScale, fp.z).project(camera);
    lv.hidden = v.z > 1;
    lv.style.transform = `translate(${(v.x + 1) / 2 * innerWidth}px, ${(1 - v.y) / 2 * innerHeight}px) translate(-50%, -100%)`;
    lv.textContent = `Lv ${fp.level}${fp.legend !== undefined ? ' ★' : ''}`;
  } else lv.hidden = true;
  if (lastFrame && crowd.enabled) {
    try { crowd.update(people, lastFrame.people, cam, now / 1000, dt); }
    catch (e) { if (!window.__crowdError) { window.__crowdError = e; console.error('anime 3D people:', e); } }
  }
  renderer.render(scene, camera);
  perf.frames++;
  if (now - perf.at > 1000) {
    perf.fps = perf.frames * 1000 / (now - perf.at); perf.frames = 0; perf.at = now;
    const avg = chunkMs.length ? chunkMs.reduce((a, b) => a + b, 0) / chunkMs.length : 0;
    $('perf').textContent = `core ${perf.version ?? '…'}\nfps ${perf.fps.toFixed(0)}  sim ${perf.simMs.toFixed(1)} ms/turn\nchunk ${avg.toFixed(0)} ms  shown ${[...chunks.values()].filter((g) => g !== 'pending').length}\npeople ${people.size}  anime3d ${crowd.live.size}  props ${props.size}  draws ${renderer.info.render.calls}`;
    window.__moonpixelPerf = { fps: perf.fps, simMs: perf.simMs, chunkMs: avg, people: people.size, chunks: chunks.size, loadMs: perf.loadMs, worldMs: perf.worldMs };
  }
  requestAnimationFrame(frame);
}
if (params.has('perf')) $('perf').hidden = false;
requestAnimationFrame(frame);
