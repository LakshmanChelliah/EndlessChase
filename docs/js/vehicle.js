/**
 * GLTF vehicle pipeline — preload prototypes, normalize footprint, clone + tint.
 *
 * Flow: preloadVehicles() → createVehicle(id) clones a prototype → optional
 * NPC body tint / blinkers / brake lights. Paths via glbUrl() → CARS_ASSET.
 * Invariant: headlights face +Z after YAW_OFFSET; MeshBasic (unlit) materials.
 */
import * as THREE from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { CARS, glbUrl, NPC_TINTS } from "./cars.js?v=201";
import { decalMat, registerDecal } from "./gfx/materials.js?v=201";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";

/** Slightly larger than the old NES footprint for readable 3D meshes. */
const TARGET_LEN = 3.7;
const TARGET_WIDTH = 1.95;

/**
 * Per-model yaw so headlights face +Z. Only list ids that need a non-zero offset.
 * @type {Record<string, number>}
 */
export const YAW_OFFSET = {};

/** @type {Record<string, THREE.Group>} */
const prototypes = {};
let ready = false;

/**
 * Convert the lowpoly GLB materials to cached PBR materials (shared across all clones of a
 * model so traffic stays cheap). Body = clear-coated paint, glass = dark glossy, lights =
 * emissive (blooms at night), wheels/trim = rubber/metal.
 */
const pbrCache = new Map();
function toPbrMaterials(root, carId) {
  root.traverse((obj) => {
    if (!obj.isMesh) return;
    const srcList = Array.isArray(obj.material) ? obj.material : [obj.material];
    let isWheel = false;
    for (let x = obj; x; x = x.parent) if (/^wheel/i.test(x.name || "")) { isWheel = true; break; }
    const next = srcList.map((src) => {
      const name = (src && src.name) || "mat";
      const key = `${carId}:${name}:${isWheel ? "w" : "b"}`;
      if (pbrCache.has(key)) return pbrCache.get(key);
      let mat;
      if (/glass/i.test(name)) {
        mat = new THREE.MeshPhysicalMaterial({
          color: 0x0c1218, roughness: 0.04, metalness: 0.2, clearcoat: 1, clearcoatRoughness: 0.03, envMapIntensity: 1.6,
        });
      } else if (/light/i.test(name)) {
        mat = new THREE.MeshStandardMaterial({
          color: 0xffffff, emissive: 0xfff2d6, emissiveIntensity: 2.4, roughness: 0.2, metalness: 0,
          map: src?.map || null,
        });
        mat.userData.isCarLight = true;
      } else {
        const isPaint = /metal/i.test(name) && !isWheel;
        mat = new THREE.MeshPhysicalMaterial({
          color: src?.color ? src.color.clone() : new THREE.Color(0xffffff),
          map: src?.map || null,
          roughness: isWheel ? 0.75 : isPaint ? 0.32 : 0.55,
          metalness: isWheel ? 0.25 : isPaint ? 0.55 : 0.1,
          clearcoat: isPaint ? 1 : 0,
          clearcoatRoughness: 0.08,
          envMapIntensity: isPaint ? 1.25 : 0.8,
        });
      }
      if (src?.map) src.map.colorSpace = THREE.SRGBColorSpace;
      mat.name = name;
      pbrCache.set(key, mat);
      return mat;
    });
    obj.material = Array.isArray(obj.material) ? next : next[0];
    obj.castShadow = !/glass/i.test(next[0]?.name || "");
    obj.receiveShadow = false;
  });
}

/**
 * Wheel nodes are glTF nodes named "wheel…" (a Mesh, or a Group of per-material meshes).
 * Re-pivot each so its origin is the wheel centre; spin/steer then rotate in place.
 */
function prepareWheels(model) {
  const nodes = [];
  model.traverse((obj) => {
    if (/^wheel/i.test(obj.name || "") && !nodes.some((n) => isAncestor(n, obj))) nodes.push(obj);
  });
  const c = new THREE.Vector3();
  for (const node of nodes) {
    const meshes = [];
    node.traverse((o) => { if (o.isMesh) meshes.push(o); });
    const box = new THREE.Box3();
    for (const m of meshes) {
      m.geometry = m.geometry.clone();
      m.geometry.computeBoundingBox();
      const b = m.geometry.boundingBox.clone();
      if (m !== node) b.applyMatrix4(m.matrix);
      box.union(b);
    }
    box.getCenter(c);
    if (c.lengthSq() > 1e-6) {
      for (const m of meshes) {
        if (m === node) m.geometry.translate(-c.x, -c.y, -c.z);
        else m.position.sub(c);
      }
      // node-local offset → parent space
      node.position.add(c.clone().applyQuaternion(node.quaternion).multiply(node.scale));
    }
    node.userData.wheel = true;
    node.userData.baseRotY = node.rotation.y;
    for (const m of meshes) m.userData.wheelPart = true;
  }
  return nodes;
}

function isAncestor(a, b) {
  for (let x = b.parent; x; x = x.parent) if (x === a) return true;
  return false;
}

/** Clone only the materials a tint will touch; everything else stays shared. */
function cloneMaterials(root) {
  root.traverse((obj) => {
    if (!obj.isMesh) return;
    const fix = (m) => (m && !m.userData?.isCarLight && !/glass/i.test(m.name || "") ? m.clone() : m);
    if (Array.isArray(obj.material)) obj.material = obj.material.map(fix);
    else if (obj.material) obj.material = fix(obj.material);
  });
}

/**
 * Tint likely body materials. Skips glass, wheels, trim, and emissive lights.
 */
export function applyNpcTint(root, hex) {
  const tint = new THREE.Color(hex);
  root.traverse((obj) => {
    if (!obj.isMesh) return;
    const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
    for (const mat of mats) {
      if (!mat || !mat.color) continue;
      if (mat.emissive && mat.emissive.getHex() > 0x111111) continue;
      const c = mat.color;
      const max = Math.max(c.r, c.g, c.b);
      const min = Math.min(c.r, c.g, c.b);
      const lum = 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b;
      const sat = max - min;
      if (lum < 0.08 || lum > 0.85) continue;
      if (sat < 0.04 && lum > 0.35) continue;
      if (lum < 0.22 && sat < 0.08) continue;
      mat.color.copy(tint);
    }
  });
}

function normalizeModel(scene, carId) {
  const wrap = new THREE.Group();
  wrap.name = `car_${carId}`;

  const model = scene.clone(true);
  prepareWheels(model);
  toPbrMaterials(model, carId);
  wrap.add(model);

  const yaw = YAW_OFFSET[carId] ?? 0;
  model.rotation.y = yaw;
  model.updateMatrixWorld(true);

  const box = new THREE.Box3().setFromObject(wrap);
  const size = new THREE.Vector3();
  box.getSize(size);

  let scale = TARGET_LEN / Math.max(0.001, size.z);
  const widthAfter = size.x * scale;
  if (widthAfter > TARGET_WIDTH * 1.15) {
    scale *= (TARGET_WIDTH * 1.15) / widthAfter;
  }
  wrap.scale.setScalar(scale);

  wrap.updateMatrixWorld(true);
  const box2 = new THREE.Box3().setFromObject(wrap);
  const c2 = new THREE.Vector3();
  box2.getCenter(c2);
  model.position.x -= c2.x / scale;
  model.position.z -= c2.z / scale;
  model.position.y -= box2.min.y / scale;

  wrap.userData.carId = carId;
  wrap.userData.kind = "car";
  wrap.userData.yawOffset = yaw;
  return wrap;
}

/** Fetch one model, retrying with a short backoff (mobile networks drop requests). */
async function loadModel(loader, url, attempts = 3) {
  for (let i = 1; ; i++) {
    try {
      return await loader.loadAsync(url);
    } catch (err) {
      if (i >= attempts) throw err;
      await new Promise((r) => setTimeout(r, 600 * i));
    }
  }
}

/**
 * Loads every car model. Safe to call again after a failure: only missing ones are fetched.
 * @param {(done: number, total: number) => void} [onProgress]
 * @returns {Promise<void>}
 */
export async function preloadVehicles(onProgress) {
  if (ready) return;
  const loader = new GLTFLoader();
  let done = CARS.filter((c) => prototypes[c.id]).length;
  onProgress?.(done, CARS.length);
  // allSettled: let every download finish before reporting a failure
  const results = await Promise.allSettled(
    CARS.filter((c) => !prototypes[c.id]).map(async (c) => {
      const gltf = await loadModel(loader, glbUrl(c.id));
      prototypes[c.id] = normalizeModel(gltf.scene, c.id);
      onProgress?.(++done, CARS.length);
    })
  );
  const bad = results.find((r) => r.status === "rejected");
  if (bad) throw bad.reason;
  ready = true;
}

export function vehiclesReady() {
  return ready;
}

/**
 * @param {string} carId
 * @param {{ tint?: boolean|number }} [opts]
 */
export function createVehicle(carId, opts = {}) {
  const proto = prototypes[carId] || prototypes.mobil;
  let root;
  if (!proto) {
    root = new THREE.Group();
    root.userData.carId = carId;
    root.userData.kind = "car";
    const box = new THREE.Mesh(
      new THREE.BoxGeometry(1.5, 0.55, 2.8),
      new THREE.MeshBasicMaterial({ color: 0x888888 })
    );
    box.position.y = 0.35;
    root.add(box);
  } else {
    root = proto.clone(true);
    root.userData.carId = carId;
    root.userData.kind = "car";
  }

  const doTint = opts.tint === true || typeof opts.tint === "number";
  if (doTint && carId !== "police") {
    cloneMaterials(root);
    const hex = typeof opts.tint === "number"
      ? opts.tint
      : NPC_TINTS[(Math.random() * NPC_TINTS.length) | 0];
    applyNpcTint(root, hex);
    root.userData.tint = hex;
  }

  if (opts.lod === "npc") mergeNpcWheels(root);
  attachBlinkers(root);
  attachBrakeLights(root);
  attachLightFx(root, carId);
  collectRig(root);
  return root;
}

/**
 * Traffic LOD: merge each axle's two wheels into one mesh per material, pivoted on the axle
 * line, so traffic wheels still spin for ~4 draws instead of 8. (No per-wheel steer on NPCs.)
 */
function mergeNpcWheels(root) {
  root.updateMatrixWorld(true);
  const nodes = [];
  root.traverse((o) => { if (o.userData.wheel) nodes.push(o); });
  if (nodes.length < 2) return;
  const parent = nodes[0].parent;
  const inv = new THREE.Matrix4().copy(parent.matrixWorld).invert();
  // Group by axle (z position in the shared parent's space)
  const centers = nodes.map((n) => n.position.clone());
  const zs = centers.map((c) => c.z);
  const mid = (Math.max(...zs) + Math.min(...zs)) / 2;
  for (const front of [true, false]) {
    const idx = nodes.map((_, i) => i).filter((i) => (zs[i] > mid) === front);
    if (!idx.length) continue;
    const axleC = new THREE.Vector3();
    idx.forEach((i) => axleC.add(centers[i]));
    axleC.divideScalar(idx.length);
    const toAxle = new THREE.Matrix4().makeTranslation(-axleC.x, -axleC.y, -axleC.z);
    const byMat = new Map();
    for (const i of idx) {
      nodes[i].traverse((w) => {
        if (!w.isMesh) return;
        const mats = Array.isArray(w.material) ? w.material : [w.material];
        const m = new THREE.Matrix4().multiplyMatrices(toAxle, new THREE.Matrix4().multiplyMatrices(inv, w.matrixWorld));
        const g = w.geometry.index ? w.geometry.toNonIndexed() : w.geometry.clone();
        g.applyMatrix4(m);
        const groups = g.groups.length ? g.groups : [{ start: 0, count: g.attributes.position.count, materialIndex: 0 }];
        for (const grp of groups) {
          const mat = mats[grp.materialIndex ?? 0];
          const part = new THREE.BufferGeometry();
          for (const name of ["position", "normal", "uv"]) {
            const at = g.attributes[name];
            if (!at) continue;
            part.setAttribute(name, new THREE.BufferAttribute(at.array.slice(grp.start * at.itemSize, (grp.start + grp.count) * at.itemSize), at.itemSize));
          }
          if (!byMat.has(mat)) byMat.set(mat, []);
          byMat.get(mat).push(part);
        }
      });
      nodes[i].parent.remove(nodes[i]);
    }
    const axle = new THREE.Group();
    axle.name = front ? "axleFront" : "axleRear";
    axle.position.copy(axleC);
    for (const [mat, parts] of byMat) {
      const merged = mergeGeometries(parts, false);
      if (!merged) continue;
      const mesh = new THREE.Mesh(merged, mat);
      mesh.castShadow = true;
      axle.add(mesh);
    }
    axle.userData.wheel = true;
    axle.userData.noSteer = true;
    axle.userData.baseRotY = 0;
    parent.add(axle);
  }
}

/** Cache wheel + body references for animateVehicle(). */
function collectRig(root) {
  root.updateMatrixWorld(true);
  const wheels = [];
  root.traverse((o) => { if (o.userData?.wheel) wheels.push(o); });
  // Front = larger local Z after normalization (headlights face +Z)
  const zs = wheels.map((w) => {
    const p = new THREE.Vector3();
    w.getWorldPosition(p);
    root.worldToLocal(p);
    return p.z;
  });
  const mid = zs.length ? (Math.max(...zs) + Math.min(...zs)) / 2 : 0;
  root.userData.wheels = wheels.map((w, i) => ({ mesh: w, front: zs[i] > mid, spin: 0 }));
  root.userData.body = root.children.find((c) => !c.isSprite && c.type === "Group" && !c.userData.blinkerGlow && !c.userData.brakeGlow && !c.userData.lightFx) || root.children[0];
  root.userData.susp = { pitch: 0, roll: 0, pitchV: 0, rollV: 0, bounce: 0 };
}

const _geoCache = new Map();
let _streakMat = null;
function streakVertexMat() {
  if (_streakMat) return _streakMat;
  const base = decalMat("streak", 0xffffff, 0.6);
  _streakMat = base.clone();
  _streakMat.vertexColors = true;
  _streakMat.userData = { ...base.userData };
  registerDecal(_streakMat);
  return _streakMat;
}
function quadOnGround(w, l, x, z, dir) {
  const g = new THREE.PlaneGeometry(w, l);
  g.rotateX(-Math.PI / 2);
  // flip so texture "top" (v=1) points along dir (+1 forward / -1 backward)
  if (dir < 0) g.rotateY(Math.PI);
  g.translate(x, 0.035, z + (dir * l) / 2);
  return g;
}

/**
 * Headlight beams on the road, glow sprites on lamps, and wet-road streak reflections
 * for head + tail lamps. Materials are shared decals whose opacity follows lights-on /
 * wetness globally (see materials.updateDecals), so there is no per-car update cost.
 */
function attachLightFx(root, carId) {
  if (root.userData.lightFx) return;
  const fx = new THREE.Group();
  fx.userData.lightFx = true;
  fx.name = "lightFx";
  const key = carId;
  if (!_geoCache.has(key)) {
    root.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(root.children[0]);
    const front = box.max.z - 0.15;
    const back = box.min.z + 0.15;
    const half = Math.min(0.75, (box.max.x - box.min.x) / 2 - 0.25);
    _geoCache.set(key, { front, back, half, top: box.max.y });
  }
  const dims = _geoCache.get(key);
  const beam = new THREE.Mesh(quadOnGround(3.4, 11, 0, dims.front, 1), decalMat("beam", 0xfff1d6, 0.28));
  beam.renderOrder = 2;
  beam.name = "beam";
  // All four lamp reflections in one draw (vertex colours: warm white heads, red tails)
  const parts = [];
  const head = new THREE.Color(0xfff1d6);
  const tail = new THREE.Color(0xff2a2a);
  for (const sx of [-1, 1]) {
    for (const [g, col] of [[quadOnGround(0.55, 5.5, sx * dims.half, dims.front, 1), head], [quadOnGround(0.5, 4.5, sx * dims.half, dims.back, -1), tail]]) {
      const n = g.attributes.position.count;
      const c = new Float32Array(n * 3);
      for (let i = 0; i < n; i++) col.toArray(c, i * 3);
      g.setAttribute("color", new THREE.BufferAttribute(c, 3));
      parts.push(g.index ? g.toNonIndexed() : g);
    }
  }
  const streaks = new THREE.Mesh(mergeGeometries(parts, false), streakVertexMat());
  streaks.renderOrder = 2;
  streaks.name = "streaks";
  fx.add(beam, streaks);
  fx.traverse((o) => { o.castShadow = false; o.receiveShadow = false; });
  root.add(fx);
  root.userData.lightFx = fx;
  root.userData.lightDims = dims;
}

/**
 * Per-frame vehicle animation: wheel spin + front steer, suspension pitch/roll spring on the
 * body (not the root, which gameplay owns), slight bounce at speed.
 * @param {THREE.Object3D} root
 * @param {{dt:number, speed:number, steer?:number, accel?:number, lateral?:number, rough?:number}} s
 */
export function animateVehicle(root, s) {
  const ud = root.userData;
  if (!ud.wheels) collectRig(root);
  const dt = Math.min(0.05, s.dt || 0.016);
  const spinRate = (s.speed || 0) / 0.36;
  for (const w of ud.wheels) {
    w.spin = (w.spin + spinRate * dt) % (Math.PI * 2);
    w.mesh.rotation.x = w.spin;
    if (w.front && !w.mesh.userData.noSteer) w.mesh.rotation.y = (w.mesh.userData.baseRotY || 0) + (s.steer || 0) * 0.45;
  }
  const body = ud.body;
  if (!body) return;
  const sp = ud.susp;
  // Critically-damped-ish springs toward targets from accel (pitch) and lateral accel (roll)
  const pitchT = THREE.MathUtils.clamp(-(s.accel || 0) * 0.006, -0.06, 0.06);
  const rollT = THREE.MathUtils.clamp((s.lateral || 0) * 0.012, -0.09, 0.09);
  const k = 90;
  const c = 14;
  sp.pitchV += ((pitchT - sp.pitch) * k - sp.pitchV * c) * dt;
  sp.pitch += sp.pitchV * dt;
  sp.rollV += ((rollT - sp.roll) * k - sp.rollV * c) * dt;
  sp.roll += sp.rollV * dt;
  sp.bounce += dt * (6 + (s.speed || 0) * 0.3);
  const rough = (s.rough ?? 0.004) * Math.min(1, (s.speed || 0) / 20);
  body.rotation.x = sp.pitch;
  body.rotation.z = sp.roll;
  body.position.y = (body.userData.baseY ??= body.position.y) + Math.sin(sp.bounce) * rough + Math.sin(sp.bounce * 2.3) * rough * 0.5;
}

/** Hot amber used for merge blinkers — brighter than NES orange so it reads at chase distance. */
const BLINKER_AMBER = 0xfff066;
const BLINKER_CORE = 0xffffff;

/** Soft radial disc for sprite glow (generated once). */
let blinkerSpriteMap = null;
function getBlinkerSpriteMap() {
  if (blinkerSpriteMap) return blinkerSpriteMap;
  const s = 64;
  const c = document.createElement("canvas");
  c.width = s;
  c.height = s;
  const ctx = c.getContext("2d");
  const g = ctx.createRadialGradient(s / 2, s / 2, 0, s / 2, s / 2, s / 2);
  g.addColorStop(0, "rgba(255,255,255,1)");
  g.addColorStop(0.25, "rgba(255,240,100,0.95)");
  g.addColorStop(0.55, "rgba(255,180,40,0.55)");
  g.addColorStop(1, "rgba(255,120,0,0)");
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, s, s);
  blinkerSpriteMap = new THREE.CanvasTexture(c);
  blinkerSpriteMap.magFilter = THREE.NearestFilter;
  blinkerSpriteMap.minFilter = THREE.LinearFilter;
  return blinkerSpriteMap;
}

/**
 * Rear blinkers for NPC lane-merge signaling.
 * Bright bulbs + camera-facing additive sprites (chase cam is high; flat Z-planes read edge-on).
 */
export function ensureBlinkers(root) {
  if (root.userData.blinkerL) return;
  const map = getBlinkerSpriteMap();
  const mk = (x) => {
    const group = new THREE.Group();
    // Sit proud of the rear bumper so the glow clears the body mesh
    group.position.set(x * 0.92, 0.7, -1.82);
    group.visible = false;

    // Solid amber shell + white core — readable even without the bloom
    const shell = new THREE.Mesh(
      new THREE.BoxGeometry(0.34, 0.16, 0.08),
      new THREE.MeshBasicMaterial({ color: new THREE.Color(BLINKER_AMBER).multiplyScalar(3), fog: false })
    );
    const core = new THREE.Mesh(
      new THREE.BoxGeometry(0.18, 0.08, 0.1),
      new THREE.MeshBasicMaterial({ color: new THREE.Color(BLINKER_CORE).multiplyScalar(4), fog: false })
    );

    // Camera-facing bloom (Sprite) — stays round from the high chase cam
    const glowMat = new THREE.SpriteMaterial({
      map,
      color: BLINKER_AMBER,
      transparent: true,
      opacity: 1,
      depthWrite: false,
      depthTest: false,
      blending: THREE.AdditiveBlending,
      fog: false,
    });
    const glow = new THREE.Sprite(glowMat);
    glow.scale.set(1.5, 1.5, 1);
    glow.position.set(0, 0.15, -0.15);
    glow.renderOrder = 10;

    const bloomMat = new THREE.SpriteMaterial({
      map,
      color: 0xffcc44,
      transparent: true,
      opacity: 0.7,
      depthWrite: false,
      depthTest: false,
      blending: THREE.AdditiveBlending,
      fog: false,
    });
    const bloom = new THREE.Sprite(bloomMat);
    bloom.scale.set(2.6, 2.6, 1);
    bloom.position.set(0, 0.2, -0.25);
    bloom.renderOrder = 9;

    group.add(shell, core, glow, bloom);
    group.userData.blinkerGlow = glow;
    group.userData.blinkerBloom = bloom;
    root.add(group);
    return group;
  };
  root.userData.blinkerL = mk(-0.85);
  root.userData.blinkerR = mk(0.85);
}

function attachBlinkers(root) {
  ensureBlinkers(root);
}

/** Hot red for brake lamps — reads clearly from the chase cam at distance. */
const BRAKE_RED = 0xff2244;
const BRAKE_CORE = 0xff8866;

/** Soft radial disc for brake glow (generated once). */
let brakeSpriteMap = null;
function getBrakeSpriteMap() {
  if (brakeSpriteMap) return brakeSpriteMap;
  const s = 64;
  const c = document.createElement("canvas");
  c.width = s;
  c.height = s;
  const ctx = c.getContext("2d");
  const g = ctx.createRadialGradient(s / 2, s / 2, 0, s / 2, s / 2, s / 2);
  g.addColorStop(0, "rgba(255,255,255,1)");
  g.addColorStop(0.22, "rgba(255,80,90,0.95)");
  g.addColorStop(0.55, "rgba(220,20,40,0.55)");
  g.addColorStop(1, "rgba(160,0,20,0)");
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, s, s);
  brakeSpriteMap = new THREE.CanvasTexture(c);
  brakeSpriteMap.magFilter = THREE.NearestFilter;
  brakeSpriteMap.minFilter = THREE.LinearFilter;
  return brakeSpriteMap;
}

/**
 * Rear brake lights for player + NPC deceleration.
 * Same bulb + camera-facing bloom pattern as merge blinkers, but solid red
 * (no flash) and inset toward the bumper center so they sit beside blinkers.
 */
export function ensureBrakeLights(root) {
  if (root.userData.brakeL) return;
  const map = getBrakeSpriteMap();
  const mk = (x) => {
    const group = new THREE.Group();
    // Inboard of blinkers (±0.85); proud of the rear bumper
    group.position.set(x * 1.4, 0.68, -1.82);
    group.visible = false;

    const shell = new THREE.Mesh(
      new THREE.BoxGeometry(0.36, 0.14, 0.08),
      new THREE.MeshBasicMaterial({ color: new THREE.Color(BRAKE_RED).multiplyScalar(3.5), fog: false })
    );
    const core = new THREE.Mesh(
      new THREE.BoxGeometry(0.2, 0.07, 0.1),
      new THREE.MeshBasicMaterial({ color: new THREE.Color(BRAKE_CORE).multiplyScalar(4), fog: false })
    );

    const glowMat = new THREE.SpriteMaterial({
      map,
      color: BRAKE_RED,
      transparent: true,
      opacity: 1,
      depthWrite: false,
      depthTest: false,
      blending: THREE.AdditiveBlending,
      fog: false,
    });
    const glow = new THREE.Sprite(glowMat);
    glow.scale.set(1.3, 1.3, 1);
    glow.position.set(0, 0.12, -0.15);
    glow.renderOrder = 10;

    const bloomMat = new THREE.SpriteMaterial({
      map,
      color: 0xff4466,
      transparent: true,
      opacity: 0.65,
      depthWrite: false,
      depthTest: false,
      blending: THREE.AdditiveBlending,
      fog: false,
    });
    const bloom = new THREE.Sprite(bloomMat);
    bloom.scale.set(2.2, 2.2, 1);
    bloom.position.set(0, 0.16, -0.22);
    bloom.renderOrder = 9;

    group.add(shell, core, glow, bloom);
    group.userData.brakeGlow = glow;
    group.userData.brakeBloom = bloom;
    root.add(group);
    return group;
  };
  root.userData.brakeL = mk(-0.42);
  root.userData.brakeR = mk(0.42);
}

function attachBrakeLights(root) {
  ensureBrakeLights(root);
}

export function replacePlayerVehicle(scene, oldPlayer, carId) {
  const next = createVehicle(carId, { tint: false });
  if (oldPlayer) {
    next.position.copy(oldPlayer.position);
    next.rotation.copy(oldPlayer.rotation);
    scene.remove(oldPlayer);
  }
  scene.add(next);
  return next;
}
