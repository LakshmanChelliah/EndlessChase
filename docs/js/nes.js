/**
 * World builder — HD PBR road tiles, districts, props, signals, gas stations, highway
 * structures and atmosphere hooks. (File keeps its historical name so imports stay stable.)
 *
 * Contract with game.js (unchanged from the NES version):
 *   makeSegment(tex, biome, opts) → THREE.Group with userData {
 *     biome, intersection, turnOffer, onRamp, gasStation, gasSide, transition,
 *     lightGroup (named bulbs + *Glow), gasGroup, gantryGroup, lightState, lightTimer,
 *     resolved, turnResolved, gasResolved, turnLeftBiome, turnRightBiome, layoutWidth,
 *     baseWidth, roadMesh, tapered, usableLanes, adoptBiome, layoutBiome, closedLaneXs,
 *     transitionPhase }
 *   Direct children flagged isLaneMark / isCurb are toggled by the taper code.
 *
 * Draw calls: every static direct child that shares a material is merged per segment
 * (materials.mergeStatic), so a full city tile is ~20–30 draw calls instead of ~100.
 */
import * as THREE from "three";
import { SEG_LEN, NES, layoutFor } from "./constants.js?v=37";
import { pickTurnBiomes } from "./worldgen.js?v=25";
import { getTextures } from "./gfx/textures.js?v=1";
import {
  pbr, glow, glowSprite, asphaltMat, sidewalkMat, plazaMat, curbMat, grassMat, roofMat, paintMat,
  facadeMat, storefrontMat, decalMat, facadeBoxGeometry, tiledPlaneGeometry, mergeStatic, shared,
} from "./gfx/materials.js?v=1";

// ------------------------------------------------------------------ palette
const C = {
  paintWhite: 0xc4c4bc,
  paintYellow: 0xf2c230,
  metal: 0x6a6e76,
  darkMetal: 0x2a2d33,
  pole: 0x3b3f46,
  concrete: 0x8c8a86,
  barrier: 0xa8a6a0,
  signGreen: 0x0d5a32,
  wood: 0x6b4a30,
  leaf: 0x2f5a2a,
  leafDark: 0x23461f,
  trunk: 0x4a3524,
  lampWarm: 0xffc070,
  lampCool: 0xdfe9ff,
  sodium: 0xffa040,
  water: 0x0a1822,
};

/** Legacy texture atlas. World surfaces now come from gfx/textures; this keeps the API. */
export function createTextures() {
  const t = getTextures();
  return { hd: t };
}

/** Kept for API compatibility (crew / bank / menu props). Lit, cached. */
export function basic(_map, color = 0xffffff) {
  return pbr(color, { roughness: 0.7 });
}
export function basicColor(color) {
  return pbr(color, { roughness: 0.7 });
}

/** Seeded PRNG for prop placement. */
function makeRnd(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let r = Math.imul(s ^ (s >>> 15), 1 | s);
    r = (r + Math.imul(r ^ (r >>> 7), 61 | r)) ^ r;
    return ((r ^ (r >>> 14)) >>> 0) / 4294967296;
  };
}

function box(w, h, d, mat, x, y, z, { shadow = true } = {}) {
  const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
  m.position.set(x, y, z);
  m.castShadow = shadow;
  m.receiveShadow = true;
  return m;
}
function cyl(rt, rb, h, mat, x, y, z, seg = 10) {
  const m = new THREE.Mesh(new THREE.CylinderGeometry(rt, rb, h, seg), mat);
  m.position.set(x, y, z);
  m.castShadow = true;
  m.receiveShadow = true;
  return m;
}
function ground(w, l, mat, x, y, z, tile = 4) {
  const m = new THREE.Mesh(tiledPlaneGeometry(w, l, tile), mat);
  m.rotation.x = -Math.PI / 2;
  m.position.set(x, y, z);
  m.receiveShadow = true;
  return m;
}
function decal(w, l, mat, x, z, y = 0.03, rotY = 0) {
  const g = new THREE.PlaneGeometry(w, l);
  g.rotateX(-Math.PI / 2);
  if (rotY) g.rotateY(rotY);
  const m = new THREE.Mesh(g, mat);
  m.position.set(x, y, z);
  m.renderOrder = 2;
  return m;
}

// ------------------------------------------------------------------ districts
/** City district looks. Chosen per pooled tile; game.js picks pools by district stretch. */
export const DISTRICTS = ["downtown", "midtown", "industrial", "waterfront"];
const DISTRICT_LOOK = {
  downtown: { facades: ["glass", "dark", "glass", "concrete"], hMin: 14, hSpan: 22, podium: 0.85, neon: 0.55, skyline: 1.0, lamp: C.lampCool, trees: 0.15 },
  midtown: { facades: ["brick", "concrete", "brick", "dark"], hMin: 7, hSpan: 10, podium: 0.95, neon: 0.45, skyline: 0.6, lamp: C.lampWarm, trees: 0.35 },
  industrial: { facades: ["concrete", "concrete", "brick"], hMin: 4, hSpan: 5, podium: 0.0, neon: 0.1, skyline: 0.35, lamp: C.sodium, trees: 0.05, warehouse: true },
  waterfront: { facades: ["glass", "concrete", "brick"], hMin: 6, hSpan: 14, podium: 0.8, neon: 0.35, skyline: 0.9, lamp: C.lampWarm, trees: 0.4, water: true },
};

/** Which district a stretch of the city belongs to (long, seeded runs of ~12–20 tiles). */
export function districtFor(spawnIndex, seed = 1) {
  const block = Math.floor(spawnIndex / 16);
  const r = makeRnd((block * 2654435761) ^ (seed * 97));
  r();
  if (block === 0) return "midtown";
  return DISTRICTS[(r() * DISTRICTS.length) | 0];
}

// ------------------------------------------------------------------ props
/** Street light: pole + arm + glowing head + halo + road light pool + wet streak. */
function addStreetLight(root, x, z, side, color, { arm = 2.2, height = 6.2, pools = true } = {}) {
  const poleMat = pbr(C.pole, { roughness: 0.45, metalness: 0.7 });
  root.add(cyl(0.09, 0.12, height, poleMat, x, height / 2, z, 8));
  const armM = box(arm, 0.08, 0.08, poleMat, x - side * arm / 2, height - 0.1, z);
  root.add(armM);
  const hx = x - side * (arm - 0.15);
  const head = box(0.55, 0.12, 0.3, glow(color, 4.0, { night: true, key: "lamphead" }), hx, height - 0.22, z, { shadow: false });
  root.add(head);
  const halo = new THREE.Sprite(glowSprite(color, 0.85));
  halo.position.set(hx, height - 0.35, z);
  halo.scale.set(1.7, 1.7, 1);
  halo.userData.keep = true;
  root.add(halo);
  if (pools) {
    root.add(decal(6.5, 6.5, decalMat("pool", color, 0.22), hx, z, 0.028));
    // Wet-road reflection: a long streak from the lamp foot toward the chase camera
    root.add(decal(0.9, 9, decalMat("streak", color, 0.55), hx, z - 4.6, 0.031));
  }
}

function addTree(root, x, z, rnd, scale = 1) {
  const s = scale * (0.85 + rnd() * 0.4);
  root.add(cyl(0.12 * s, 0.18 * s, 2.2 * s, pbr(C.trunk, { roughness: 0.9 }), x, 1.1 * s, z, 6));
  const leaf = pbr(rnd() < 0.5 ? C.leaf : C.leafDark, { roughness: 0.85, snow: 1 });
  for (let i = 0; i < 3; i++) {
    const r = (0.9 + rnd() * 0.5) * s;
    const m = new THREE.Mesh(new THREE.IcosahedronGeometry(r, 0), leaf);
    m.position.set(x + (rnd() - 0.5) * 0.8 * s, (2.4 + rnd() * 0.9) * s, z + (rnd() - 0.5) * 0.8 * s);
    m.rotation.set(rnd() * 3, rnd() * 3, 0);
    m.castShadow = true;
    m.receiveShadow = true;
    root.add(m);
  }
}

/** Vertical neon blade sign using one cell of the sign atlas. */
function addBladeSign(root, x, y, z, side, rnd) {
  const sig = getTextures().signs;
  const cell = (rnd() * sig.count) | 0;
  const g = new THREE.PlaneGeometry(0.9, 3.6);
  const uv = g.attributes.uv;
  for (let i = 0; i < uv.count; i++) uv.setX(i, (cell + uv.getX(i)) / sig.count);
  g.rotateY(side > 0 ? -Math.PI / 2 : Math.PI / 2);
  // Double-sided read from the road: the sign sticks out perpendicular to the facade
  g.rotateY(Math.PI / 2);
  const mat = shared("neonSign", () => {
    const m = new THREE.MeshBasicMaterial({ map: sig.map, color: new THREE.Color(2.6, 2.6, 2.6), transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide });
    m.userData.nightBase = m.color.clone();
    return m;
  });
  const m = new THREE.Mesh(g, mat);
  m.position.set(x, y, z);
  m.renderOrder = 3;
  root.add(m);
  root.add(box(0.12, 3.8, 0.12, pbr(C.darkMetal, { metalness: 0.6, roughness: 0.4 }), x, y, z + 0.5, { shadow: false }));
}

/**
 * One city building: storefront podium + facade tower + parapet + rooftop clutter
 * (+ optional neon blade sign). x is the street-facing centre line.
 */
function addBuilding(root, side, x, z, w, d, h, kind, rnd, look) {
  const T = getTextures();
  const podH = look.podium && rnd() < look.podium ? 4 : 0;
  if (podH) {
    const sf = T.storefront;
    const g = facadeBoxGeometry(d, podH, w, sf.tileW, sf.tileH, Math.floor(rnd() * 8) / 8, 0);
    const pod = new THREE.Mesh(g, storefrontMat());
    pod.position.set(x, podH / 2, z);
    pod.castShadow = true;
    pod.receiveShadow = true;
    root.add(pod);
    // Awning
    if (rnd() < 0.5) {
      const awn = box(0.9, 0.08, w * 0.8, pbr([0x8a1c2c, 0x1c4a6a, 0x2a2a2a, 0x6a4a1c][(rnd() * 4) | 0], { roughness: 0.8 }), x - side * (d / 2 + 0.45), 3.2, z);
      awn.rotation.z = side * 0.18;
      root.add(awn);
    }
  }
  const towerH = Math.max(2, h - podH);
  const ft = T.facades[kind];
  const uOff = Math.floor(rnd() * ft.cols) / ft.cols * 3;
  const vOff = Math.floor(rnd() * ft.rows) / ft.rows * 2;
  const tg = facadeBoxGeometry(d, towerH, w, ft.tileW, ft.tileH, uOff, vOff);
  const tower = new THREE.Mesh(tg, facadeMat(kind));
  tower.position.set(x + side * (podH ? 0.25 : 0), podH + towerH / 2, z);
  tower.castShadow = true;
  tower.receiveShadow = true;
  root.add(tower);
  // Parapet + roof
  const roofY = podH + towerH;
  root.add(box(d + 0.3, 0.45, w + 0.3, roofMat(), tower.position.x, roofY + 0.2, z));
  if (rnd() < 0.6) root.add(box(1.4, 0.9, 1.2, pbr(0x7a7c80, { roughness: 0.6, metalness: 0.4 }), tower.position.x + (rnd() - 0.5) * d * 0.5, roofY + 0.85, z + (rnd() - 0.5) * w * 0.5));
  if (h > 16 && rnd() < 0.5) {
    // Aircraft warning beacon on tall towers
    const b = box(0.25, 0.25, 0.25, glow(0xff2030, 6, { night: true, key: "beacon" }), tower.position.x, roofY + 1.6, z, { shadow: false });
    root.add(b);
    root.add(cyl(0.05, 0.05, 1.5, pbr(C.darkMetal), tower.position.x, roofY + 0.9, z, 5));
  } else if (h < 14 && rnd() < 0.35 && kind !== "glass") {
    // Water tank
    root.add(cyl(0.9, 0.9, 1.6, pbr(C.wood, { roughness: 0.9 }), tower.position.x, roofY + 1.6, z, 10));
  }
  if (look.neon && rnd() < look.neon && h > 6) {
    addBladeSign(root, x - side * (d / 2 + 0.55), Math.min(h - 2, 6 + rnd() * 3), z + (rnd() - 0.5) * (w * 0.5), side, rnd);
  }
}

function addWarehouse(root, side, x, z, w, d, rnd) {
  const h = 5 + rnd() * 3;
  const ft = getTextures().facades.concrete;
  const g = facadeBoxGeometry(d, h, w, ft.tileW * 1.6, ft.tileH * 1.6, rnd(), 0);
  const m = new THREE.Mesh(g, facadeMat("concrete"));
  m.position.set(x, h / 2, z);
  m.castShadow = true;
  m.receiveShadow = true;
  root.add(m);
  root.add(box(d + 0.4, 0.3, w + 0.4, pbr(0x5a5d62, { metalness: 0.5, roughness: 0.5 }), x, h + 0.15, z));
  // Loading door + sodium security lamp
  root.add(box(0.1, 3, Math.min(4, w * 0.5), pbr(0x9a8a40, { roughness: 0.5, metalness: 0.4 }), x - side * (d / 2 + 0.05), 1.5, z));
  root.add(box(0.3, 0.2, 0.3, glow(C.sodium, 5, { night: true, key: "seclamp" }), x - side * (d / 2 + 0.2), 3.6, z, { shadow: false }));
}

/** Distant skyline cards — huge, cheap, give depth and night window glow behind the street. */
function addSkyline(root, side, half, rnd, density = 1) {
  const kinds = ["glass", "dark", "concrete"];
  const n = density > 0.8 ? 2 : 1;
  for (let i = 0; i < n; i++) {
    if (rnd() > density) continue;
    const kind = kinds[(rnd() * kinds.length) | 0];
    const ft = getTextures().facades[kind];
    const h = 22 + rnd() * 45 * density;
    const w = 7 + rnd() * 8;
    const d = 7 + rnd() * 6;
    const x = side * (half + 26 + rnd() * 22);
    const z = (rnd() - 0.5) * SEG_LEN;
    const g = facadeBoxGeometry(d, h, w, ft.tileW, ft.tileH, rnd() * 3, rnd() * 2);
    const m = new THREE.Mesh(g, facadeMat(kind));
    m.position.set(x, h / 2, z);
    m.castShadow = false;
    root.add(m);
    if (rnd() < 0.5) root.add(box(0.4, 0.4, 0.4, glow(0xff2030, 6, { night: true, key: "beacon" }), x, h + 0.6, z, { shadow: false }));
  }
}

// ------------------------------------------------------------------ road paint
function addLaneMarkings(root, layout, biome, { intersection = false } = {}) {
  const half = layout.width / 2;
  const gap = intersection ? CROSS_GAP : 0;
  const markLen = intersection ? SEG_LEN / 2 - gap : SEG_LEN;
  const markCenters = intersection ? [-(gap + markLen / 2), gap + markLen / 2] : [0];
  const white = paintMat(C.paintWhite);
  const yellow = paintMat(C.paintYellow);
  const dash = (x, z, len = 2.4, w = 0.15) => {
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, 0.02, len), white);
    m.position.set(x, 0.022, z);
    m.receiveShadow = true;
    m.userData.isLaneMark = true;
    root.add(m);
  };
  const solid = (x, zc, len, mat = white, w = 0.15) => {
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, 0.02, Math.max(0.5, len)), mat);
    m.position.set(x, 0.022, zc);
    m.receiveShadow = true;
    m.userData.isLaneMark = true;
    root.add(m);
  };
  if (biome === "highway") {
    // Dashed separators between every lane, solid edge lines (shoulder)
    for (let i = 0; i < layout.count - 1; i++) {
      const mx = (layout.xs[i] + layout.xs[i + 1]) / 2;
      for (const zc of markCenters) {
        for (let z = zc - markLen / 2 + 1.5; z < zc + markLen / 2; z += 6) dash(mx, z, 3.0);
      }
    }
    for (const zc of markCenters) {
      solid(-(half - 0.45), zc, markLen, white, 0.2);
      solid(half - 0.45, zc, markLen, white, 0.2);
    }
  } else {
    for (const zc of markCenters) {
      for (const ox of [-0.16, 0.16]) solid(ox, zc, markLen - 1, yellow, 0.12);
    }
    if (biome === "city") {
      for (const x of [-4.0, 4.0]) {
        for (const zc of markCenters) {
          for (let z = zc - markLen / 2 + 2; z < zc + markLen / 2; z += 4.5) dash(x, z, 2.2);
        }
      }
    }
    for (const zc of markCenters) {
      solid(-(half - 0.35), zc, markLen, white, 0.12);
      solid(half - 0.35, zc, markLen, white, 0.12);
    }
  }
  // Curbs (kept unmerged: taper code repositions / hides them)
  for (const x of [-(half + 0.2), half + 0.2]) {
    for (const zc of markCenters) {
      const c = new THREE.Mesh(new THREE.BoxGeometry(0.4, 0.22, markLen), curbMat());
      c.position.set(x, 0.11, zc);
      c.castShadow = false;
      c.receiveShadow = true;
      c.userData.isCurb = true;
      c.userData.curbSide = Math.sign(x);
      root.add(c);
    }
  }
}

/** Fork / exit visuals: side-road stubs with chevrons + a roadside direction sign. */
function addTurnOfferVisuals(root, layout, biome, leftLabel = "", rightLabel = "") {
  const half = layout.width / 2;
  for (const side of [-1, 1]) {
    root.add(ground(8, 9, asphaltMat(), side * (half + 4), 0.012, 0, 8));
    for (let i = 0; i < 4; i++) {
      const chev = new THREE.Mesh(new THREE.BoxGeometry(0.55, 0.02, 1.3), paintMat(C.paintYellow));
      chev.position.set(side * (half - 1.0 - i * 0.45), 0.024, -3 + i * 1.6);
      chev.rotation.y = side * 0.35;
      chev.userData.isLaneMark = true;
      root.add(chev);
    }
  }
  // Overhead direction board — per-tile canvas so labels follow the fork picked at spawn time
  const sign = makeDirectionSign(leftLabel, rightLabel, biome);
  const board = new THREE.Mesh(new THREE.PlaneGeometry(6.4, 1.6), new THREE.MeshStandardMaterial({
    map: sign.tex, emissiveMap: sign.tex, emissive: 0xffffff, emissiveIntensity: 0.6, roughness: 0.5,
  }));
  board.name = "turnSign";
  board.rotation.y = Math.PI;
  board.position.set(0, 6.1, 4);
  board.userData.sign = sign;
  root.add(board);
  root.add(box(half * 2 + 1, 0.25, 0.25, pbr(C.metal, { metalness: 0.7, roughness: 0.4 }), 0, 6.9, 4.1, { shadow: false }));
  for (const side of [-1, 1]) root.add(cyl(0.16, 0.18, 7, pbr(C.metal, { metalness: 0.7, roughness: 0.4 }), side * (half + 0.6), 3.5, 4.1, 8));
}

/** Repaint a fork tile's overhead sign (called when the pooled tile is re-used). */
export function setTurnSignLabels(seg, leftBiome, rightBiome) {
  const board = seg.getObjectByName("turnSign");
  if (!board) return;
  const s = board.userData.sign;
  paintDirectionSign(s.ctx, labelFor(leftBiome), labelFor(rightBiome), seg.userData.biome);
  s.tex.needsUpdate = true;
}

function paintDirectionSign(ctx, left, right, biome) {
  const hwyBoard = biome === "highway";
  ctx.fillStyle = hwyBoard ? "#0d5a32" : "#123a6a";
  ctx.fillRect(0, 0, 512, 128);
  ctx.strokeStyle = "#f2f2f2";
  ctx.lineWidth = 5;
  ctx.strokeRect(6, 6, 500, 116);
  ctx.fillStyle = "#f2f2f2";
  ctx.font = "bold 42px Rajdhani, Orbitron, Arial, sans-serif";
  ctx.textBaseline = "middle";
  ctx.textAlign = "left";
  // Plane is yawed π to face the chase cam; canvas left lands on screen left (= swipe left)
  ctx.fillText(`← ${left || ""}`, 24, 66);
  ctx.textAlign = "right";
  ctx.fillText(`${right || ""} →`, 488, 66);
}

function makeDirectionSign(left, right, biome) {
  const c = document.createElement("canvas");
  c.width = 512;
  c.height = 128;
  const ctx = c.getContext("2d");
  paintDirectionSign(ctx, left, right, biome);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return { ctx, tex };
}

/** Cross-street gap half-length (local Z) — no buildings through the junction. */
const CROSS_GAP = 5;

function addStopBar(root, len, x, z, alongX) {
  const bar = new THREE.Mesh(new THREE.BoxGeometry(alongX ? 0.4 : len, 0.02, alongX ? len : 0.4), paintMat(C.paintWhite));
  bar.position.set(x, 0.024, z);
  root.add(bar);
}
function addMainZebra(root, roadWidth, z) {
  const count = Math.max(5, Math.floor(roadWidth / 1.1));
  for (let i = 0; i < count; i++) {
    const s = new THREE.Mesh(new THREE.BoxGeometry(0.55, 0.02, 2.0), paintMat(C.paintWhite));
    s.position.set(-roadWidth / 2 + 0.8 + i * 0.85, 0.024, z);
    root.add(s);
  }
}
function addCrossZebra(root, armW, x) {
  const count = Math.max(5, Math.floor(armW / 1.2));
  for (let i = 0; i < count; i++) {
    const s = new THREE.Mesh(new THREE.BoxGeometry(1.8, 0.02, 0.5), paintMat(C.paintWhite));
    s.position.set(x, 0.024, -armW / 2 + 0.9 + i * 0.78);
    root.add(s);
  }
}

function addCrossStreet(root, half, width, biome = "city") {
  const fourLane = biome === "city";
  const armLen = 22;
  const armW = fourLane ? Math.max(12, width * 0.85) : Math.max(8, width * 0.75);
  const armHalf = armW / 2;
  for (const side of [-1, 1]) {
    const xMid = side * (half + armLen / 2);
    root.add(ground(armLen, armW, asphaltMat(), xMid, 0.011, 0, 8));
    for (const zSide of [-1, 1]) root.add(ground(armLen, 2.4, sidewalkMat(), xMid, 0.03, zSide * (armHalf + 1.2), 3));
    for (const oz of [-0.16, 0.16]) {
      const line = new THREE.Mesh(new THREE.BoxGeometry(armLen - 1, 0.02, 0.12), paintMat(C.paintYellow));
      line.position.set(xMid, 0.022, oz);
      root.add(line);
    }
    if (fourLane) {
      for (const oz of [-armHalf / 2, armHalf / 2]) {
        for (let xi = 0; xi < 5; xi++) {
          const d = new THREE.Mesh(new THREE.BoxGeometry(2.2, 0.02, 0.15), paintMat(C.paintWhite));
          d.position.set(xMid - armLen / 2 + 2 + xi * 4.5, 0.022, oz);
          root.add(d);
        }
      }
    }
  }
  addStopBar(root, width - 1.2, 0, -(armHalf + 0.6), false);
  addStopBar(root, width - 1.2, 0, armHalf + 0.6, false);
  addMainZebra(root, width - 1.5, -(armHalf - 1.05));
  addMainZebra(root, width - 1.5, armHalf - 1.05);
  for (const side of [-1, 1]) {
    addStopBar(root, armW - 1.0, side * (half + 0.5), 0, true);
    addCrossZebra(root, armW, side * (half + 1.7));
  }
}

/** Modern mast-arm signal: pole on the right curb, arm over the road, two heads facing traffic. */
function makeSignalHead(x, y, z) {
  const head = new THREE.Group();
  const housingMat = pbr(0x16181c, { roughness: 0.5, metalness: 0.3 });
  const housing = box(0.62, 1.75, 0.45, housingMat, x, y, z, { shadow: true });
  head.add(housing);
  // Backplate with reflective border
  head.add(box(1.0, 2.1, 0.06, pbr(0x0c0d10, { roughness: 0.6 }), x, y, z + 0.25, { shadow: false }));
  const mk = (name, yy) => {
    const bulb = new THREE.Mesh(new THREE.CircleGeometry(0.22, 16), new THREE.MeshBasicMaterial({ color: 0x15161a }));
    bulb.rotation.y = Math.PI; // face the approaching player (−Z)
    bulb.position.set(x, yy, z - 0.235);
    bulb.name = name;
    const g = new THREE.Mesh(
      new THREE.PlaneGeometry(1.6, 1.6),
      new THREE.MeshBasicMaterial({ map: getTextures().glow, color: 0xffffff, transparent: true, opacity: 0, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide })
    );
    g.position.set(x, yy, z - 0.3);
    g.name = name + "Glow";
    head.add(bulb, g);
  };
  mk("bulbRed", y + 0.55);
  mk("bulbYellow", y);
  mk("bulbGreen", y - 0.55);
  return head;
}

function addThreeLampSignal(root, half) {
  const lightGroup = new THREE.Group();
  const poleMat = pbr(C.pole, { roughness: 0.45, metalness: 0.7 });
  const px = half + 0.9;
  const pz = -7.5;
  lightGroup.add(cyl(0.16, 0.2, 7.2, poleMat, px, 3.6, pz, 10));
  lightGroup.add(box(half * 1.75, 0.2, 0.2, poleMat, px - half * 0.875, 6.8, pz));
  const a = makeSignalHead(half * 0.45, 6.0, pz);
  const b = makeSignalHead(-half * 0.25, 6.0, pz);
  b.traverse((o) => {
    if (!o.name) return;
    if (o.name === "bulbRed") o.name = "bulbRedB";
    else if (o.name === "bulbYellow") o.name = "bulbYellowB";
    else if (o.name === "bulbGreen") o.name = "bulbGreenB";
    else if (o.name === "bulbRedGlow") o.name = "bulbRedBGlow";
    else if (o.name === "bulbYellowGlow") o.name = "bulbYellowBGlow";
    else if (o.name === "bulbGreenGlow") o.name = "bulbGreenBGlow";
  });
  // Pedestrian-height head on the pole too
  lightGroup.add(a, b);
  // Signal light pool on the road (colour set by updateLightVisual)
  const pool = new THREE.Mesh(
    (() => { const g = new THREE.PlaneGeometry(9, 9); g.rotateX(-Math.PI / 2); return g; })(),
    new THREE.MeshBasicMaterial({ map: getTextures().pool, color: 0x00ff66, transparent: true, opacity: 0.0, depthWrite: false, blending: THREE.AdditiveBlending })
  );
  pool.position.set(half * 0.1, 0.03, pz - 3);
  pool.name = "signalPool";
  pool.renderOrder = 2;
  lightGroup.add(pool);
  root.add(lightGroup);
  return lightGroup;
}

// ------------------------------------------------------------------ gas station
function makeGasTextTexture() {
  const w = 256;
  const h = 96;
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d");
  ctx.clearRect(0, 0, w, h);
  ctx.font = "900 72px Orbitron, Rajdhani, Arial Black, sans-serif";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.shadowColor = "#ffffff";
  ctx.shadowBlur = 10;
  ctx.fillStyle = "#ffffff";
  ctx.fillText("GAS", w / 2, h / 2 + 4);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}
let _gasTex = null;

const GAS_LETTER_INTENSITY = 3.2;

function addGasSignLetters(parent, x, y, z) {
  const letterRoot = new THREE.Group();
  letterRoot.name = "gasSignLetters";
  letterRoot.position.set(x, y, z);
  letterRoot.rotation.y = Math.PI;
  if (!_gasTex) _gasTex = makeGasTextTexture();
  const plate = new THREE.Mesh(
    new THREE.PlaneGeometry(3.4, 1.4),
    new THREE.MeshBasicMaterial({ color: 0xff2244, transparent: true, opacity: 0.18, depthWrite: false })
  );
  plate.name = "gasLetterPlate";
  plate.userData.gasLetterGlow = true;
  plate.position.set(0, 0, -0.01);
  letterRoot.add(plate);
  const gasMat = new THREE.MeshBasicMaterial({ map: _gasTex, transparent: true, depthWrite: false, color: new THREE.Color(NES.yellow).multiplyScalar(GAS_LETTER_INTENSITY) });
  gasMat.userData.gasLetter = true;
  const gasPlane = new THREE.Mesh(new THREE.PlaneGeometry(3.4, 1.3), gasMat);
  gasPlane.name = "gasLetterPlane";
  gasPlane.userData.gasLetter = true;
  gasPlane.position.set(0, 0.02, 0.05);
  gasPlane.renderOrder = 3;
  letterRoot.add(gasPlane);
  const glowMat = new THREE.MeshBasicMaterial({ map: getTextures().glow, transparent: true, opacity: 0.28, depthWrite: false, blending: THREE.AdditiveBlending, color: NES.yellow });
  glowMat.userData.gasLetterGlow = true;
  const gasGlow = new THREE.Mesh(new THREE.PlaneGeometry(5.2, 2.6), glowMat);
  gasGlow.name = "gasLetterGlow";
  gasGlow.userData.gasLetterGlow = true;
  gasGlow.position.set(0, 0.02, 0.03);
  gasGlow.renderOrder = 2;
  letterRoot.add(gasGlow);
  parent.add(letterRoot);
  return letterRoot;
}

/**
 * Roadside gas station — canopy with emissive light panels, pumps, kiosk, tall neon pylon.
 * @param {1|-1} side 1 = right of road, -1 = left
 */
export function addGasStationVisuals(root, half, biome, side = 1) {
  const group = new THREE.Group();
  group.name = "gasStation";
  group.userData.gasSide = side;
  const padX = half + (biome === "city" ? 6.2 : 5.4);
  const anchor = new THREE.Object3D();
  anchor.name = "gasAnchor";
  anchor.position.set(side * padX, 4.2, 0);
  group.add(anchor);

  group.add(ground(9, 13, plazaMat(), side * padX, 0.02, 0, 3));
  const postH = 3.6;
  const steel = pbr(0xd8d8d8, { roughness: 0.35, metalness: 0.6 });
  for (const ox of [-2.4, 2.4]) {
    for (const oz of [-3.2, 3.2]) group.add(box(0.3, postH, 0.3, steel, side * padX + side * ox, postH / 2, oz));
  }
  group.add(box(6.6, 0.55, 9.6, pbr(0xc81e2e, { roughness: 0.45, metalness: 0.2 }), side * padX, postH + 0.2, 0));
  group.add(box(6.8, 0.14, 9.8, pbr(0xf2f2f2, { roughness: 0.4 }), side * padX, postH + 0.5, 0, { shadow: false }));
  // Canopy underside light panels (emissive, bloom) + pools
  for (const oz of [-2.6, 0, 2.6]) {
    group.add(box(1.6, 0.05, 1.0, glow(0xf4f8ff, 5, { key: "canopy" }), side * padX, postH - 0.08, oz, { shadow: false }));
  }
  group.add(decal(9, 12, decalMat("pool", 0xeef4ff, 0.5), side * padX, 0, 0.03));
  for (const oz of [-2.2, 0.4, 2.8]) {
    group.add(box(0.7, 1.5, 0.6, pbr(0xe6e6e6, { roughness: 0.35, metalness: 0.2 }), side * padX - side * 0.6, 0.75, oz));
    group.add(box(0.5, 0.25, 0.04, glow(0x58ff9a, 2.5, { key: "pumpscreen" }), side * padX - side * 0.6 - side * 0.33, 1.15, oz, { shadow: false }));
    group.add(box(0.1, 0.9, 0.1, pbr(0x111111, { roughness: 0.8 }), side * padX - side * 1.05, 0.55, oz));
    group.add(box(0.35, 0.18, 0.18, pbr(0xff8a1c, { roughness: 0.5 }), side * padX - side * 1.25, 0.95, oz));
  }
  // Kiosk with lit windows
  group.add(box(3.0, 2.6, 3.4, pbr(0x2a3442, { roughness: 0.6 }), side * padX + side * 2.4, 1.3, -1.5));
  group.add(box(0.06, 1.2, 2.6, glow(0xfff0d0, 2.2, { night: true, key: "kiosk" }), side * padX + side * 2.4 - side * 1.52, 1.4, -1.5, { shadow: false }));
  group.add(box(2.8, 0.9, 0.2, glow(0x2aff8a, 2.4, { night: true, key: "kioskSign" }), side * padX + side * 2.4, 3.0, -1.5, { shadow: false }));

  const pylonX = side * (half + 1.15);
  const pylonZ = 5.2;
  const pylon = new THREE.Group();
  pylon.name = "gasPylon";
  pylon.add(box(0.4, 5.8, 0.4, steel, pylonX, 2.9, pylonZ));
  pylon.add(box(4.2, 2.4, 0.5, pbr(0x0a0a12, { roughness: 0.4 }), pylonX, 6.35, pylonZ));
  const frame = glow(0xff2a44, 3.5, { key: "gasFrame" });
  const fz = pylonZ - 0.28;
  pylon.add(box(4.3, 0.12, 0.08, frame, pylonX, 7.55, fz, { shadow: false }));
  pylon.add(box(4.3, 0.12, 0.08, frame, pylonX, 5.15, fz, { shadow: false }));
  pylon.add(box(0.12, 2.4, 0.08, frame, pylonX - 2.1, 6.35, fz, { shadow: false }));
  pylon.add(box(0.12, 2.4, 0.08, frame, pylonX + 2.1, 6.35, fz, { shadow: false }));
  addGasSignLetters(pylon, pylonX, 6.37, fz - 0.06);
  group.add(pylon);
  root.add(group);
  return group;
}

/** Flicker only the neon "GAS" text (color + glow opacity). */
export function pulseGasSignFlicker(seg, timeSec) {
  const group = seg.userData.gasGroup;
  if (!group || seg.userData.gasResolved) return;
  const letters = group.getObjectByName("gasSignLetters");
  if (!letters) return;
  const buzz = Math.sin(timeSec * 23.1) * Math.sin(timeSec * 41.7 + 1.3);
  const stutter = Math.sin(timeSec * 7.4) * Math.sin(timeSec * 13.9 + 0.7);
  let lit = 1;
  if (buzz > 0.88) lit = 0.08;
  else if (buzz > 0.72) lit = 0.35;
  else if (stutter > 0.92) lit = 0.18;
  else lit = 0.75 + 0.25 * (0.5 + 0.5 * Math.sin(timeSec * 11));
  const color = lit > 0.5 ? NES.yellow : lit > 0.2 ? NES.orange : NES.red;
  letters.traverse((o) => {
    if (!o.material) return;
    if (o.userData.gasLetter) {
      o.material.color.setHex(color).multiplyScalar(GAS_LETTER_INTENSITY * Math.max(0.35, lit));
      o.material.opacity = Math.max(0.55, lit);
      o.visible = lit > 0.05;
    } else if (o.userData.gasLetterGlow) {
      if (o.name === "gasLetterPlate") {
        o.material.color.setHex(0xff2244);
        o.material.opacity = 0.08 + 0.18 * lit;
      } else {
        o.material.color.setHex(color);
        o.material.opacity = 0.18 + 0.4 * lit;
        const s = 0.97 + 0.1 * lit;
        o.scale.set(s, s, 1);
      }
      o.visible = lit > 0.05;
    }
  });
  letters.userData.flickerLit = lit;
}

// ------------------------------------------------------------------ highway structures
function makeGantrySignTexture(seed) {
  const r = makeRnd(seed);
  const exits = ["DOWNTOWN", "HARBOR", "AIRPORT", "STADIUM", "UPTOWN", "INDUSTRIAL PK", "BAYSIDE", "CENTRAL"];
  const c = document.createElement("canvas");
  c.width = 1024;
  c.height = 192;
  const ctx = c.getContext("2d");
  ctx.fillStyle = "#0d5a32";
  ctx.fillRect(0, 0, 1024, 192);
  ctx.strokeStyle = "#f4f4f4";
  ctx.lineWidth = 6;
  ctx.strokeRect(8, 8, 1008, 176);
  ctx.fillStyle = "#f4f4f4";
  ctx.font = "bold 64px Rajdhani, Arial, sans-serif";
  ctx.textBaseline = "middle";
  ctx.textAlign = "left";
  ctx.fillText(exits[(r() * exits.length) | 0], 40, 70);
  ctx.font = "bold 44px Rajdhani, Arial, sans-serif";
  ctx.fillText(`EXIT ${10 + ((r() * 80) | 0)}  ·  ${1 + ((r() * 3) | 0)} MI`, 40, 140);
  ctx.textAlign = "right";
  ctx.font = "bold 90px Rajdhani, Arial, sans-serif";
  ctx.fillText("↗", 990, 96);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

function buildGantry(width, half, seed) {
  const g = new THREE.Group();
  g.name = "gantry";
  const steel = pbr(0x8a8e94, { roughness: 0.35, metalness: 0.8 });
  const postH = 7.2;
  for (const side of [-1, 1]) {
    g.add(box(0.4, postH, 0.4, steel, side * (half + 0.9), postH / 2, 0));
    g.add(box(0.4, postH, 0.4, steel, side * (half + 0.9), postH / 2, 1.2));
  }
  g.add(box(width + 2.6, 0.3, 0.3, steel, 0, postH - 0.1, 0));
  g.add(box(width + 2.6, 0.3, 0.3, steel, 0, postH - 0.1, 1.2));
  const tex = makeGantrySignTexture(seed);
  const mat = new THREE.MeshStandardMaterial({ map: tex, emissiveMap: tex, emissive: 0xffffff, emissiveIntensity: 0.45, roughness: 0.5 });
  const board = new THREE.Mesh(new THREE.PlaneGeometry(width * 0.62, width * 0.62 * 0.1875), mat);
  board.rotation.y = Math.PI;
  board.position.set(half * 0.3, postH - 1.4, -0.05);
  g.add(board);
  // Sign lamps
  for (const x of [-1.5, 1.5]) g.add(box(0.3, 0.1, 0.4, glow(0xf4f8ff, 4, { night: true, key: "gantryLamp" }), half * 0.3 + x, postH - 0.15, -0.4, { shadow: false }));
  g.visible = false;
  return g;
}

/** Overpass bridge crossing the highway (deck, girders, piers, railings, deck lights). */
function buildOverpass(width, half) {
  const g = new THREE.Group();
  g.name = "overpass";
  const conc = pbr(0x9a978f, { roughness: 0.85, snow: 1 });
  const deckY = 7.8;
  const span = width + 30;
  g.add(box(span, 1.3, 9, conc, 0, deckY, 0));
  g.add(box(span, 0.9, 0.3, conc, 0, deckY + 1.1, -4.35));
  g.add(box(span, 0.9, 0.3, conc, 0, deckY + 1.1, 4.35));
  for (const side of [-1, 1]) {
    g.add(box(1.6, deckY, 7, conc, side * (half + 2.6), deckY / 2, 0));
  }
  // Under-deck lights
  for (let i = -2; i <= 2; i++) {
    g.add(box(0.8, 0.06, 0.3, glow(0xffd9a0, 5, { night: true, key: "underdeck" }), i * (width / 5), deckY - 0.68, -2, { shadow: false }));
    g.add(box(0.8, 0.06, 0.3, glow(0xffd9a0, 5, { night: true, key: "underdeck" }), i * (width / 5), deckY - 0.68, 2, { shadow: false }));
  }
  g.add(decal(width, 9, decalMat("pool", 0xffc890, 0.3), 0, 0, 0.029));
  g.visible = false;
  return g;
}

function addJerseyBarrier(root, x, zc, len) {
  const mat = pbr(C.barrier, { roughness: 0.85, snow: 1 });
  const shape = new THREE.Shape();
  shape.moveTo(-0.3, 0);
  shape.lineTo(0.3, 0);
  shape.lineTo(0.12, 0.3);
  shape.lineTo(0.1, 0.82);
  shape.lineTo(-0.1, 0.82);
  shape.lineTo(-0.12, 0.3);
  shape.closePath();
  const g = new THREE.ExtrudeGeometry(shape, { depth: len, bevelEnabled: false });
  g.translate(0, 0, -len / 2);
  const m = new THREE.Mesh(g, mat);
  m.position.set(x, 0, zc);
  m.castShadow = true;
  m.receiveShadow = true;
  root.add(m);
  // Reflector dots
  for (let z = zc - len / 2 + 2; z < zc + len / 2; z += 5) {
    root.add(box(0.05, 0.08, 0.08, glow(0xffc040, 2.2, { key: "reflector" }), x - Math.sign(x) * 0.13, 0.6, z, { shadow: false }));
  }
}

// ------------------------------------------------------------------ segment factory
/**
 * @param {object} tex texture atlas (createTextures)
 * @param {string} biome
 * @param {{intersection?:boolean,turnOffer?:boolean,onRamp?:boolean,gasStation?:boolean,gasSide?:number,distance?:number,widthOverride?:number,mixBiome?:string|null,seed?:number,transition?:boolean,district?:string,shadows?:boolean}} opts
 */
export function makeSegment(tex, biome, opts = {}) {
  const {
    intersection = false,
    turnOffer = false,
    onRamp = false,
    gasStation = false,
    gasSide: gasSideOpt = null,
    distance = 0,
    widthOverride = null,
    mixBiome = null,
    seed = 1,
    transition = false,
    district = "midtown",
  } = opts;
  const layout = layoutFor(biome);
  const width = widthOverride != null ? widthOverride : layout.width;
  const root = new THREE.Group();
  const half = width / 2;
  const rnd = makeRnd(seed);
  const gasSide = gasStation ? (gasSideOpt === -1 || gasSideOpt === 1 ? gasSideOpt : (rnd() < 0.5 ? -1 : 1)) : 1;
  const look = DISTRICT_LOOK[district] || DISTRICT_LOOK.midtown;

  const road = new THREE.Mesh(tiledPlaneGeometry(width, SEG_LEN, 8), asphaltMat());
  road.rotation.x = -Math.PI / 2;
  road.position.y = 0.01;
  road.receiveShadow = true;
  road.userData.isRoad = true;
  root.add(road);

  const markLayout = widthOverride != null
    ? { ...layout, width, xs: layout.xs.map((x) => x * (width / layout.width)) }
    : layout;
  addLaneMarkings(root, markLayout, biome, { intersection });

  let gantryGroup = null;
  let overpassGroup = null;
  const gap = intersection ? CROSS_GAP : 0;
  const patchLen = intersection ? SEG_LEN / 2 - gap : SEG_LEN;
  const patchCenters = intersection ? [-(gap + patchLen / 2), gap + patchLen / 2] : [0];

  if (biome === "rural") {
    const bermW = 14;
    const bermCenter = half + 0.4 + bermW / 2;
    for (const side of [-1, 1]) {
      for (const zc of patchCenters) {
        root.add(ground(bermW, patchLen, grassMat(), side * bermCenter, 0.02, zc, 6));
        // narrow sidewalk strip
        root.add(ground(1.8, patchLen, sidewalkMat(), side * (half + 1.3), 0.06, zc, 3));
        if (gasStation || patchLen < 3) continue;
        const houseX = side * (bermCenter + 1.2);
        if (rnd() > 0.15) addHouse(root, side, houseX, zc + (rnd() - 0.5) * Math.min(3, patchLen * 0.3), Math.min(6, patchLen - 1), rnd);
        if (rnd() > 0.35) {
          const fenceX = side * (half + 2.5);
          const fz0 = zc - patchLen * 0.4;
          const wood = pbr(0xe8e2d4, { roughness: 0.8 });
          for (let f = 0; f < 7; f++) root.add(box(0.08, 0.8, 0.08, wood, fenceX, 0.4, fz0 + f * (patchLen * 0.8 / 6), { shadow: true }));
          root.add(box(0.05, 0.08, patchLen * 0.8, wood, fenceX, 0.62, zc));
          root.add(box(0.05, 0.08, patchLen * 0.8, wood, fenceX, 0.34, zc));
        }
        if (rnd() > 0.3) addTree(root, side * (bermCenter + 5 + rnd() * 2), zc + (rnd() - 0.5) * patchLen * 0.6, rnd, 1.25);
        if (rnd() > 0.55) addTree(root, side * (half + 3.4), zc + (rnd() - 0.5) * patchLen * 0.5, rnd, 0.9);
        if (rnd() > 0.5) {
          // Mailbox
          root.add(box(0.06, 0.9, 0.06, pbr(C.wood), side * (half + 2.2), 0.45, zc + 3));
          root.add(box(0.25, 0.22, 0.4, pbr(0x3a4a6a, { metalness: 0.5, roughness: 0.4 }), side * (half + 2.2), 0.98, zc + 3));
        }
      }
      if (!gasStation) addStreetLight(root, side * (half + 1.6), side * 5, side, C.lampWarm, { arm: 1.8, height: 5.6 });
    }
  } else if (biome === "highway") {
    const shoulder = 2.4;
    for (const side of [-1, 1]) {
      for (const zc of patchCenters) {
        root.add(ground(shoulder, patchLen, asphaltMat(), side * (half + shoulder / 2), 0.008, zc, 8));
        if (!gasStation) addJerseyBarrier(root, side * (half + shoulder + 0.2), zc, patchLen);
        root.add(ground(30, patchLen, grassMat(), side * (half + shoulder + 15.6), -0.02, zc, 8));
      }
      // Tall mast lights, alternating sides
      if (!gasStation && ((seed + (side > 0 ? 1 : 0)) % 2 === 0)) {
        addStreetLight(root, side * (half + shoulder + 0.7), 0, side, (seed % 3 === 0) ? C.sodium : C.lampCool, { arm: 3.2, height: 9.5 });
      }
      // Distant skyline glow off the highway (big, unmerged-friendly boxes)
      addSkyline(root, side, half + 24, rnd, 0.75);
    }
    gantryGroup = buildGantry(width, half, seed);
    root.add(gantryGroup);
    overpassGroup = buildOverpass(width, half);
    root.add(overpassGroup);
  } else {
    // City: sidewalk, curbside lights + trees, two building rows, skyline
    const walkW = 10;
    const walkCenter = half + 0.4 + walkW / 2;
    for (const side of [-1, 1]) {
      const waterSide = look.water && side === (seed % 2 ? 1 : -1);
      for (const zc of patchCenters) {
        root.add(ground(waterSide ? 4.5 : walkW, patchLen, sidewalkMat(), side * (waterSide ? half + 2.65 : walkCenter), 0.03, zc, 3));
        if (gasStation || patchLen < 3.5) continue;
        if (waterSide) {
          addWaterfront(root, side, half, zc, patchLen, rnd);
          continue;
        }
        if (look.warehouse) {
          addWarehouse(root, side, side * (walkCenter + 3.5), zc, Math.min(patchLen - 1, 14), 9, rnd);
          // chain-link fence
          root.add(box(0.04, 2.2, patchLen * 0.9, pbr(0x7a7c80, { metalness: 0.6, roughness: 0.5 }), side * (half + 3.2), 1.1, zc, { shadow: false }));
          continue;
        }
        const slots = patchLen >= 14 ? 3 : patchLen >= 8 ? 2 : 1;
        const slotSpan = patchLen / slots;
        for (let slot = 0; slot < slots; slot++) {
          const kind = look.facades[(rnd() * look.facades.length) | 0];
          const h = look.hMin + rnd() * look.hSpan;
          const w = slotSpan - 0.5;
          const d = 6 + rnd() * 3;
          const zOff = zc - patchLen / 2 + slotSpan * (slot + 0.5);
          addBuilding(root, side, side * (half + 3.6 + d / 2), zOff, w, d, h, kind, rnd, look);
          // Back row for density
          if (!intersection && rnd() > 0.35) {
            const k2 = look.facades[(rnd() * look.facades.length) | 0];
            const h2 = look.hMin * 1.2 + rnd() * look.hSpan * 1.4;
            const ft = getTextures().facades[k2];
            const g = facadeBoxGeometry(8, h2, w * 0.95, ft.tileW, ft.tileH, rnd() * 3, rnd() * 2);
            const m = new THREE.Mesh(g, facadeMat(k2));
            m.position.set(side * (half + 3.6 + d + 5.5), h2 / 2, zOff + (rnd() - 0.5));
            m.castShadow = true;
            m.receiveShadow = true;
            root.add(m);
          }
        }
        if (rnd() < look.trees) addTree(root, side * (half + 1.6), zc + (rnd() - 0.5) * patchLen * 0.6, rnd, 0.8);
      }
      if (!gasStation && !intersection) {
        addStreetLight(root, side * (half + 1.0), side * 4.5, side, look.lamp);
      } else if (intersection) {
        addStreetLight(root, side * (half + 1.0), side * 8.2, side, look.lamp);
      }
      addSkyline(root, side, half + 6, rnd, look.skyline);
    }
  }

  if (mixBiome && mixBiome !== biome && !intersection) {
    const side = rnd() > 0.5 ? 1 : -1;
    if (mixBiome === "rural") root.add(ground(8, SEG_LEN * 0.7, grassMat(), side * (half + 5), 0.025, 0, 6));
    else if (mixBiome === "city") root.add(ground(6, SEG_LEN * 0.6, sidewalkMat(), side * (half + 4), 0.02, 0, 3));
  }

  if (onRamp || transition) {
    const rampSide = -0.45;
    const ramp = ground(3.5, 12, asphaltMat(), half * rampSide, 0.015, -2, 8);
    ramp.rotation.z = 0.2;
    root.add(ramp);
    for (let i = 0; i < 4; i++) {
      const arrow = new THREE.Mesh(new THREE.BoxGeometry(0.35, 0.02, 1.0), paintMat(C.paintWhite));
      arrow.position.set(half * rampSide - i * 0.1, 0.026, -4 + i * 2);
      root.add(arrow);
    }
  }

  let lightGroup = null;
  if (intersection) {
    addCrossStreet(root, half, width, biome);
    lightGroup = addThreeLampSignal(root, half);
  }

  let gasGroup = null;
  if (gasStation && !intersection && !turnOffer) gasGroup = addGasStationVisuals(root, half, biome, gasSide);

  let turnLeftBiome = null;
  let turnRightBiome = null;
  if (turnOffer) {
    const pair = pickTurnBiomes(biome, distance);
    turnLeftBiome = pair.left;
    turnRightBiome = pair.right;
    addTurnOfferVisuals(root, { ...layout, width }, biome, labelFor(pair.left), labelFor(pair.right));
  }

  // Draw-call diet: merge every unflagged static child by material
  root.updateMatrixWorld(true);
  const merged = mergeStatic(root, { shadows: opts.shadows !== false });

  root.userData = {
    biome,
    district,
    intersection,
    turnOffer,
    onRamp,
    gasStation,
    gasSide,
    transition,
    lightGroup,
    gasGroup,
    gantryGroup,
    overpassGroup,
    lightState: "green",
    lightTimer: 1.5 + rnd(),
    resolved: false,
    turnResolved: false,
    gasResolved: false,
    turnLeftBiome,
    turnRightBiome,
    layoutWidth: width,
    baseWidth: width,
    roadMesh: road,
    tapered: false,
    usableLanes: [...Array(layout.count).keys()],
    adoptBiome: false,
    layoutBiome: biome,
    closedLaneXs: [],
    transitionPhase: null,
    mergeStats: merged,
  };
  return root;
}

function labelFor(b) {
  return b === "rural" ? "SUBURBS" : b === "highway" ? "HIGHWAY" : "CITY";
}

/** Suburban house: siding facade box + pitched roof prism + porch light. */
function addHouse(root, side, x, z, maxLen, rnd) {
  const ft = getTextures().facades.residential;
  const w = Math.min(maxLen, 5 + rnd() * 2.5);
  const d = 5 + rnd() * 1.5;
  const h = 2.8 + (rnd() < 0.4 ? 2.6 : 0);
  const g = facadeBoxGeometry(d, h, w, ft.tileW * 0.6, ft.tileH * 0.6, rnd() * 2, rnd());
  const m = new THREE.Mesh(g, facadeMat("residential"));
  m.position.set(x, h / 2, z);
  m.castShadow = true;
  m.receiveShadow = true;
  root.add(m);
  const roofShape = new THREE.Shape();
  roofShape.moveTo(-d / 2 - 0.4, 0);
  roofShape.lineTo(d / 2 + 0.4, 0);
  roofShape.lineTo(0, 1.6 + rnd() * 0.6);
  roofShape.closePath();
  const rg = new THREE.ExtrudeGeometry(roofShape, { depth: w + 0.4, bevelEnabled: false });
  rg.translate(0, 0, -(w + 0.4) / 2);
  const roofCol = [0x3a2a26, 0x2e3440, 0x4a3a2a, 0x24282e][(rnd() * 4) | 0];
  const roof = new THREE.Mesh(rg, pbr(roofCol, { roughness: 0.75, snow: 1 }));
  roof.position.set(x, h, z);
  roof.castShadow = true;
  roof.receiveShadow = true;
  root.add(roof);
  // Porch light + door
  root.add(box(0.06, 1.9, 0.9, pbr(0x5a3020, { roughness: 0.6 }), x - side * (d / 2 + 0.02), 0.95, z));
  root.add(box(0.12, 0.18, 0.12, glow(0xffc070, 5, { night: true, key: "porch" }), x - side * (d / 2 + 0.1), 2.1, z + 0.7, { shadow: false }));
  if (rnd() < 0.6) {
    // Driveway + parked car silhouette slab
    root.add(ground(3, 4, plazaMat(), x - side * (d / 2 + 2), 0.025, z - w / 2 - 1.6, 3));
  }
}

function addWaterfront(root, side, half, zc, len, rnd) {
  const water = shared("water", () => new THREE.MeshStandardMaterial({ color: C.water, roughness: 0.06, metalness: 0.9, envMapIntensity: 1.4 }));
  const w = new THREE.Mesh(tiledPlaneGeometry(60, len, 10), water);
  w.rotation.x = -Math.PI / 2;
  w.position.set(side * (half + 35), -0.6, zc);
  w.receiveShadow = false;
  root.add(w);
  // Seawall + rail
  root.add(box(0.5, 1.2, len, pbr(C.concrete, { roughness: 0.9 }), side * (half + 5.1), -0.2, zc));
  root.add(box(0.06, 1.0, len, pbr(0x2a2d33, { metalness: 0.8, roughness: 0.3 }), side * (half + 4.8), 0.95, zc, { shadow: false }));
  // Far-shore city lights (big emissive slabs) + their long reflections on the water
  if (rnd() < 0.8) {
    const ft = getTextures().facades[rnd() < 0.5 ? "glass" : "dark"];
    const h = 18 + rnd() * 30;
    const g = facadeBoxGeometry(6, h, 10, ft.tileW, ft.tileH, rnd() * 3, rnd() * 2);
    const m = new THREE.Mesh(g, facadeMat(rnd() < 0.5 ? "glass" : "dark"));
    m.position.set(side * (half + 62), h / 2 - 0.6, zc + (rnd() - 0.5) * len);
    root.add(m);
    root.add(decal(3, 26, decalMat("streak", 0xffd0a0, 0.5), side * (half + 45), zc, -0.55));
  }
}

// ------------------------------------------------------------------ obstacles / pickups
/** Spinning gold coin with a warm halo. */
export function makeCoin() {
  const root = new THREE.Group();
  const coinMat = shared("coinGold", () => new THREE.MeshStandardMaterial({
    color: 0xffc83a, metalness: 0.85, roughness: 0.25, emissive: 0xffa21a, emissiveIntensity: 0.9,
  }));
  const g = new THREE.CylinderGeometry(0.42, 0.42, 0.08, 24);
  g.rotateX(Math.PI / 2);
  const disc = new THREE.Mesh(g, coinMat);
  disc.castShadow = true;
  root.add(disc);
  const rim = new THREE.Mesh(new THREE.TorusGeometry(0.42, 0.04, 6, 24), coinMat);
  root.add(rim);
  const halo = new THREE.Sprite(glowSprite(0xffc040, 1.4));
  halo.scale.set(1.6, 1.6, 1);
  root.add(halo);
  root.userData.kind = "coin";
  return root;
}

/** Traffic cone: PBR orange plastic + retroreflective band. */
export function makeCone() {
  const root = new THREE.Group();
  const orange = pbr(0xff5a1a, { roughness: 0.55, key: "cone" });
  const base = new THREE.Mesh(new THREE.BoxGeometry(0.6, 0.06, 0.6), pbr(0x1a1a1a, { roughness: 0.8 }));
  base.position.y = 0.03;
  const body = new THREE.Mesh(new THREE.ConeGeometry(0.24, 0.85, 14), orange);
  body.position.y = 0.48;
  const band = new THREE.Mesh(new THREE.CylinderGeometry(0.15, 0.18, 0.14, 14, 1, true), glow(0xf0f0f0, 1.4, { key: "reflectband" }));
  band.position.y = 0.5;
  for (const m of [base, body]) { m.castShadow = true; m.receiveShadow = true; }
  root.add(base, body, band);
  root.userData.kind = "cone";
  root.userData.hitHalfX = 0.45;
  root.userData.hitHalfZ = 0.45;
  return root;
}

/** Striped road barricade with a flashing amber lamp. */
export function makeBarricade() {
  const root = new THREE.Group();
  const board = new THREE.Mesh(new THREE.BoxGeometry(1.7, 0.32, 0.1), pbr(0xff6a1a, { roughness: 0.5, key: "barricade" }));
  board.position.y = 0.72;
  const stripe = new THREE.Mesh(new THREE.BoxGeometry(1.6, 0.1, 0.12), glow(0xf2f2f2, 1.3, { key: "barricadeStripe" }));
  stripe.position.y = 0.72;
  const legMat = pbr(0x3a3a3a, { roughness: 0.6, metalness: 0.4 });
  const legL = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.9, 0.5), legMat);
  legL.position.set(-0.6, 0.45, 0);
  const legR = legL.clone();
  legR.position.x = 0.6;
  const lamp = new THREE.Mesh(new THREE.SphereGeometry(0.09, 10, 8), glow(0xffb020, 6, { key: "barricadeLamp" }));
  lamp.position.set(0.6, 0.98, 0);
  lamp.name = "barricadeLamp";
  const halo = new THREE.Sprite(glowSprite(0xffa020, 2.2));
  halo.position.copy(lamp.position);
  halo.scale.set(1.3, 1.3, 1);
  halo.name = "barricadeHalo";
  for (const m of [board, legL, legR]) { m.castShadow = true; }
  root.add(board, stripe, legL, legR, lamp, halo);
  root.userData.kind = "barricade";
  root.userData.hitHalfX = 0.9;
  root.userData.hitHalfZ = 0.35;
  return root;
}

/** Dust/smoke puff near closed-lane cones during taper merges. */
export function makeDustMote() {
  const mat = new THREE.SpriteMaterial({ map: getTextures().smoke, color: 0x9a9aa0, transparent: true, opacity: 0.35, depthWrite: false });
  const s = new THREE.Sprite(mat);
  s.scale.set(1.2, 1.2, 1);
  s.userData.kind = "dust";
  s.userData.hitHalfX = 0;
  s.userData.hitHalfZ = 0;
  return s;
}

// ------------------------------------------------------------------ taper / mix overlays
function clearTaperMarkGroup(seg) {
  const g = seg.userData.taperMarkGroup;
  if (!g) return;
  seg.remove(g);
  g.traverse((obj) => { if (obj.geometry) obj.geometry.dispose(); });
  seg.userData.taperMarkGroup = null;
}
function clearTaperGround(seg) {
  const g = seg.userData.taperGround;
  if (!g) return;
  seg.remove(g);
  if (g.geometry) g.geometry.dispose();
  seg.userData.taperGround = null;
}
function setTaperDecorVisible(seg, visible) {
  for (const child of seg.children) {
    if (child.userData && (child.userData.isLaneMark || child.userData.isCurb)) child.visible = visible;
  }
}
function addTaperGround(seg, widthStart, widthEnd) {
  clearTaperGround(seg);
  const base = seg.userData.baseWidth || layoutFor(seg.userData.biome).width;
  const span = Math.max(widthStart, widthEnd, base) + 14;
  const g = new THREE.Mesh(tiledPlaneGeometry(span, SEG_LEN + 0.4, 6), seg.userData.biome === "city" ? sidewalkMat() : grassMat());
  g.rotation.x = -Math.PI / 2;
  g.position.y = 0.002;
  g.receiveShadow = true;
  g.userData.isTaperGround = true;
  seg.add(g);
  seg.userData.taperGround = g;
}
function addTaperLaneMarks(seg, widthStart, widthEnd, markT = 0.5) {
  clearTaperMarkGroup(seg);
  const group = new THREE.Group();
  group.userData.isTaperMarkGroup = true;
  const t = Math.min(1, Math.max(0, markT));
  const halfStart = widthStart / 2;
  const halfEnd = widthEnd / 2;
  const ox = 0.16;
  for (const side of [-ox, ox]) {
    const line = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.02, SEG_LEN - 1), paintMat(C.paintYellow));
    line.position.set(side, 0.024, 0);
    group.add(line);
  }
  if (t < 0.92) {
    const outerFrom = 4.0;
    const outerTo = Math.max(1.6, Math.min(halfStart, halfEnd) - 0.45);
    const dashX = outerFrom + (outerTo - outerFrom) * t;
    const step = t < 0.45 ? 4.5 : t < 0.75 ? 5.5 : 7;
    for (const side of [-1, 1]) {
      for (let z = -SEG_LEN / 2 + 2; z < SEG_LEN / 2; z += step) {
        const d = new THREE.Mesh(new THREE.BoxGeometry(0.15, 0.02, 2.0 * (1 - t * 0.5)), paintMat(C.paintWhite));
        d.position.set(side * dashX, 0.024, z);
        group.add(d);
      }
    }
  }
  // Diagonal chevron hatching where the lane disappears
  for (const side of [-1, 1]) {
    for (let k = 0; k < 4; k++) {
      const h = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.02, 2.2), paintMat(C.paintWhite));
      h.position.set(side * (Math.min(halfStart, halfEnd) - 0.9), 0.025, -6 + k * 4);
      h.rotation.y = side * 0.6;
      group.add(h);
    }
  }
  seg.add(group);
  seg.userData.taperMarkGroup = group;
}

export function applyRoadTaper(seg, widthStart, widthEnd, markT = null) {
  const road = seg.userData.roadMesh;
  if (!road || !road.geometry) return;
  const pos = road.geometry.attributes.position;
  const halfStart = widthStart / 2;
  const halfEnd = widthEnd / 2;
  for (let i = 0; i < pos.count; i++) {
    const gy = pos.getY(i);
    const half = gy >= 0 ? halfStart : halfEnd;
    const sx = Math.sign(pos.getX(i) || 1);
    pos.setX(i, sx * half);
  }
  pos.needsUpdate = true;
  road.geometry.computeBoundingSphere();
  seg.userData.layoutWidth = Math.max(widthStart, widthEnd);
  seg.userData.tapered = true;
  addTaperGround(seg, widthStart, widthEnd);
  setTaperDecorVisible(seg, false);
  const base = seg.userData.baseWidth || layoutFor(seg.userData.biome).width;
  const midW = (widthStart + widthEnd) / 2;
  const tEst = markT != null ? markT : Math.min(1, Math.max(0, (base - midW) / Math.max(0.01, base - 10)));
  addTaperLaneMarks(seg, widthStart, widthEnd, tEst);
}

export function resetRoadTaper(seg) {
  const road = seg.userData.roadMesh;
  if (!road || !road.geometry) return;
  const base = seg.userData.baseWidth || layoutFor(seg.userData.biome).width;
  const half = base / 2;
  const pos = road.geometry.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const sx = Math.sign(pos.getX(i) || 1);
    pos.setX(i, sx * half);
  }
  pos.needsUpdate = true;
  road.geometry.computeBoundingSphere();
  seg.userData.layoutWidth = base;
  seg.userData.tapered = false;
  clearTaperMarkGroup(seg);
  clearTaperGround(seg);
  setTaperDecorVisible(seg, true);
  for (const child of seg.children) {
    if (child.userData && child.userData.isCurb) {
      const side = child.userData.curbSide || Math.sign(child.position.x || 1);
      child.position.x = side * (half + 0.2);
      child.visible = true;
    }
  }
}

export function clearMixBiomeOverlay(seg) {
  const g = seg.userData.mixGroup;
  if (!g) return;
  seg.remove(g);
  g.traverse((obj) => { if (obj.geometry) obj.geometry.dispose(); });
  seg.userData.mixGroup = null;
}

/**
 * Attach temporary roadside hints of another biome during corridor tiles.
 * @param {number} [mixWeight=0.55]
 */
export function applyMixBiomeOverlay(seg, mixBiome, _tex, mixWeight = 0.55) {
  clearMixBiomeOverlay(seg);
  if (!mixBiome || mixBiome === seg.userData.biome) return;
  const w = Math.min(1, Math.max(0, mixWeight));
  if (w < 0.08) return;
  const half = (seg.userData.layoutWidth || seg.userData.baseWidth || layoutFor(seg.userData.biome).width) / 2;
  const group = new THREE.Group();
  group.userData.isMixGroup = true;
  const rnd = makeRnd((seg.id * 7919) >>> 0);
  for (const side of [-1, 1]) {
    if (mixBiome === "rural" || mixBiome === "highway") {
      group.add(ground(7 + w * 2, SEG_LEN * (0.55 + w * 0.35), grassMat(), side * (half + 4.5 + w), 0.025, 0, 6));
      if (mixBiome === "rural" && w > 0.35) addTree(group, side * (half + 5.2), side > 0 ? 2 : -2, rnd, 1);
      if (mixBiome === "highway" && w > 0.4) addJerseyBarrier(group, side * (half + 0.9), 0, SEG_LEN * 0.6);
    } else if (mixBiome === "city") {
      group.add(ground(5 + w * 2, SEG_LEN * (0.5 + w * 0.3), sidewalkMat(), side * (half + 3.8 + w), 0.02, 0, 3));
      if (w > 0.35) {
        const kind = rnd() < 0.5 ? "brick" : "concrete";
        const ft = getTextures().facades[kind];
        const h = 7 + rnd() * 8;
        const g = facadeBoxGeometry(6, h, 9, ft.tileW, ft.tileH, rnd() * 3, rnd());
        const m = new THREE.Mesh(g, facadeMat(kind));
        m.position.set(side * (half + 8), h / 2, side > 0 ? 3 : -3);
        m.castShadow = true;
        group.add(m);
      }
    }
  }
  seg.add(group);
  seg.userData.mixGroup = group;
}

// ------------------------------------------------------------------ signals
export function updateLightVisual(seg) {
  const g = seg.userData.lightGroup;
  if (!g) return;
  const s = seg.userData.lightState;
  const dim = 0x15161a;
  const lit = { red: 0xff2030, yellow: 0xffc020, green: 0x20ff70 };
  const pairs = [["bulbRed", "bulbRedB", "red"], ["bulbYellow", "bulbYellowB", "yellow"], ["bulbGreen", "bulbGreenB", "green"]];
  for (const [a, b, key] of pairs) {
    const on = s === key;
    for (const name of [a, b]) {
      const bulb = g.getObjectByName(name);
      if (bulb) {
        bulb.material.color.setHex(on ? lit[key] : dim);
        if (on) bulb.material.color.multiplyScalar(6);
      }
      const glowQ = g.getObjectByName(name + "Glow");
      if (glowQ) {
        glowQ.material.color.setHex(on ? lit[key] : dim);
        glowQ.material.opacity = on ? 0.8 : 0;
        glowQ.visible = on;
        if (on) glowQ.scale.set(1.15, 1.15, 1);
      }
    }
  }
  const pool = g.getObjectByName("signalPool");
  if (pool) {
    pool.material.color.setHex(lit[s] || lit.green);
    pool.material.opacity = 0.22;
  }
}

export function pulseLightGlow(seg, timeSec) {
  const g = seg.userData.lightGroup;
  if (!g) return;
  const s = seg.userData.lightState;
  const pulse = 1.1 + 0.12 * Math.sin(timeSec * 10);
  const names = s === "red" ? ["bulbRedGlow", "bulbRedBGlow"] : s === "yellow" ? ["bulbYellowGlow", "bulbYellowBGlow"] : ["bulbGreenGlow", "bulbGreenBGlow"];
  for (const name of names) {
    const q = g.getObjectByName(name);
    if (!q) continue;
    q.scale.set(pulse, pulse, 1);
    q.material.opacity = 0.65 + 0.2 * Math.sin(timeSec * 10);
  }
}

// ------------------------------------------------------------------ menu bank
export function makeBankLandmark() {
  const root = new THREE.Group();
  root.name = "bankLandmark";
  const T = getTextures();
  const ft = T.facades.concrete;
  const body = new THREE.Mesh(facadeBoxGeometry(5.6, 6.2, 6.8, ft.tileW, ft.tileH, 0.3, 0.1), facadeMat("concrete"));
  body.position.set(0, 3.1, 0);
  body.castShadow = true;
  body.receiveShadow = true;
  root.add(body);
  const stone = pbr(0xe8e2d6, { roughness: 0.6 });
  for (const z of [-1.6, -0.55, 0.55, 1.6]) root.add(cyl(0.2, 0.22, 3.2, stone, 2.95, 1.6, z, 14));
  root.add(box(1.4, 0.35, 4.4, stone, 2.9, 3.35, 0));
  // Pediment (triangle)
  const ped = new THREE.Shape();
  ped.moveTo(-2.3, 0); ped.lineTo(2.3, 0); ped.lineTo(0, 1.0); ped.closePath();
  const pg = new THREE.ExtrudeGeometry(ped, { depth: 1.2, bevelEnabled: false });
  pg.rotateY(Math.PI / 2);
  const pedM = new THREE.Mesh(pg, stone);
  pedM.position.set(2.3, 3.5, 0);
  root.add(pedM);
  root.add(box(1.4, 0.25, 4.0, stone, 3.15, 0.12, 0));
  root.add(box(1.0, 0.25, 3.4, stone, 3.0, 0.37, 0));
  const door = box(0.12, 2.2, 1.0, pbr(0x3a2a1a, { roughness: 0.5, metalness: 0.3 }), 2.65, 1.3, -0.55);
  door.rotation.y = -0.85;
  door.name = "bankDoor";
  root.add(door);
  const spill = new THREE.Mesh(
    (() => { const g = new THREE.PlaneGeometry(3, 3); g.rotateX(-Math.PI / 2); return g; })(),
    new THREE.MeshBasicMaterial({ map: T.pool, color: 0xffc060, transparent: true, opacity: 0.55, depthWrite: false, blending: THREE.AdditiveBlending })
  );
  spill.position.set(3.6, 0.04, 0.15);
  spill.name = "doorSpill";
  root.add(spill);
  const foyer = new THREE.Mesh(new THREE.BoxGeometry(0.1, 2.0, 1.1), new THREE.MeshBasicMaterial({ color: new THREE.Color(0xffd890).multiplyScalar(3), transparent: true, opacity: 0.9 }));
  foyer.position.set(2.62, 1.3, 0.2);
  foyer.name = "foyerGlow";
  root.add(foyer);

  const signCanvas = document.createElement("canvas");
  signCanvas.width = 512;
  signCanvas.height = 128;
  const ctx = signCanvas.getContext("2d");
  ctx.fillStyle = "#000";
  ctx.fillRect(0, 0, 512, 128);
  ctx.strokeStyle = "#ffd75a";
  ctx.lineWidth = 6;
  ctx.shadowColor = "#ffcc33";
  ctx.shadowBlur = 16;
  ctx.strokeRect(14, 14, 484, 100);
  ctx.fillStyle = "#ffe38a";
  ctx.font = "900 78px Orbitron, Rajdhani, Arial Black, sans-serif";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText("BANK", 256, 68);
  const signMap = new THREE.CanvasTexture(signCanvas);
  signMap.colorSpace = THREE.SRGBColorSpace;
  const signMat = new THREE.MeshBasicMaterial({ map: signMap, color: new THREE.Color(2.2, 2.2, 2.2), transparent: true });
  const marquee = new THREE.Mesh(new THREE.BoxGeometry(0.35, 1.15, 3.6), [
    signMat, pbr(0x0a1020), pbr(0xc8a040, { metalness: 0.8, roughness: 0.3 }), pbr(0x0a1020), pbr(0x0a1020), pbr(0x0a1020),
  ]);
  marquee.position.set(2.9, 4.6, 0);
  marquee.name = "bankSignMarquee";
  marquee.userData.bankSign = true;
  root.add(marquee);
  const sign = new THREE.Mesh(new THREE.PlaneGeometry(3.5, 1.05), signMat);
  sign.position.set(3.1, 4.6, 0);
  sign.rotation.y = Math.PI / 2;
  sign.name = "bankSignFace";
  sign.userData.bankSign = true;
  root.add(sign);
  const dollar = new THREE.Mesh(new THREE.CircleGeometry(0.42, 24), new THREE.MeshStandardMaterial({ color: 0xffc040, metalness: 1, roughness: 0.25, emissive: 0x402800 }));
  dollar.position.set(3.05, 3.95, 0);
  dollar.rotation.y = Math.PI / 2;
  dollar.name = "bankSignDollar";
  dollar.userData.bankSign = true;
  root.add(dollar);
  root.add(cyl(0.05, 0.05, 0.6, pbr(0x111111), 0.2, 6.5, 0, 6));
  const alarm = new THREE.Mesh(new THREE.SphereGeometry(0.22, 12, 10), new THREE.MeshBasicMaterial({ color: new THREE.Color(0xff2030).multiplyScalar(5) }));
  alarm.position.set(0.2, 6.9, 0);
  alarm.name = "alarmBeacon";
  root.add(alarm);
  root.userData.bank = true;
  root.userData.signMat = signMat;
  root.userData.alarm = alarm;
  root.userData.doorSpill = spill;
  root.userData.foyerGlow = foyer;
  root.userData.doorWorld = new THREE.Vector3(3.2, 0, 0.2);
  return root;
}

// ------------------------------------------------------------------ legacy shims
/** Sky is now owned by gfx/atmosphere.js; kept so old imports don't break. */
export function addSky() { return null; }
export function applyBiomeAtmosphere() {}
export function lerpBiomeAtmosphere() {}

/** Convert legacy unlit props (crew, loot) to lit PBR in place. */
export function relight(root) {
  root.traverse((o) => {
    if (!o.isMesh || !o.material || Array.isArray(o.material)) return;
    if (o.material.isMeshBasicMaterial && !o.material.transparent) {
      o.material = pbr(o.material.color.getHex(), { roughness: 0.75 });
      o.castShadow = true;
    }
  });
  return root;
}
