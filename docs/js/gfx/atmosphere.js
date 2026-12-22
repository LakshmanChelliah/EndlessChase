/**
 * Atmosphere: seed → conditions (time of day × weather), sky dome, sun/moon + hemisphere
 * lights with a player-following shadow frustum, exponential fog, PMREM environment for
 * reflections, colour grade, and storm lightning.
 *
 *   const atmo = createAtmosphere({ scene, camera, gfx });
 *   atmo.setConditions(rollConditions(seed));   // once per run (or menu)
 *   atmo.update(dt, { focus: playerPos, biome }); // per frame
 *   atmo.conditions / atmo.lightsOn / atmo.wetness
 */
import * as THREE from "three";
import { setLightsOn, setWetness, setSnow, updateDecals } from "./materials.js?v=201";

export const TIMES = ["dawn", "day", "golden", "dusk", "night"];
export const WEATHERS = ["clear", "overcast", "rain", "storm", "fog", "snow"];

const TIME_W = { dawn: 13, day: 22, golden: 15, dusk: 18, night: 32 };
const WEATHER_W = { clear: 34, overcast: 12, rain: 22, storm: 10, fog: 12, snow: 10 };

function pickWeighted(weights, r) {
  const total = Object.values(weights).reduce((a, b) => a + b, 0);
  let x = r * total;
  for (const [k, w] of Object.entries(weights)) {
    x -= w;
    if (x <= 0) return k;
  }
  return Object.keys(weights)[0];
}

function rng(seed) {
  let t = seed >>> 0;
  return () => {
    t = (t + 0x6d2b79f5) | 0;
    let r = Math.imul(t ^ (t >>> 15), 1 | t);
    r = (r + Math.imul(r ^ (r >>> 7), 61 | r)) ^ r;
    return ((r ^ (r >>> 14)) >>> 0) / 4294967296;
  };
}

/** Deterministic run conditions from a seed. Snow never rolls with golden hour (reads odd). */
export function rollConditions(seed) {
  const r = rng((seed ^ 0x5bd1e995) >>> 0);
  const timeOfDay = pickWeighted(TIME_W, r());
  let weather = pickWeighted(WEATHER_W, r());
  if (weather === "snow" && timeOfDay === "golden") weather = "clear";
  if (weather === "storm" && timeOfDay === "day") weather = "rain";
  const intensity = 0.65 + r() * 0.35;
  return { seed, timeOfDay, weather, intensity, label: conditionsLabel(timeOfDay, weather) };
}

export function conditionsLabel(timeOfDay, weather) {
  const t = { dawn: "Dawn", day: "Midday", golden: "Golden hour", dusk: "Dusk", night: "Night" }[timeOfDay];
  const w = { clear: "clear", overcast: "overcast", rain: "rain", storm: "thunderstorm", fog: "fog", snow: "snow" }[weather];
  return `${t} · ${w}`;
}

/** Base look per time of day. Colors are sRGB hex; intensities are physical-ish (r155+ lights). */
const TOD = {
  dawn: {
    zenith: 0x3d5a9e, horizon: 0xffbe9c, ground: 0x2a2630, sunElev: 6, sunAz: -35, sunColor: 0xffc49a, sunI: 2.0,
    hemiSky: 0xa6b0d8, hemiGround: 0x3a3030, hemiI: 0.9, lights: 0.45, stars: 0.15, exposure: 0.95,
    grade: { lift: [0.01, 0.0, 0.03], gain: [1.03, 0.98, 0.98], sat: 1.02 }, fog: 0xc9a8a6,
  },
  day: {
    zenith: 0x2c6ad1, horizon: 0xbcd8f2, ground: 0x4a4740, sunElev: 52, sunAz: 30, sunColor: 0xfff2e0, sunI: 3.2,
    hemiSky: 0xbfd8ff, hemiGround: 0x6a6050, hemiI: 1.15, lights: 0.0, stars: 0, exposure: 0.85,
    grade: { lift: [0, 0, 0.01], gain: [1, 1, 1.02], sat: 1.05 }, fog: 0xb8cde0,
  },
  golden: {
    zenith: 0x3a62a6, horizon: 0xffa860, ground: 0x3b2e26, sunElev: 9, sunAz: 40, sunColor: 0xffae5c, sunI: 3.0,
    hemiSky: 0x93aee0, hemiGround: 0x5a3e2c, hemiI: 0.85, lights: 0.3, stars: 0, exposure: 0.9,
    grade: { lift: [0.02, 0.005, 0], gain: [1.06, 1.0, 0.92], sat: 1.1 }, fog: 0xe0a878,
  },
  dusk: {
    zenith: 0x1c1a48, horizon: 0xe2627a, ground: 0x1a1420, sunElev: -2, sunAz: 50, sunColor: 0xff8a66, sunI: 0.9,
    hemiSky: 0x6a5aa8, hemiGround: 0x2a1a24, hemiI: 0.75, lights: 0.85, stars: 0.35, exposure: 1.05,
    grade: { lift: [0.02, 0.0, 0.04], gain: [1.04, 0.96, 1.04], sat: 1.12 }, fog: 0x6a4a70,
  },
  night: {
    zenith: 0x02040c, horizon: 0x1c1d38, ground: 0x08080c, sunElev: 34, sunAz: -25, sunColor: 0x9fb4ff, sunI: 0.35,
    hemiSky: 0x2a3366, hemiGround: 0x0c0a10, hemiI: 0.45, lights: 1.0, stars: 1.0, exposure: 1.15,
    grade: { lift: [0.0, 0.01, 0.03], gain: [1.0, 1.0, 1.06], sat: 1.08 }, fog: 0x161a30,
  },
};

const WX = {
  clear: { clouds: 0.12, sunMul: 1, fog: 0.0065, wet: 0, rain: 0, snow: 0, lightning: 0, desat: 0, darken: 0 },
  overcast: { clouds: 0.85, sunMul: 0.35, fog: 0.011, wet: 0.15, rain: 0, snow: 0, lightning: 0, desat: 0.25, darken: 0.15 },
  rain: { clouds: 1.0, sunMul: 0.22, fog: 0.014, wet: 1, rain: 1, snow: 0, lightning: 0, desat: 0.2, darken: 0.25 },
  storm: { clouds: 1.0, sunMul: 0.12, fog: 0.016, wet: 1, rain: 1.6, snow: 0, lightning: 1, desat: 0.3, darken: 0.4 },
  fog: { clouds: 0.7, sunMul: 0.45, fog: 0.032, wet: 0.35, rain: 0, snow: 0, lightning: 0, desat: 0.35, darken: 0.1 },
  snow: { clouds: 0.8, sunMul: 0.5, fog: 0.016, wet: 0.25, rain: 0, snow: 1, lightning: 0, desat: 0.3, darken: 0.05 },
};

/** Per-biome flavour on top of the conditions. */
const BIOME_FLAVOR = {
  city: { fogMul: 1.0, tint: 0x000000 },
  rural: { fogMul: 0.85, tint: 0x0a1408 },
  highway: { fogMul: 0.7, tint: 0x000000 },
};

const SKY_VERT = /* glsl */ `
  varying vec3 vDir;
  void main() {
    vDir = normalize(position);
    vec4 p = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    gl_Position = p.xyww; // pin to far plane
  }
`;
const SKY_FRAG = /* glsl */ `
  uniform vec3 uZenith, uHorizon, uGround, uSunDir, uSunColor, uCloudColor;
  uniform float uStars, uClouds, uTime, uFlash, uSunSize, uMoon;
  varying vec3 vDir;
  float hash(vec3 p) { p = fract(p * 0.3183099 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
  float noise(vec3 x) {
    vec3 i = floor(x); vec3 f = fract(x); f = f * f * (3.0 - 2.0 * f);
    return mix(mix(mix(hash(i), hash(i + vec3(1,0,0)), f.x), mix(hash(i + vec3(0,1,0)), hash(i + vec3(1,1,0)), f.x), f.y),
               mix(mix(hash(i + vec3(0,0,1)), hash(i + vec3(1,0,1)), f.x), mix(hash(i + vec3(0,1,1)), hash(i + vec3(1,1,1)), f.x), f.y), f.z);
  }
  void main() {
    vec3 d = normalize(vDir);
    float h = d.y;
    vec3 col = mix(uHorizon, uZenith, pow(clamp(h, 0.0, 1.0), 0.45));
    col = mix(col, uGround, smoothstep(0.0, -0.12, h));
    // Sun / moon disc + glow
    float s = max(dot(d, uSunDir), 0.0);
    col += uSunColor * (pow(s, 6.0) * 0.25 + pow(s, 64.0) * 0.6) * (1.0 - uClouds * 0.7);
    col += uSunColor * smoothstep(1.0 - uSunSize, 1.0 - uSunSize * 0.6, s) * (uMoon > 0.5 ? 1.2 : 6.0) * (1.0 - uClouds * 0.85);
    // Stars
    if (uStars > 0.01 && h > 0.0) {
      vec3 sp = d * 220.0;
      float st = step(0.9985, hash(floor(sp))) * smoothstep(0.35, 0.0, length(fract(sp) - 0.5));
      col += vec3(st) * uStars * smoothstep(0.0, 0.25, h) * (1.0 - uClouds) * 0.9;
    }
    // Clouds (2-octave value noise drifting), lit by sun colour, flashed by lightning
    if (uClouds > 0.01 && h > -0.05) {
      vec2 p = d.xz / max(h + 0.15, 0.08);
      float n = noise(vec3(p * 1.3 + vec2(uTime * 0.02, 0.0), uTime * 0.01)) * 0.65
              + noise(vec3(p * 3.1 - vec2(uTime * 0.035, 0.0), 1.7)) * 0.35;
      float cov = smoothstep(1.0 - uClouds, 1.15 - uClouds * 0.5, n);
      vec3 cc = mix(uCloudColor, uSunColor * 0.6 + uCloudColor, pow(s, 3.0) * 0.4);
      col = mix(col, cc, cov * smoothstep(-0.05, 0.25, h) * 0.92);
    }
    col += vec3(0.75, 0.8, 1.0) * uFlash * (0.5 + 0.5 * smoothstep(0.0, 0.4, h));
    gl_FragColor = vec4(col, 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

function makeSkyMaterial() {
  return new THREE.ShaderMaterial({
    uniforms: {
      uZenith: { value: new THREE.Color() },
      uHorizon: { value: new THREE.Color() },
      uGround: { value: new THREE.Color() },
      uSunDir: { value: new THREE.Vector3(0, 1, 0) },
      uSunColor: { value: new THREE.Color() },
      uCloudColor: { value: new THREE.Color() },
      uStars: { value: 0 },
      uClouds: { value: 0 },
      uTime: { value: 0 },
      uFlash: { value: 0 },
      uSunSize: { value: 0.0006 },
      uMoon: { value: 0 },
    },
    vertexShader: SKY_VERT,
    fragmentShader: SKY_FRAG,
    side: THREE.BackSide,
    depthWrite: false,
    depthTest: true,
    fog: false,
  });
}

const _c = new THREE.Color();
const _c2 = new THREE.Color();

/**
 * @param {{scene:THREE.Scene, camera:THREE.Camera, gfx:object}} deps
 */
export function createAtmosphere({ scene, camera, gfx }) {
  const renderer = gfx.renderer;
  // --- Sky dome (camera-parented so the player can never drive through it)
  const skyMat = makeSkyMaterial();
  const sky = new THREE.Mesh(new THREE.SphereGeometry(150, 32, 16), skyMat);
  sky.name = "skyDome";
  sky.frustumCulled = false;
  sky.renderOrder = -10;
  camera.add(sky);

  // --- Lights
  const hemi = new THREE.HemisphereLight(0xffffff, 0x222222, 1);
  scene.add(hemi);
  const sun = new THREE.DirectionalLight(0xffffff, 2);
  sun.castShadow = true;
  sun.shadow.bias = -0.0004;
  sun.shadow.normalBias = 0.03;
  const sc = sun.shadow.camera;
  sc.left = -26; sc.right = 26; sc.top = 38; sc.bottom = -18; sc.near = 1; sc.far = 140;
  scene.add(sun, sun.target);

  scene.fog = new THREE.FogExp2(0x000000, 0.01);
  scene.background = null;

  // --- Environment (PMREM of the sky + a few emissive "city" cards at night)
  const pmrem = new THREE.PMREMGenerator(renderer);
  let envRT = null;
  const envScene = new THREE.Scene();
  const envSky = new THREE.Mesh(new THREE.SphereGeometry(50, 32, 16), skyMat);
  envScene.add(envSky);
  const cityCards = new THREE.Group();
  const cardMat = new THREE.MeshBasicMaterial({ color: 0xffb36b, side: THREE.DoubleSide });
  const cardMat2 = new THREE.MeshBasicMaterial({ color: 0x3fd8ff, side: THREE.DoubleSide });
  for (let i = 0; i < 18; i++) {
    const a = (i / 18) * Math.PI * 2;
    const card = new THREE.Mesh(new THREE.PlaneGeometry(3 + (i % 3) * 2, 1.2 + (i % 4)), i % 4 === 0 ? cardMat2 : cardMat);
    card.position.set(Math.cos(a) * 30, 1.5 + (i % 5) * 1.6, Math.sin(a) * 30);
    card.lookAt(0, card.position.y, 0);
    cityCards.add(card);
  }
  envScene.add(cityCards);

  const state = {
    conditions: rollConditions(1),
    lightsOn: 1,
    wetness: 0,
    snow: 0,
    rain: 0,
    fogDensity: 0.01,
    lightning: 0,
    nextStrike: 6,
    strike: 0,
    biome: "city",
    biomeFog: 1,
    time: 0,
    horizon: new THREE.Color(),
    fogColor: new THREE.Color(),
    onThunder: null,
  };

  function regenEnv(profile) {
    const night = state.lightsOn;
    cityCards.visible = night > 0.3;
    cardMat.color.setHex(0xffb36b).multiplyScalar(1.5 * night);
    cardMat2.color.setHex(0x3fd8ff).multiplyScalar(1.2 * night);
    skyMat.uniforms.uFlash.value = 0;
    if (envRT) envRT.dispose();
    envRT = pmrem.fromScene(envScene, 0.02, 0.1, 100, { size: profile?.envSize || 128 });
    scene.environment = envRT.texture;
  }

  function setConditions(cond) {
    state.conditions = cond;
    const tod = TOD[cond.timeOfDay] || TOD.night;
    const wx = WX[cond.weather] || WX.clear;
    const k = cond.intensity ?? 1;
    const u = skyMat.uniforms;
    u.uZenith.value.setHex(tod.zenith);
    u.uHorizon.value.setHex(tod.horizon);
    u.uGround.value.setHex(tod.ground);
    // Weather pulls sky toward a grey cloud deck
    const grey = _c.setHex(cond.timeOfDay === "night" ? 0x14161c : cond.timeOfDay === "dusk" ? 0x3a3040 : 0x8a9098);
    u.uZenith.value.lerp(grey, wx.clouds * 0.75 * k);
    u.uHorizon.value.lerp(grey, wx.clouds * 0.55 * k);
    if (cond.weather === "fog") u.uHorizon.value.lerp(_c2.setHex(tod.fog), 0.7);
    u.uCloudColor.value.copy(grey).multiplyScalar(cond.weather === "storm" ? 0.55 : 0.85);
    u.uClouds.value = wx.clouds * (0.7 + 0.3 * k);
    u.uStars.value = tod.stars;
    const moon = cond.timeOfDay === "night";
    u.uMoon.value = moon ? 1 : 0;
    u.uSunSize.value = moon ? 0.00035 : 0.0007;
    const el = THREE.MathUtils.degToRad(tod.sunElev);
    const az = THREE.MathUtils.degToRad(tod.sunAz);
    // +Z is forward (road). Put the sun ahead-ish so the chase cam sees the glow.
    u.uSunDir.value.set(Math.sin(az) * Math.cos(el), Math.sin(el), Math.cos(az) * Math.cos(el)).normalize();
    u.uSunColor.value.setHex(tod.sunColor);

    hemi.color.setHex(tod.hemiSky).lerp(grey, wx.clouds * 0.4);
    hemi.groundColor.setHex(tod.hemiGround);
    hemi.intensity = tod.hemiI * (1 - wx.darken * 0.5);
    sun.color.setHex(tod.sunColor);
    sun.intensity = Math.max(0.05, tod.sunI * wx.sunMul);
    state.sunDir = u.uSunDir.value.clone();
    // Below-horizon dusk sun: light from just above the horizon instead
    if (state.sunDir.y < 0.08) state.sunDir.y = 0.08;
    state.sunDir.normalize();

    state.lightsOn = Math.min(1, tod.lights + wx.darken * 0.9 + (cond.weather === "fog" ? 0.15 : 0));
    state.wetness = wx.wet * k;
    state.snow = wx.snow * k;
    state.rain = wx.rain * k;
    state.lightning = wx.lightning;
    state.fogDensity = wx.fog * (0.85 + 0.3 * k);
    state.horizon.copy(u.uHorizon.value);
    state.fogColor.copy(u.uHorizon.value).lerp(_c.setHex(tod.fog), 0.5).lerp(grey, wx.clouds * 0.3);
    if (cond.weather === "fog") state.fogColor.setHex(tod.fog).lerp(grey, 0.3);
    state.nextStrike = 3 + Math.random() * 5;

    setLightsOn(state.lightsOn);
    setWetness(state.wetness);
    setSnow(state.snow);
    updateDecals({ lights: state.lightsOn, wet: state.wetness });

    // Grade
    const g = gfx.grade;
    g.lift.set(...tod.grade.lift);
    g.gain.set(...tod.grade.gain);
    g.gamma.set(1, 1, 1);
    g.saturation = tod.grade.sat * (1 - wx.desat * 0.5);
    if (cond.weather === "snow") { g.gain.x *= 0.97; g.gain.z *= 1.04; }
    if (cond.weather === "storm" || cond.weather === "rain") { g.gain.z *= 1.03; }
    g.exposure = tod.exposure * (1 - wx.darken * 0.15);
    g.vignette = 0.3 + wx.darken * 0.15;
    gfx.setBloom({ threshold: state.lightsOn > 0.5 ? 0.72 : 1.05, radius: 0.55 });

    sun.castShadow = gfx.profile.shadows && state.lightsOn < 0.9 && cond.weather !== "fog";
    regenEnv(gfx.profile);
  }

  gfx.onTierChange((p) => {
    renderer.shadowMap.enabled = p.shadows;
    sun.castShadow = p.shadows && state.lightsOn < 0.9 && state.conditions.weather !== "fog";
    if (p.shadowSize && sun.shadow.mapSize.x !== p.shadowSize) {
      sun.shadow.mapSize.set(p.shadowSize, p.shadowSize);
      if (sun.shadow.map) { sun.shadow.map.dispose(); sun.shadow.map = null; }
    }
    regenEnv(p);
  });
  if (gfx.profile.shadowSize) sun.shadow.mapSize.set(gfx.profile.shadowSize, gfx.profile.shadowSize);

  const _focus = new THREE.Vector3();
  /**
   * @param {number} dt
   * @param {{focus?:THREE.Vector3, biome?:string, biomeBlend?:{from:string,to:string,t:number}}} [o]
   */
  function update(dt, o = {}) {
    state.time += dt;
    skyMat.uniforms.uTime.value = state.time;
    if (o.focus) _focus.copy(o.focus);
    // Shadow frustum follows the player, texel-snapped to kill shimmer
    const step = 0.5;
    const fx = Math.round(_focus.x / step) * step;
    const fz = Math.round((_focus.z + 10) / step) * step;
    sun.target.position.set(fx, 0, fz);
    sun.position.set(fx + state.sunDir.x * 60, state.sunDir.y * 60, fz + state.sunDir.z * 60);

    // Biome fog flavour (smooth)
    const fl = BIOME_FLAVOR[o.biome || "city"] || BIOME_FLAVOR.city;
    state.biomeFog += (fl.fogMul - state.biomeFog) * Math.min(1, dt * 1.5);
    scene.fog.density = state.fogDensity * state.biomeFog;
    scene.fog.color.copy(state.fogColor);

    // Lightning
    let flash = 0;
    if (state.lightning > 0) {
      state.nextStrike -= dt;
      if (state.nextStrike <= 0) {
        state.strike = 1;
        state.nextStrike = 4 + Math.random() * 9;
        const dist = Math.random();
        if (state.onThunder) state.onThunder(dist);
        gfx.flash(0.08 + (1 - dist) * 0.12, 0xdfe6ff); // a glint, never a white-out over the road
      }
      if (state.strike > 0) {
        state.strike = Math.max(0, state.strike - dt * 3.2);
        // double-flicker
        flash = state.strike * (0.6 + 0.4 * Math.sin(state.strike * 40));
      }
    }
    skyMat.uniforms.uFlash.value = flash;
    hemi.userData.base = hemi.userData.base ?? hemi.intensity;
    return { flash };
  }

  return {
    sky,
    sun,
    hemi,
    setConditions,
    update,
    regenEnv: () => regenEnv(gfx.profile),
    get conditions() { return state.conditions; },
    get lightsOn() { return state.lightsOn; },
    get wetness() { return state.wetness; },
    get snow() { return state.snow; },
    get rain() { return state.rain; },
    get fogColor() { return state.fogColor; },
    set onThunder(fn) { state.onThunder = fn; },
  };
}
