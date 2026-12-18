/**
 * Getaway crew — articulated low-poly robbers (≈1.75 m) with a procedural run / idle cycle.
 * Joint hierarchy: root → hips → spine → (neck → head), (shoulder → upperArm → elbow → forearm),
 * hips → (thigh → knee → shin → foot). Lit PBR materials so they sit in the HD scene.
 *
 * API (unchanged): makeCrewMember(opts), makeLootBag(color), animateCrew(mesh, t, mode, intensity),
 * crewSeatWorld(parkX, parkZ, index).
 */
import * as THREE from "three";
import { pbr } from "./gfx/materials.js?v=200";

const SKIN = [0xc68a62, 0x8d5a3b, 0xe0b090, 0x5a3a28];

function limb(radius, length, mat) {
  const g = new THREE.CapsuleGeometry(radius, Math.max(0.01, length - radius * 2), 3, 8);
  g.translate(0, -length / 2, 0); // hang from the joint
  const m = new THREE.Mesh(g, mat);
  m.castShadow = true;
  return m;
}

function joint(name, x, y, z) {
  const j = new THREE.Group();
  j.name = name;
  j.position.set(x, y, z);
  return j;
}

/**
 * @param {{ coat?: number, bag?: number, hat?: number, skin?: number, seed?: number }} [opts]
 * @returns {THREE.Group}
 */
export function makeCrewMember(opts = {}) {
  const seed = opts.seed ?? Math.floor(Math.random() * 1000);
  const coatCol = opts.coat ?? 0x15171c;
  const coat = pbr(coatCol === 0x000000 ? 0x15171c : coatCol, { roughness: 0.8 });
  const pants = pbr(0x1d2230, { roughness: 0.85 });
  const glove = pbr(0x0c0c0e, { roughness: 0.6 });
  const shoe = pbr(0x101012, { roughness: 0.5 });
  const mask = pbr(0x0e0f12, { roughness: 0.9 });
  const skin = pbr(opts.skin ?? SKIN[seed % SKIN.length], { roughness: 0.65 });
  const hatMat = pbr(opts.hat ?? 0x8a1020, { roughness: 0.7 });

  const root = new THREE.Group();
  root.name = "crew";

  const hips = joint("hips", 0, 0.95, 0);
  root.add(hips);
  const pelvis = new THREE.Mesh(new THREE.CapsuleGeometry(0.15, 0.12, 3, 8), pants);
  pelvis.rotation.z = Math.PI / 2;
  pelvis.castShadow = true;
  hips.add(pelvis);

  const spine = joint("spine", 0, 0.05, 0);
  hips.add(spine);
  const torso = new THREE.Mesh(new THREE.CapsuleGeometry(0.19, 0.34, 4, 10), coat);
  torso.position.y = 0.3;
  torso.scale.set(1, 1, 0.72);
  torso.castShadow = true;
  spine.add(torso);
  // Coat skirt (long getaway coat)
  const skirtMat = pbr(coatCol === 0x000000 ? 0x15171c : coatCol, { roughness: 0.8, key: "skirt" });
  skirtMat.side = THREE.DoubleSide;
  const skirt = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.25, 0.42, 10, 1, true), skirtMat);
  skirt.position.y = -0.05;
  skirt.scale.set(1, 1, 0.75);
  spine.add(skirt);

  const neck = joint("neck", 0, 0.6, 0);
  spine.add(neck);
  const head = new THREE.Group();
  head.position.y = 0.14;
  neck.add(head);
  const skull = new THREE.Mesh(new THREE.SphereGeometry(0.12, 12, 10), mask);
  skull.scale.set(1, 1.12, 1.05);
  skull.castShadow = true;
  head.add(skull);
  // Eye slit showing skin
  const eyes = new THREE.Mesh(new THREE.BoxGeometry(0.15, 0.035, 0.04), skin);
  eyes.position.set(0, 0.02, 0.105);
  head.add(eyes);
  // Beanie
  const beanie = new THREE.Mesh(new THREE.SphereGeometry(0.127, 12, 6, 0, Math.PI * 2, 0, Math.PI * 0.55), hatMat);
  beanie.position.y = 0.03;
  head.add(beanie);

  const arms = [];
  for (const side of [-1, 1]) {
    const shoulder = joint(side < 0 ? "shoulderL" : "shoulderR", side * 0.25, 0.5, 0);
    spine.add(shoulder);
    const upper = limb(0.065, 0.32, coat);
    shoulder.add(upper);
    const elbow = joint("elbow", 0, -0.32, 0);
    shoulder.add(elbow);
    const fore = limb(0.055, 0.3, coat);
    elbow.add(fore);
    const hand = new THREE.Mesh(new THREE.SphereGeometry(0.055, 8, 6), glove);
    hand.position.y = -0.32;
    elbow.add(hand);
    arms.push({ shoulder, elbow, hand, side });
  }

  const legs = [];
  for (const side of [-1, 1]) {
    const hip = joint(side < 0 ? "hipL" : "hipR", side * 0.1, -0.02, 0);
    hips.add(hip);
    const thigh = limb(0.08, 0.45, pants);
    hip.add(thigh);
    const knee = joint("knee", 0, -0.45, 0);
    hip.add(knee);
    const shin = limb(0.07, 0.43, pants);
    knee.add(shin);
    const foot = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.07, 0.24), shoe);
    foot.position.set(0, -0.45, 0.05);
    foot.castShadow = true;
    knee.add(foot);
    legs.push({ hip, knee, side });
  }

  // Duffel bag of cash in the right hand
  const bagMat = pbr(opts.bag ?? 0x2a3a24, { roughness: 0.75 });
  const bag = new THREE.Group();
  bag.name = "cashBag";
  const duffel = new THREE.Mesh(new THREE.CapsuleGeometry(0.12, 0.3, 4, 10), bagMat);
  duffel.rotation.z = Math.PI / 2;
  duffel.castShadow = true;
  bag.add(duffel);
  const strap = new THREE.Mesh(new THREE.TorusGeometry(0.1, 0.012, 4, 12, Math.PI), glove);
  strap.position.y = 0.1;
  bag.add(strap);
  const dollar = new THREE.Mesh(new THREE.CircleGeometry(0.06, 12), pbr(0x3aa860, { roughness: 0.5 }));
  dollar.position.set(0, 0, 0.125);
  bag.add(dollar);
  bag.position.set(0, -0.48, 0.02);
  arms[1].elbow.add(bag);

  root.userData.crew = true;
  root.userData.rig = { hips, spine, neck, head, arms, legs, bag };
  root.userData.cashBag = bag;
  root.userData.phase = (seed % 17) * 0.37;
  return root;
}

/** Dropped loot prop near the bank doors (idle / boarding accent). */
export function makeLootBag(color = 0x2a3a24) {
  const g = new THREE.Group();
  g.name = "lootBag";
  const body = new THREE.Mesh(new THREE.CapsuleGeometry(0.15, 0.36, 4, 10), pbr(color === 0xffec27 ? 0x2a3a24 : color, { roughness: 0.75 }));
  body.rotation.z = Math.PI / 2;
  body.position.y = 0.15;
  body.castShadow = true;
  g.add(body);
  // Loose bills spilling out
  const bill = pbr(0x5fbf6a, { roughness: 0.6 });
  for (let i = 0; i < 5; i++) {
    const b = new THREE.Mesh(new THREE.BoxGeometry(0.15, 0.005, 0.07), bill);
    b.position.set(0.25 + Math.random() * 0.25, 0.01 + i * 0.004, (Math.random() - 0.5) * 0.3);
    b.rotation.y = Math.random() * 3;
    g.add(b);
  }
  return g;
}

/**
 * Procedural run cycle / idle on a crew rig.
 * @param {THREE.Object3D} mesh
 * @param {number} t seconds (phase clock)
 * @param {"idle"|"run"} mode
 * @param {number} [intensity]
 */
export function animateCrew(mesh, t, mode, intensity = 1) {
  const r = mesh.userData.rig;
  if (!r) return;
  const p = t + (mesh.userData.phase || 0);
  if (mode === "run") {
    const f = 9.5; // stride frequency (rad/s on the phase clock)
    const s = Math.sin(p * f);
    const c = Math.cos(p * f);
    const k = intensity;
    r.hips.position.y = 0.95 + Math.abs(c) * 0.06 * k - 0.04 * k;
    r.spine.rotation.x = 0.28 * k; // lean into the sprint
    r.spine.rotation.y = s * 0.18 * k;
    r.neck.rotation.x = -0.2 * k;
    for (const leg of r.legs) {
      const ph = leg.side < 0 ? s : -s;
      leg.hip.rotation.x = -ph * 0.75 * k;
      // knee bends hard on the back-swing, straightens on contact
      leg.knee.rotation.x = Math.max(0, (leg.side < 0 ? -c : c) * 1.1 + 0.35) * k;
    }
    for (const arm of r.arms) {
      const ph = arm.side < 0 ? -s : s;
      const carrying = arm.side > 0;
      arm.shoulder.rotation.x = -ph * (carrying ? 0.35 : 0.9) * k;
      arm.shoulder.rotation.z = arm.side * 0.12;
      arm.elbow.rotation.x = -(carrying ? 0.35 : 1.2) * k;
    }
    r.bag.rotation.z = Math.sin(p * f * 0.5) * 0.35 * k;
    r.bag.rotation.x = c * 0.25 * k;
  } else {
    // Nervous idle: breathing, weight shifts, glancing up and down the street
    const br = Math.sin(p * 2.1);
    r.hips.position.y = 0.95 + br * 0.006;
    r.hips.rotation.z = Math.sin(p * 0.7) * 0.04;
    r.spine.rotation.x = 0.04 + br * 0.015;
    r.spine.rotation.y = 0;
    r.neck.rotation.y = Math.sin(p * 0.9) * 0.6 + Math.sin(p * 2.7) * 0.1;
    r.neck.rotation.x = 0.05;
    for (const leg of r.legs) {
      leg.hip.rotation.x = 0;
      leg.knee.rotation.x = 0.06 + (leg.side < 0 ? Math.max(0, Math.sin(p * 0.7)) : 0) * 0.12;
    }
    for (const arm of r.arms) {
      arm.shoulder.rotation.x = arm.side > 0 ? 0.05 : Math.sin(p * 1.3) * 0.06;
      arm.shoulder.rotation.z = arm.side * 0.1;
      arm.elbow.rotation.x = arm.side > 0 ? -0.15 : -0.25 + Math.sin(p * 2.3) * 0.08;
    }
    r.bag.rotation.z = Math.sin(p * 1.6) * 0.06;
    r.bag.rotation.x = 0;
  }
}

/**
 * World-space passenger seat targets — street-side so the menu cam reads the dive-in.
 * @param {number} parkX
 * @param {number} parkZ
 * @param {number} index
 */
export function crewSeatWorld(parkX, parkZ, index) {
  const side = index === 0 ? 0.42 : 0.18;
  return { x: parkX + side, y: 0, z: parkZ + (index === 0 ? 0.3 : -0.12) };
}
