/**
 * Shared PBR material factory + world-wide "weather" uniforms + static mesh merging.
 *
 * All world materials are cached by key, so a whole segment shares a handful of
 * programs / textures. Three global uniforms drive every patched material live:
 *   uWet   0..1  rain wetness   → darker albedo, glossy roughness, puddles
 *   uSnow  0..1  snow cover     → white on up-facing surfaces
 *   uLights 0..1 "lights on"    → scales window/sign emissive (night vs day)
 */
import * as THREE from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { getTextures } from "./textures.js?v=200";

export const worldUniforms = {
  uWet: { value: 0 },
  uSnow: { value: 0 },
  uLights: { value: 1 },
};

const cache = new Map();

/**
 * Inject wet / snow response into a MeshStandardMaterial.
 * @param {THREE.MeshStandardMaterial} mat
 * @param {{puddles?:boolean, snowCover?:number, wetDarken?:number, emissiveLights?:boolean}} o
 */
function patchWeather(mat, o = {}) {
  const puddles = !!o.puddles;
  const snowCover = o.snowCover ?? 1;
  const wetDarken = o.wetDarken ?? 0.5;
  const emissiveLights = !!o.emissiveLights;
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uWet = worldUniforms.uWet;
    shader.uniforms.uSnow = worldUniforms.uSnow;
    shader.uniforms.uLights = worldUniforms.uLights;
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", "#include <common>\nvarying vec3 vWorldN;")
      .replace(
        "#include <defaultnormal_vertex>",
        "#include <defaultnormal_vertex>\nvWorldN = normalize(mat3(modelMatrix) * objectNormal);"
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        "#include <common>",
        "#include <common>\nuniform float uWet; uniform float uSnow; uniform float uLights; varying vec3 vWorldN;"
      )
      .replace(
        "#include <roughnessmap_fragment>",
        /* glsl */ `
        float roughnessFactor = roughness;
        float puddle = 0.0;
        #ifdef USE_ROUGHNESSMAP
          vec4 texelRoughness = texture2D( roughnessMap, vRoughnessMapUv );
          roughnessFactor *= texelRoughness.g;
          ${puddles ? "puddle = texelRoughness.r;" : ""}
        #endif
        float up = clamp(vWorldN.y, 0.0, 1.0);
        float wet = uWet * mix(0.35, 1.0, up);
        // Wet: darker albedo, much glossier; puddles go near-mirror
        diffuseColor.rgb *= mix(1.0, ${wetDarken.toFixed(2)} - 0.15 * puddle, wet);
        roughnessFactor = mix(roughnessFactor, mix(0.28, 0.03, puddle), wet);
        // Snow settles on up-facing surfaces, broken up by the puddle/noise mask
        float snow = uSnow * ${snowCover.toFixed(2)} * smoothstep(0.55, 0.95, up) * (1.0 - 0.6 * puddle);
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.86, 0.89, 0.94), snow);
        roughnessFactor = mix(roughnessFactor, 0.75, snow);
        `
      );
    if (emissiveLights) {
      shader.fragmentShader = shader.fragmentShader.replace(
        "#include <emissivemap_fragment>",
        "#include <emissivemap_fragment>\ntotalEmissiveRadiance *= uLights;"
      );
    }
  };
  mat.customProgramCacheKey = () => `w${puddles ? 1 : 0}${snowCover}${wetDarken}${emissiveLights ? 1 : 0}`;
  return mat;
}

/**
 * Cached lit material. Keyed by a string; first call defines it.
 * @param {string} key
 * @param {() => THREE.Material} make
 */
export function shared(key, make) {
  let m = cache.get(key);
  if (!m) {
    m = make();
    m.userData.shared = true;
    cache.set(key, m);
  }
  return m;
}

/** Generic painted / plastic / metal surface. */
export function pbr(color, { roughness = 0.7, metalness = 0, snow = 1, wet = 0.55, key = "" } = {}) {
  const hex = new THREE.Color(color).getHex();
  return shared(`pbr:${hex}:${roughness}:${metalness}:${snow}:${wet}:${key}`, () => {
    const m = patchWeather(new THREE.MeshStandardMaterial({ color: hex, roughness, metalness }), { snowCover: snow, wetDarken: wet });
    // Quantise into two families (dielectric / metal) so a tile's props share one draw each
    const metal = metalness > 0.3;
    m.userData.family = metal ? "flat:metal" : "flat:diel";
    m.userData.familyParams = metal ? { roughness: 0.42, metalness: 0.65, snow: 1, wet: 0.55 } : { roughness: 0.72, metalness: 0, snow: 1, wet: 0.55 };
    return m;
  });
}

/** Self-lit (unaffected by scene lights). intensity > 1 blooms. `night` scales with lights-on. */
export function glow(color, intensity = 2.5, { night = false, transparent = false, opacity = 1, additive = false, key = "", family = true } = {}) {
  const hex = new THREE.Color(color).getHex();
  return shared(`glow:${hex}:${intensity}:${night}:${transparent}:${opacity}:${additive}:${key}`, () => {
    const m = new THREE.MeshBasicMaterial({
      color: new THREE.Color(hex).multiplyScalar(intensity),
      transparent: transparent || additive,
      opacity,
      depthWrite: !(transparent || additive),
      blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
      toneMapped: true,
      fog: !additive,
    });
    if (night) {
      m.userData.nightBase = m.color.clone();
      nightGlows.add(m);
    }
    if (!transparent && !additive && family) m.userData.family = `glow:${night ? 1 : 0}`;
    return m;
  });
}

/** Additive camera-facing glow sprite material (lamp halos). Dims with lights-on. */
export function glowSprite(color, intensity = 2) {
  const hex = new THREE.Color(color).getHex();
  return shared(`sprite:${hex}:${intensity}`, () => {
    const m = new THREE.SpriteMaterial({
      map: getTextures().glow,
      color: new THREE.Color(hex).multiplyScalar(intensity),
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      fog: false,
    });
    m.userData.nightBase = m.color.clone();
    m.userData.spriteNight = true;
    nightGlows.add(m);
    return m;
  });
}

/** Glow materials that should dim in daylight (lamps, neon). */
const nightGlows = new Set();

/** Update lights-on level for all night glows + emissive-patched materials. */
export function setLightsOn(level) {
  const v = Math.max(0, Math.min(1, level));
  worldUniforms.uLights.value = v;
  for (const m of nightGlows) {
    // Keep a dim "lamp is on but daylight" read rather than going fully black;
    // halo sprites vanish in daylight entirely (they'd read as fuzzy blobs).
    const k = m.userData.spriteNight ? Math.max(0, v - 0.15) / 0.85 : 0.12 + 0.88 * v;
    m.color.copy(m.userData.nightBase).multiplyScalar(k);
    if (m.userData.spriteNight) m.visible = k > 0.01;
  }
}

/**
 * Per-frame city light life: aircraft beacons blink, neon signs buzz and occasionally drop out.
 * Both are single shared materials, so this is two colour writes per frame.
 */
export function animateCityLights(t) {
  const beacon = cache.get("glow:" + new THREE.Color(0xff2030).getHex() + ":6:true:false:1:false:beacon");
  if (beacon?.userData.nightBase) {
    const on = (t % 1.6) < 0.18;
    const k = Math.max(0.12, worldUniforms.uLights.value);
    beacon.color.copy(beacon.userData.nightBase).multiplyScalar(on ? k : 0.04);
  }
  const neon = cache.get("neonSign");
  if (neon) {
    if (!neon.userData.base) neon.userData.base = neon.color.clone();
    const buzz = Math.sin(t * 31.7) * Math.sin(t * 7.3 + 1.1);
    const drop = buzz > 0.93 ? 0.25 : 1;
    neon.color.copy(neon.userData.base).multiplyScalar(drop * (0.92 + 0.08 * Math.sin(t * 13)));
  }
}

export function setWetness(v) { worldUniforms.uWet.value = Math.max(0, Math.min(1, v)); }
export function setSnow(v) { worldUniforms.uSnow.value = Math.max(0, Math.min(1, v)); }

// ---------------------------------------------------------------- surface presets
export function asphaltMat() {
  const t = getTextures().asphalt;
  return shared("asphalt", () => patchWeather(new THREE.MeshStandardMaterial({
    map: t.map, roughnessMap: t.roughnessMap, normalMap: t.normalMap,
    normalScale: new THREE.Vector2(0.6, 0.6), roughness: 1, metalness: 0, color: 0xb8b8b8,
  }), { puddles: true, wetDarken: 0.42 }));
}

export function sidewalkMat() {
  const t = getTextures().concrete;
  return shared("sidewalk", () => patchWeather(new THREE.MeshStandardMaterial({
    map: t.map, roughnessMap: t.roughnessMap, normalMap: t.normalMap, roughness: 1, color: 0xd0d0d0,
  }), { wetDarken: 0.55 }));
}

export function plazaMat() {
  const t = getTextures().plaza;
  return shared("plaza", () => patchWeather(new THREE.MeshStandardMaterial({
    map: t.map, roughnessMap: t.roughnessMap, normalMap: t.normalMap, roughness: 1, color: 0xa8a2a0,
  }), { wetDarken: 0.55 }));
}

export function curbMat() {
  const t = getTextures().curb;
  return shared("curb", () => patchWeather(new THREE.MeshStandardMaterial({
    map: t.map, normalMap: t.normalMap, roughness: 0.85, color: 0xdedede,
  }), { wetDarken: 0.6 }));
}

export function grassMat() {
  const t = getTextures().grass;
  return shared("grass", () => patchWeather(new THREE.MeshStandardMaterial({
    map: t.map, normalMap: t.normalMap, roughness: 0.95, color: 0xffffff,
  }), { wetDarken: 0.7 }));
}

export function roofMat() {
  const t = getTextures().roof;
  return shared("roof", () => patchWeather(new THREE.MeshStandardMaterial({
    map: t.map, roughness: 0.9, color: 0xffffff,
  }), { wetDarken: 0.6 }));
}

/** Road paint (lines). Slightly glossy, catches headlights. */
export function paintMat(color) {
  return pbr(color, { roughness: 0.45, wet: 0.75, key: "paint" });
}

export function facadeMat(kind) {
  const t = getTextures().facades[kind] || getTextures().facades.concrete;
  return shared(`facade:${kind}`, () => patchWeather(new THREE.MeshStandardMaterial({
    map: t.map, emissiveMap: t.emissiveMap, emissive: 0xffffff, emissiveIntensity: 1.15,
    roughnessMap: t.roughnessMap, normalMap: t.normalMap, normalScale: new THREE.Vector2(0.8, 0.8),
    roughness: 1, metalness: kind === "glass" ? 0.35 : 0.05, color: 0xffffff,
  }), { snowCover: 0.5, wetDarken: 0.8, emissiveLights: true }));
}

export function storefrontMat() {
  const t = getTextures().storefront;
  return shared("storefront", () => patchWeather(new THREE.MeshStandardMaterial({
    map: t.map, emissiveMap: t.emissiveMap, emissive: 0xffffff, emissiveIntensity: 1.5,
    roughnessMap: t.roughnessMap, roughness: 1, metalness: 0.1,
  }), { snowCover: 0, wetDarken: 0.85, emissiveLights: true }));
}

/** Additive decal material (light pools, wet streaks, beams). Never writes depth. */
export function decalMat(kind, color, opacity = 1) {
  const tx = getTextures()[kind];
  const hex = new THREE.Color(color).getHex();
  return shared(`decal:${kind}:${hex}:${opacity}`, () => {
    const m = new THREE.MeshBasicMaterial({
      map: tx, color: hex, transparent: true, opacity, depthWrite: false,
      // Additive + fog would ADD the fog colour (brown halos); fade by distance instead
      blending: THREE.AdditiveBlending, fog: false, side: THREE.DoubleSide,
    });
    m.userData.decalKind = kind;
    m.userData.baseOpacity = opacity;
    m.userData.family = `decal:${kind}:${opacity}`;
    decals.add(m);
    return m;
  });
}
const decals = new Set();
/** Track a custom decal material (e.g. a vertex-coloured clone) for global opacity updates. */
export function registerDecal(m) { decals.add(m); }

/** Scale decal opacities by mode: pools follow lights-on, streaks follow wetness. */
export function updateDecals({ lights = 1, wet = 0 } = {}) {
  for (const m of decals) {
    const k = m.userData.decalKind;
    const base = m.userData.baseOpacity;
    if (k === "streak") { m.opacity = base * wet * lights; m.visible = m.opacity > 0.01; }
    else if (k === "pool") { m.opacity = base * lights * (1 + wet * 0.35); m.visible = m.opacity > 0.01; }
    else if (k === "beam") { m.opacity = base * lights; m.visible = lights > 0.12; }
    else m.opacity = base;
  }
}

// ---------------------------------------------------------------- vertex-colour families
/** Shared vertex-coloured stand-in for a material family (one program, one draw per tile). */
function familyMaterial(src) {
  const fam = src.userData.family;
  return shared(`family:${fam}`, () => {
    let m;
    if (fam.startsWith("flat:")) {
      const p = src.userData.familyParams;
      m = patchWeather(new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: p.roughness, metalness: p.metalness, vertexColors: true }), { snowCover: p.snow, wetDarken: p.wet });
    } else if (fam.startsWith("glow:")) {
      m = new THREE.MeshBasicMaterial({ color: 0xffffff, vertexColors: true, fog: true });
      if (fam === "glow:1") {
        m.userData.nightBase = new THREE.Color(1, 1, 1);
        nightGlows.add(m);
        m.color.copy(m.userData.nightBase).multiplyScalar(0.12 + 0.88 * worldUniforms.uLights.value);
      }
    } else {
      m = src.clone();
      m.color.set(0xffffff);
      m.vertexColors = true;
      m.userData = { ...src.userData };
      decals.add(m);
      m.opacity = src.opacity;
      m.visible = src.visible;
    }
    m.userData.isFamily = true;
    return m;
  });
}

/** Colour a material contributes as a vertex attribute (HDR for glows). */
function familyColor(mat) {
  if (mat.userData.nightBase) return mat.userData.nightBase;
  return mat.color;
}

// ---------------------------------------------------------------- geometry helpers
/**
 * Box whose UVs are in world meters / tile size, so one shared facade material tiles
 * correctly on any building size. uOff/vOff (in tiles) vary which windows are lit.
 */
export function facadeBoxGeometry(w, h, d, tileW, tileH, uOff = 0, vOff = 0) {
  const g = new THREE.BoxGeometry(w, h, d);
  const uv = g.attributes.uv;
  const n = g.attributes.normal;
  for (let i = 0; i < uv.count; i++) {
    const nx = Math.abs(n.getX(i));
    const ny = Math.abs(n.getY(i));
    const faceW = nx > 0.5 ? d : w;
    const faceH = ny > 0.5 ? d : h;
    uv.setXY(i, uOff + (uv.getX(i) * faceW) / tileW, vOff + (uv.getY(i) * faceH) / tileH);
  }
  uv.needsUpdate = true;
  return g;
}

/** Plane (XY, later rotated) with UVs scaled to world size / tile meters. */
export function tiledPlaneGeometry(w, h, tile = 4, tileV = tile) {
  const g = new THREE.PlaneGeometry(w, h);
  const uv = g.attributes.uv;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, (uv.getX(i) * w) / tile, (uv.getY(i) * h) / tileV);
  uv.needsUpdate = true;
  return g;
}

/**
 * Merge static direct-child meshes of `root` that share a material into one mesh each.
 * Skips anything named, flagged in userData (game logic touches those), multi-material,
 * or explicitly marked keep. Returns {before, after} counts.
 * @param {THREE.Object3D} root
 * @param {{shadows?:boolean}} [opts]
 */
export function mergeStatic(root, opts = {}) {
  const groups = new Map();
  const removable = [];
  for (const child of root.children) {
    if (!child.isMesh || Array.isArray(child.material)) continue;
    if (child.name) continue;
    const ud = child.userData || {};
    if (ud.keep || ud.isRoad || ud.isCurb || ud.isTaperGround) continue;
    const flags = Object.keys(ud).filter((k) => k !== "isLaneMark" && k !== "castShadow");
    if (flags.length) continue;
    const fam = child.material.userData?.family;
    const key = `${fam ? "fam:" + fam : child.material.uuid}|${ud.isLaneMark ? "lane" : "s"}|${child.castShadow ? 1 : 0}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(child);
    removable.push(child);
  }
  let after = 0;
  for (const [key, meshes] of groups) {
    if (meshes.length < 2 && !key.startsWith("fam:")) { after += meshes.length; continue; }
    const isFam = key.startsWith("fam:");
    const geos = [];
    for (const m of meshes) {
      m.updateMatrix();
      let g = m.geometry.index ? m.geometry.toNonIndexed() : m.geometry.clone();
      // Normalize attribute sets so mergeGeometries doesn't bail
      for (const name of Object.keys(g.attributes)) {
        if (!["position", "normal", "uv"].includes(name)) g.deleteAttribute(name);
      }
      if (!g.attributes.uv) {
        g.setAttribute("uv", new THREE.Float32BufferAttribute(new Float32Array(g.attributes.position.count * 2), 2));
      }
      if (!g.attributes.normal) g.computeVertexNormals();
      if (isFam) {
        const c = familyColor(m.material);
        const n = g.attributes.position.count;
        const arr = new Float32Array(n * 3);
        for (let i = 0; i < n; i++) { arr[i * 3] = c.r; arr[i * 3 + 1] = c.g; arr[i * 3 + 2] = c.b; }
        g.setAttribute("color", new THREE.BufferAttribute(arr, 3));
      }
      g.applyMatrix4(m.matrix);
      geos.push(g);
    }
    const merged = mergeGeometries(geos, false);
    for (const g of geos) g.dispose();
    if (!merged) { after += meshes.length; continue; }
    for (const m of meshes) {
      root.remove(m);
      m.geometry.dispose();
    }
    const mesh = new THREE.Mesh(merged, isFam ? familyMaterial(meshes[0].material) : meshes[0].material);
    mesh.renderOrder = meshes[0].renderOrder;
    mesh.castShadow = key.endsWith("|1") && opts.shadows !== false;
    mesh.receiveShadow = true;
    if (meshes[0].userData.isLaneMark) mesh.userData.isLaneMark = true;
    mesh.matrixAutoUpdate = false;
    mesh.updateMatrix();
    root.add(mesh);
    after++;
  }
  return { before: removable.length, after };
}
