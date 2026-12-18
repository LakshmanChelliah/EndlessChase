/**
 * Sidewalk pedestrians — instanced low-poly walkers (body + two swinging legs + umbrellas in
 * rain/snow). ~4 draw calls for the whole crowd. Walkers recycle around the player, only on
 * city / suburb sidewalks, step off intersections, and startle (stop + face the road) when a
 * car blasts past close to the curb.
 *
 *   const crowd = createCrowd(scene, { sidewalkAt(z) → {inner, outer} | null })
 *   crowd.setBudget(profile); crowd.setWeather({ umbrellas:boolean })
 *   crowd.reset(playerZ); crowd.update(dt, { playerZ, playerX, speed })
 */
import * as THREE from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";

const MAX = 64;
const COATS = [0x2b3442, 0x5a2a2a, 0x2f4a3a, 0x6a5a40, 0x1c1c22, 0x3a3f6a, 0x7a6a5a, 0x4a2a4a, 0xa09080, 0x26343a];
const SKIN = [0xc68a62, 0x8d5a3b, 0xe0b090, 0x5a3a28, 0xb07a52];

function bodyGeometry() {
  const parts = [];
  const torso = new THREE.CapsuleGeometry(0.17, 0.42, 3, 8);
  torso.scale(1, 1, 0.7);
  torso.translate(0, 1.27, 0);
  parts.push(torso);
  for (const sx of [-1, 1]) {
    const arm = new THREE.CapsuleGeometry(0.055, 0.5, 2, 6);
    arm.translate(sx * 0.23, 1.2, 0);
    parts.push(arm);
  }
  return mergeGeometries(parts.map((p) => (p.index ? p.toNonIndexed() : p)), false);
}

function headGeometry() {
  const head = new THREE.SphereGeometry(0.115, 10, 8);
  head.translate(0, 1.68, 0);
  return head;
}

function legGeometry() {
  const g = new THREE.CapsuleGeometry(0.075, 0.78, 2, 6);
  g.translate(0, -0.45, 0); // hang from the hip joint
  return g;
}

function umbrellaGeometry() {
  const canopy = new THREE.ConeGeometry(0.62, 0.28, 10, 1, true);
  canopy.translate(0, 2.12, 0);
  const shaft = new THREE.CylinderGeometry(0.012, 0.012, 0.75, 4);
  shaft.translate(0, 1.75, 0);
  return mergeGeometries([canopy.toNonIndexed(), shaft.toNonIndexed()], false);
}

export function createCrowd(scene, { sidewalkAt }) {
  const bodies = new THREE.InstancedMesh(bodyGeometry(), new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.82 }), MAX);
  const heads = new THREE.InstancedMesh(headGeometry(), new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.6 }), MAX);
  const legMat = new THREE.MeshStandardMaterial({ color: 0x1c1e26, roughness: 0.85 });
  const legsL = new THREE.InstancedMesh(legGeometry(), legMat, MAX);
  const legsR = new THREE.InstancedMesh(legGeometry(), legMat, MAX);
  const umbMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.45, side: THREE.DoubleSide });
  const umbrellas = new THREE.InstancedMesh(umbrellaGeometry(), umbMat, MAX);
  for (const m of [bodies, heads, legsL, legsR, umbrellas]) {
    m.count = 0;
    m.frustumCulled = false;
    m.castShadow = true;
    m.receiveShadow = true;
    m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    scene.add(m);
  }
  umbrellas.castShadow = false;

  const peds = [];
  let budget = 32;
  let umbrellasOn = false;
  const col = new THREE.Color();
  for (let i = 0; i < MAX; i++) {
    col.setHex(COATS[i % COATS.length]).offsetHSL(0, 0, (Math.random() - 0.5) * 0.08);
    bodies.setColorAt(i, col);
    heads.setColorAt(i, col.setHex(SKIN[(i * 7) % SKIN.length]));
    umbrellas.setColorAt(i, col.setHex([0x1a1a1a, 0x8a1a2a, 0x1a3a6a, 0xd8c040, 0x2a5a3a][i % 5]));
    peds.push({
      x: 0, z: 0, dir: 1, speed: 1.3, phase: Math.random() * 10, side: 1, laneT: Math.random(),
      active: false, startle: 0, umbrella: Math.random() < 0.65, height: 0.94 + Math.random() * 0.12,
    });
  }
  bodies.instanceColor.needsUpdate = true;
  heads.instanceColor.needsUpdate = true;
  umbrellas.instanceColor.needsUpdate = true;

  const _m = new THREE.Matrix4();
  const _q = new THREE.Quaternion();
  const _q2 = new THREE.Quaternion();
  const _p = new THREE.Vector3();
  const _s = new THREE.Vector3();
  const _up = new THREE.Vector3(0, 1, 0);
  const _x = new THREE.Vector3(1, 0, 0);

  function place(p, z) {
    const walk = sidewalkAt(z);
    if (!walk) { p.active = false; return; }
    p.side = Math.random() < 0.5 ? -1 : 1;
    p.laneT = Math.random();
    p.x = p.side * (walk.inner + p.laneT * (walk.outer - walk.inner));
    p.z = z;
    p.dir = Math.random() < 0.5 ? -1 : 1;
    p.speed = 1.05 + Math.random() * 0.6;
    p.startle = 0;
    p.active = true;
  }

  return {
    setBudget(profile) {
      budget = Math.min(MAX, { low: 14, medium: 26, high: 40, ultra: 56 }[profile.name] ?? 26);
    },
    setWeather({ umbrellas = false } = {}) { umbrellasOn = umbrellas; },
    reset(playerZ) {
      for (let i = 0; i < MAX; i++) {
        if (i >= budget) { peds[i].active = false; continue; }
        place(peds[i], playerZ - 15 + Math.random() * 150);
      }
    },
    update(dt, { playerZ, playerX = 0, speed = 0 }) {
      let n = 0;
      let u = 0;
      for (let i = 0; i < budget; i++) {
        const p = peds[i];
        if (!p.active || p.z < playerZ - 22 || p.z > playerZ + 175) {
          place(p, playerZ + 70 + Math.random() * 95);
          if (!p.active) continue;
        }
        const walk = sidewalkAt(p.z);
        if (!walk) { p.active = false; continue; }
        // Startle: a car flying past near the curb stops them for a beat
        if (speed > 14 && Math.abs(p.z - playerZ) < 3 && Math.abs(Math.abs(p.x) - Math.abs(playerX)) < 5.5 && p.startle <= 0) p.startle = 1.2;
        const moving = p.startle <= 0;
        if (p.startle > 0) p.startle -= dt;
        if (moving) {
          p.z += p.dir * p.speed * dt;
          p.phase += dt * p.speed * 5.2;
        }
        // keep inside the current sidewalk band (it narrows in the suburbs)
        const targetX = p.side * (walk.inner + p.laneT * (walk.outer - walk.inner));
        p.x += (targetX - p.x) * Math.min(1, dt * 2);
        const yaw = p.startle > 0 ? (p.side > 0 ? -Math.PI / 2 : Math.PI / 2) : (p.dir > 0 ? 0 : Math.PI);
        const s = moving ? Math.sin(p.phase) : 0;
        const bob = moving ? Math.abs(Math.cos(p.phase)) * 0.035 : 0;
        _q.setFromAxisAngle(_up, yaw);
        _s.set(p.height, p.height, p.height);
        _p.set(p.x, bob, p.z);
        _m.compose(_p, _q, _s);
        bodies.setMatrixAt(n, _m);
        heads.setMatrixAt(n, _m);
        for (const [mesh, sign] of [[legsL, 1], [legsR, -1]]) {
          _q2.setFromAxisAngle(_x, s * 0.55 * sign);
          _q2.premultiply(_q);
          _p.set(-sign * 0.1 * p.height, 0.93 * p.height + bob, 0).applyQuaternion(_q).add(new THREE.Vector3(p.x, 0, p.z));
          _m.compose(_p, _q2, _s);
          mesh.setMatrixAt(n, _m);
        }
        if (umbrellasOn && p.umbrella) {
          _p.set(p.x, bob, p.z);
          _q2.setFromAxisAngle(_x, moving ? 0.12 * p.dir : 0).premultiply(_q);
          _m.compose(_p, _q2, _s);
          umbrellas.setMatrixAt(u, _m);
          umbrellas.setColorAt(u, col.setHex([0x1a1a1a, 0x8a1a2a, 0x1a3a6a, 0xd8c040, 0x2a5a3a][i % 5]));
          u++;
        }
        n++;
      }
      bodies.count = n;
      heads.count = n;
      legsL.count = n;
      legsR.count = n;
      umbrellas.count = u;
      bodies.instanceMatrix.needsUpdate = true;
      heads.instanceMatrix.needsUpdate = true;
      legsL.instanceMatrix.needsUpdate = true;
      legsR.instanceMatrix.needsUpdate = true;
      if (u) { umbrellas.instanceMatrix.needsUpdate = true; umbrellas.instanceColor.needsUpdate = true; }
    },
    get count() { return bodies.count; },
  };
}
