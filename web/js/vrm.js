// Anime 3D people: VRoid's CC0 sample characters (VRM, toon-shaded with their own outlines), worn by the
// villagers nearest the camera. Everyone farther off keeps the light block figure. Each character file is
// loaded once; every villager wearing it is a clone sharing its geometry and materials, moved by hand-made
// walking, working and idle motions on the humanoid bones (no motion files needed).
import * as THREE from './vendor/three.module.min.js';
import { GLTFLoader } from './vendor/jsm/loaders/GLTFLoader.js';
import * as SkeletonUtils from './vendor/jsm/utils/SkeletonUtils.js';
import { VRMLoaderPlugin, VRMUtils, VRMHumanoid } from './vendor/three-vrm.module.min.js';

// the characters (all CC0, from VRoid Studio's sample models), by who they suit
export const BASES = [
  { file: 'Sakurada_Fumiriya', female: false },
  { file: 'HairSample_Male', female: false },
  { file: 'Sendagaya_Shino', female: true },
  { file: 'Sendagaya_Shibu', female: true },
  { file: 'Victoria_Rubin', female: true },
  { file: 'Vita', female: true },
  { file: 'Vivi', female: true },
  { file: 'HairSample_Female', female: true },
  { file: 'Darkness_Shibu', female: true },
];
const MALE = BASES.map((b, i) => i).filter((i) => !BASES[i].female);
const FEMALE = BASES.map((b, i) => i).filter((i) => BASES[i].female);
const BONES = ['hips', 'spine', 'chest', 'neck', 'head', 'leftUpperArm', 'rightUpperArm', 'leftLowerArm', 'rightLowerArm',
  'leftUpperLeg', 'rightUpperLeg', 'leftLowerLeg', 'rightLowerLeg', 'leftFoot', 'rightFoot'];

const loader = new GLTFLoader();
loader.register((parser) => new VRMLoaderPlugin(parser, { autoUpdateHumanBones: true }));

export class Crowd {
  constructor(scene, base, opts = {}) {
    this.scene = scene;
    this.base = base;                       // where web/vrm/ lives
    this.max = opts.max ?? 24;              // how many villagers wear a character at once
    this.range = opts.range ?? 30;          // tiles from the focus
    this.scale = 1.5;                       // the player's size setting (1 = the core's size)
    this.models = new Map();                // base index -> { scene, humanoid, height } | 'loading' | 'failed'
    this.live = new Map();                  // person id -> { obj, humanoid, base, phase }
    this.enabled = true;
    this.renderer = opts.renderer;
  }

  load(i) {
    if (this.models.has(i)) return this.wait.get(i);
    this.models.set(i, 'loading');
    if (!this.wait) this.wait = new Map();
    const w = loader.loadAsync(this.base + 'vrm/' + BASES[i].file + '.vrm').then((gltf) => {
      const vrm = gltf.userData.vrm;
      VRMUtils.rotateVRM0(vrm);                       // VRM 0 characters face -z: turned to face +z like ours
      vrm.scene.traverse((o) => { if (o.isMesh) { o.frustumCulled = false; o.castShadow = true; } });
      // the original's own normalised rig is not cloned: each clone gets its own
      vrm.humanoid.normalizedHumanBonesRoot?.removeFromParent();
      const box = new THREE.Box3().setFromObject(vrm.scene);
      const names = {};
      for (const b of Object.keys(vrm.humanoid.humanBones)) { const n = vrm.humanoid.getRawBoneNode(b); if (n) names[b] = n.name; }
      this.models.set(i, { scene: vrm.scene, names, height: box.max.y - box.min.y, vrm });
    }).catch((e) => { console.warn('vrm', BASES[i].file, e); this.models.set(i, 'failed'); });
    this.wait.set(i, w);
    return w;
  }

  /** A posed standing clone of character `bi`, one unit tall. */
  standing(bi) {
    const model = this.models.get(bi);
    if (!model || typeof model === 'string') return null;
    const inner = SkeletonUtils.clone(model.scene);
    const obj = new THREE.Group();
    obj.add(inner);
    obj.updateMatrixWorld(true);
    const bones = {};
    for (const [b, name] of Object.entries(model.names)) { const n = inner.getObjectByName(name); if (n) bones[b] = { node: n }; }
    const humanoid = new VRMHumanoid(bones, { autoUpdateHumanBones: true });
    inner.add(humanoid.normalizedHumanBonesRoot);
    pose(humanoid, { moving: false, working: false }, 1.2);
    humanoid.update();
    // a unit-tall wrapper: the clone inside scaled to one unit, so the villager's size is set on the outside
    inner.scale.setScalar(1 / model.height);
    obj.userData.humanoid = humanoid;
    return obj;
  }

  /** A standing clone for a picture (a summon card): the character a legend of this sex and key wears. */
  async figure(female, key) {
    let h = 0;
    for (const ch of key) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
    const list = female ? FEMALE : MALE;
    const bi = list[h % list.length];
    await this.load(bi);
    return this.standing(bi);
  }

  /** The character drawn once, standing, into a picture: far-off villagers wearing it are this picture,
   *  turned to the camera (the same character as near ones, only flat). */
  impostor(bi) {
    if (!this.pictures) this.pictures = new Map();
    if (this.pictures.has(bi)) return this.pictures.get(bi);
    const obj = this.renderer && this.standing(bi);
    if (!obj) return null;
    const rt = new THREE.WebGLRenderTarget(128, 256, { samples: 4 });
    rt.texture.colorSpace = THREE.SRGBColorSpace;
    const scene = new THREE.Scene();
    scene.add(new THREE.HemisphereLight(0xffffff, 0xb0a090, 0.75 * Math.PI));
    const sun = new THREE.DirectionalLight(0xfff0e0, 0.45 * Math.PI); sun.position.set(1, 2, 2); scene.add(sun);
    scene.add(obj);
    const cam = new THREE.OrthographicCamera(-0.26, 0.26, 1.02, -0.02, 0.01, 10);
    cam.position.set(0, 0.5, 3); cam.lookAt(0, 0.5, 0);
    const r = this.renderer, prev = r.getRenderTarget(), prevAlpha = r.getClearAlpha(), prevColor = new THREE.Color();
    r.getClearColor(prevColor);
    r.setRenderTarget(rt); r.setClearColor(0x000000, 0); r.clear(); r.render(scene, cam);
    r.setRenderTarget(prev); r.setClearColor(prevColor, prevAlpha);
    const mat = new THREE.SpriteMaterial({ map: rt.texture, alphaTest: 0.4, fog: true });
    this.pictures.set(bi, mat);
    return mat;
  }

  pick(p) {
    const list = p.female ? FEMALE : MALE;
    return list[Math.abs(p.id * 2654435761 >>> 0) % list.length];
  }

  /** Called every frame after the block figures are placed: the nearest villagers wear their character in
   *  3D, everyone else in view its standing picture. Who wears 3D changes slowly: someone keeps it until they
   *  are well outside the range, and newcomers take it only when a place is free. */
  update(people, list, focus, time, dt) {
    const byId = new Map(list.map((p) => [p.id, p]));
    const d = (p) => Math.hypot(p.x - focus.x, p.z - focus.z);
    // keep those already in 3D while they stay within 1.4 times the range
    for (const [id, l] of this.live) {
      const p = byId.get(id);
      if (!this.enabled || !p || d(p) > this.range * 1.4) { this.scene.remove(l.obj); this.live.delete(id); }
    }
    if (this.enabled) {
      const free = this.max - this.live.size;
      if (free > 0) {
        const cands = list.filter((p) => !this.live.has(p.id) && d(p) < this.range).sort((a, b) => d(a) - d(b)).slice(0, free);
        for (const p of cands) {
          const bi = this.pick(p);
          this.load(bi);
          const obj = this.models.get(bi) && typeof this.models.get(bi) !== 'string' ? this.standing(bi) : null;
          if (!obj) continue;
            this.live.set(p.id, { obj, phase: (p.id % 97) * 0.37 });
          this.scene.add(obj);
        }
      }
    }
    if (!this.sprites) this.sprites = new Map();
    const seenSprite = new Set();
    for (const p of list) {
      const block = people.get(p.id);
      const l = this.live.get(p.id);
      const h = (p.child ? 0.68 : 1) * 0.95 * this.scale;
      if (l) {
        if (block) block.visible = false;
        l.obj.scale.setScalar(h);
        l.obj.position.set(p.x, p.y, p.z);
        l.obj.rotation.set(0, p.heading, p.sleeping ? Math.PI / 2 : 0, 'YXZ');
        const hum = l.obj.userData.humanoid;
        if (hum) { pose(hum, p, time + l.phase); hum.update(); }
        continue;
      }
      if (!this.enabled) continue;
      const bi = this.pick(p);
      this.load(bi);
      const mat = this.models.get(bi) && typeof this.models.get(bi) !== 'string' ? this.impostor(bi) : null;
      if (!mat) { if (block) block.visible = true; continue; }
      let sp = this.sprites.get(p.id);
      if (!sp) { sp = new THREE.Sprite(mat); sp.center.set(0.5, 0); this.sprites.set(p.id, sp); this.scene.add(sp); }
      if (sp.material !== mat) sp.material = mat;
      sp.scale.set(h * 0.52, h * 1.04, 1);
      sp.position.set(p.x, p.y, p.z);
      sp.visible = !p.sleeping;
      seenSprite.add(p.id);
      if (block) block.visible = !!p.sleeping;
    }
    for (const [id, sp] of this.sprites) if (!seenSprite.has(id)) { this.scene.remove(sp); this.sprites.delete(id); const b = people.get(id); if (b && !this.live.has(id)) b.visible = true; }
  }

  clear(people) {
    for (const [id, l] of this.live) { this.scene.remove(l.obj); const m = people.get(id); if (m) m.visible = true; }
    this.live.clear();
    for (const [id, sp] of this.sprites || []) { this.scene.remove(sp); const m = people.get(id); if (m) m.visible = true; }
    this.sprites?.clear();
  }
}

// motions on the normalised bones (T-pose at rest, facing +z): arms brought down, then walking, working or idling
function pose(h, p, t) {
  const b = (n) => h.getNormalizedBoneNode(n);
  for (const n of BONES) b(n)?.rotation.set(0, 0, 0);
  const down = 1.25;
  if (p.moving) {
    const s = Math.sin(t * 7.5), c = Math.cos(t * 7.5);
    b('leftUpperLeg')?.rotation.set(-0.55 * s, 0, 0);
    b('rightUpperLeg')?.rotation.set(0.55 * s, 0, 0);
    b('leftLowerLeg')?.rotation.set(Math.max(0, 0.9 * c), 0, 0);
    b('rightLowerLeg')?.rotation.set(Math.max(0, -0.9 * c), 0, 0);
    b('leftUpperArm')?.rotation.set(0.5 * s, 0, -down);
    b('rightUpperArm')?.rotation.set(-0.5 * s, 0, down);
    b('leftLowerArm')?.rotation.set(0, -0.3, 0);
    b('rightLowerArm')?.rotation.set(0, 0.3, 0);
    b('spine')?.rotation.set(0.06, 0.08 * s, 0);
  } else if (p.working) {
    const s = Math.sin(t * 5);
    b('rightUpperArm')?.rotation.set(-1.1 - 0.55 * s, 0, down * 0.6);
    b('rightLowerArm')?.rotation.set(0, 0.6 + 0.4 * s, 0);
    b('leftUpperArm')?.rotation.set(-0.8 - 0.3 * s, 0, -down * 0.7);
    b('leftLowerArm')?.rotation.set(0, -0.5, 0);
    b('spine')?.rotation.set(0.18 + 0.08 * s, 0, 0);
  } else {
    const s = Math.sin(t * 1.6);
    b('leftUpperArm')?.rotation.set(0.04 * s, 0, -down - 0.05);
    b('rightUpperArm')?.rotation.set(0.04 * s, 0, down + 0.05);
    b('leftLowerArm')?.rotation.set(0, -0.15, 0);
    b('rightLowerArm')?.rotation.set(0, 0.15, 0);
    b('chest')?.rotation.set(0.02 * s, 0, 0);
    b('head')?.rotation.set(0, 0.25 * Math.sin(t * 0.4), 0);
  }
}
