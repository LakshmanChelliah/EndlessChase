/**
 * Renderer + post stack + quality tiers + dynamic resolution.
 *
 *   const gfx = createGfx(canvas);
 *   gfx.render(scene, camera, dt, fx)   // every frame
 *   gfx.resize(cssW, cssH)              // on layout changes
 *   gfx.tier / gfx.profile              // current quality profile (read-only)
 *   gfx.onTierChange(cb)                // particles / shadows / lights rescale
 *
 * Pipeline: RenderPass (HDR half-float, MSAA on High/Ultra) → UnrealBloom (scaled res)
 *   → OutputPass (ACES filmic + sRGB) → FinalFX (grade, vignette, grain, chromatic
 *   aberration, radial speed blur, lightning flash) → FXAA (Low/Medium only).
 *
 * Auto quality: start from a device guess, then each ~1.5 s window adjust a dynamic
 * resolution scale; if already at the floor and still over budget, drop a tier.
 * Never auto-raises above the starting tier (avoids oscillation / thermal spikes).
 */
import * as THREE from "three";
import { EffectComposer } from "three/addons/postprocessing/EffectComposer.js";
import { RenderPass } from "three/addons/postprocessing/RenderPass.js";
import { ShaderPass } from "three/addons/postprocessing/ShaderPass.js";
import { UnrealBloomPass } from "three/addons/postprocessing/UnrealBloomPass.js";
import { OutputPass } from "three/addons/postprocessing/OutputPass.js";
import { FXAAShader } from "three/addons/shaders/FXAAShader.js";
import { getSettings, onSettingsChange, QUALITY_TIERS } from "../settings.js";

/** Per-tier knobs. pixelRatio is a cap; the device DPR and resScale also bound it. */
export const PROFILES = {
  low: {
    name: "low", pixelRatio: 1.0, minScale: 0.6, msaa: 0, fxaa: true,
    bloom: true, bloomRes: 0.25, bloomStrength: 0.75,
    shadows: false, shadowSize: 0, headlightSpots: 0,
    rainCount: 700, snowCount: 500, smoke: 16, skidMarks: 80,
    grain: false, chroma: false, speedBlur: false, lightPools: true, wetStreaks: true,
    drawDistance: 7, anisotropy: 2, envSize: 64,
  },
  medium: {
    name: "medium", pixelRatio: 1.5, minScale: 0.6, msaa: 0, fxaa: true,
    bloom: true, bloomRes: 0.35, bloomStrength: 0.85,
    shadows: true, shadowSize: 1024, headlightSpots: 0,
    rainCount: 1400, snowCount: 900, smoke: 28, skidMarks: 140,
    grain: true, chroma: false, speedBlur: true, lightPools: true, wetStreaks: true,
    drawDistance: 8, anisotropy: 4, envSize: 128,
  },
  high: {
    name: "high", pixelRatio: 2.0, minScale: 0.65, msaa: 4, fxaa: false,
    bloom: true, bloomRes: 0.5, bloomStrength: 0.9,
    shadows: true, shadowSize: 2048, headlightSpots: 1,
    rainCount: 2400, snowCount: 1500, smoke: 40, skidMarks: 220,
    grain: true, chroma: true, speedBlur: true, lightPools: true, wetStreaks: true,
    drawDistance: 9, anisotropy: 8, envSize: 256,
  },
  ultra: {
    name: "ultra", pixelRatio: 3.0, minScale: 0.7, msaa: 4, fxaa: false,
    bloom: true, bloomRes: 0.5, bloomStrength: 0.95,
    shadows: true, shadowSize: 4096, headlightSpots: 2,
    rainCount: 4000, snowCount: 2400, smoke: 56, skidMarks: 320,
    grain: true, chroma: true, speedBlur: true, lightPools: true, wetStreaks: true,
    drawDistance: 10, anisotropy: 16, envSize: 256,
  },
};

/** Frame budget (ms) — 60 fps with a little headroom for rAF jitter. */
const BUDGET_MS = 17.6;

/** Best-effort first guess: phones start High, desktops Ultra/High, weak devices Medium/Low. */
export function guessTier(renderer) {
  const nav = typeof navigator !== "undefined" ? navigator : {};
  const ua = nav.userAgent || "";
  const mobile = /iPhone|iPad|Android|Mobile/i.test(ua) || (nav.maxTouchPoints > 1 && /Mac/.test(ua));
  const cores = nav.hardwareConcurrency || 4;
  const mem = nav.deviceMemory || 4;
  let gpu = "";
  try {
    const gl = renderer.getContext();
    const ext = gl.getExtension("WEBGL_debug_renderer_info");
    gpu = String(ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER));
  } catch (_) { /* ignore */ }
  if (/SwiftShader|llvmpipe|Software|Basic Render/i.test(gpu)) return "low";
  if (mobile) {
    // Every iPhone reports "Apple GPU"; 12 Pro and up all handle High at a scaled DPR,
    // and the dynamic-resolution loop trims older phones from there.
    if (/Apple/i.test(gpu)) return "high";
    if (/Adreno \(TM\) (7[3-9]\d|8\d\d)|Mali-G7[1-9]|Mali-G[0-9]{3}|Immortalis|Xclipse/i.test(gpu)) return "high";
    return cores >= 8 && mem >= 6 ? "medium" : "low";
  }
  if (/RTX|Radeon RX|Apple M[2-9]|Arc/i.test(gpu)) return "ultra";
  if (/Intel/i.test(gpu) && !/Arc/i.test(gpu)) return cores >= 8 ? "medium" : "low";
  return "high";
}

const FinalFXShader = {
  uniforms: {
    tDiffuse: { value: null },
    uTime: { value: 0 },
    uResolution: { value: new THREE.Vector2(1, 1) },
    uVignette: { value: 0.32 },
    uGrain: { value: 0.035 },
    uChroma: { value: 0.0 },
    uSpeedBlur: { value: 0.0 },
    uFlash: { value: 0.0 },
    uFlashColor: { value: new THREE.Color(1, 1, 1) },
    uLift: { value: new THREE.Vector3(0, 0, 0) },
    uGamma: { value: new THREE.Vector3(1, 1, 1) },
    uGain: { value: new THREE.Vector3(1, 1, 1) },
    uSaturation: { value: 1.0 },
    uHeat: { value: 0.0 },
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }
  `,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    uniform float uTime, uVignette, uGrain, uChroma, uSpeedBlur, uFlash, uSaturation, uHeat;
    uniform vec2 uResolution;
    uniform vec3 uFlashColor, uLift, uGamma, uGain;
    varying vec2 vUv;
    float hash(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
    vec3 sampleCA(vec2 uv, float amt) {
      vec2 d = (uv - 0.5) * amt;
      return vec3(texture2D(tDiffuse, uv + d).r, texture2D(tDiffuse, uv).g, texture2D(tDiffuse, uv - d).b);
    }
    void main() {
      vec2 uv = vUv;
      vec3 col;
      if (uSpeedBlur > 0.001) {
        // Radial zoom blur toward a focus slightly above center (road vanishing point)
        vec2 focus = vec2(0.5, 0.58);
        vec2 dir = uv - focus;
        float r = length(dir);
        float amt = uSpeedBlur * smoothstep(0.12, 0.75, r) * 0.06;
        col = vec3(0.0);
        for (int i = 0; i < 6; i++) {
          float k = float(i) / 5.0;
          col += sampleCA(uv - dir * amt * k, uChroma);
        }
        col /= 6.0;
      } else {
        col = uChroma > 0.0001 ? sampleCA(uv, uChroma) : texture2D(tDiffuse, uv).rgb;
      }
      // Lift / gamma / gain grade (display-referred, applied after tonemap)
      col = col * uGain + uLift * (1.0 - col);
      col = pow(max(col, vec3(0.0)), 1.0 / max(uGamma, vec3(0.01)));
      float luma = dot(col, vec3(0.2126, 0.7152, 0.0722));
      col = mix(vec3(luma), col, uSaturation);
      // Heat pressure: subtle red/blue edge pulse
      vec2 c = uv - 0.5;
      float edge = smoothstep(0.25, 0.75, length(c * vec2(1.0, 0.8)));
      float pulse = 0.5 + 0.5 * sin(uTime * 9.0);
      vec3 heatTint = mix(vec3(1.0, 0.08, 0.18), vec3(0.15, 0.35, 1.0), step(0.5, fract(uTime * 1.6)));
      col += heatTint * edge * uHeat * (0.10 + 0.08 * pulse);
      // Vignette
      col *= 1.0 - uVignette * smoothstep(0.35, 0.95, length(c * vec2(1.05, 0.85)) * 1.25);
      // Lightning / impact flash
      col = mix(col, uFlashColor, clamp(uFlash, 0.0, 1.0) * 0.85);
      // Film grain (luma-weighted so blacks stay clean-ish)
      float g = hash(uv * uResolution + fract(uTime * 61.0) * 100.0) - 0.5;
      col += g * uGrain * (0.35 + 0.65 * (1.0 - luma));
      gl_FragColor = vec4(clamp(col, 0.0, 1.0), 1.0);
    }
  `,
};

export function createGfx(canvas) {
  const renderer = new THREE.WebGLRenderer({
    canvas,
    antialias: false, // MSAA lives on the composer target
    powerPreference: "high-performance",
    stencil: false,
    depth: true,
  });
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.0;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.info.autoReset = false; // reset once per frame so stats cover every pass

  const isWebGL2 = renderer.capabilities.isWebGL2;
  const startTier = guessTier(renderer);
  const settings = getSettings();

  let cssW = 360;
  let cssH = 640;
  let tierName = settings.quality === "auto" ? startTier : settings.quality;
  let autoCeiling = tierName; // auto never climbs above where it started
  let profile = PROFILES[tierName];
  let dynScale = 1;
  const tierListeners = new Set();

  const renderTarget = new THREE.WebGLRenderTarget(4, 4, {
    type: THREE.HalfFloatType,
    samples: isWebGL2 ? profile.msaa : 0,
  });
  const composer = new EffectComposer(renderer, renderTarget);
  const renderPass = new RenderPass(null, null);
  const bloom = new UnrealBloomPass(new THREE.Vector2(256, 256), profile.bloomStrength, 0.55, 0.82);
  const output = new OutputPass();
  const finalFx = new ShaderPass(FinalFXShader);
  const fxaa = new ShaderPass(FXAAShader);
  // EffectComposer hands every pass the full drawing-buffer size; bloom halves it
  // internally, so rescale here to honor the tier's bloomRes (0.5 = half res).
  const bloomSetSize = bloom.setSize.bind(bloom);
  bloom.setSize = (w, h) => bloomSetSize(
    Math.max(96, Math.round(w * profile.bloomRes * 2)),
    Math.max(96, Math.round(h * profile.bloomRes * 2)),
  );
  composer.addPass(renderPass);
  composer.addPass(bloom);
  composer.addPass(output);
  composer.addPass(finalFx);
  composer.addPass(fxaa);

  // Smoothed values written by game code via fx param of render()
  const fxState = { speedBlur: 0, chroma: 0, flash: 0, heat: 0 };

  function effectivePixelRatio() {
    const dpr = typeof window !== "undefined" ? window.devicePixelRatio || 1 : 1;
    const s = getSettings();
    return Math.max(0.5, Math.min(dpr, profile.pixelRatio) * s.resScale * dynScale);
  }

  function applySize() {
    const pr = effectivePixelRatio();
    renderer.setPixelRatio(pr);
    renderer.setSize(cssW, cssH, false);
    composer.setPixelRatio(pr);
    composer.setSize(cssW, cssH);
    const w = Math.max(1, Math.round(cssW * pr));
    const h = Math.max(1, Math.round(cssH * pr));
    fxaa.material.uniforms.resolution.value.set(1 / w, 1 / h);
    finalFx.material.uniforms.uResolution.value.set(w, h);
  }

  function applyProfile() {
    const s = getSettings();
    renderTarget.samples = isWebGL2 ? profile.msaa : 0;
    renderer.shadowMap.enabled = profile.shadows;
    renderer.shadowMap.needsUpdate = true;
    bloom.enabled = profile.bloom;
    bloom.strength = profile.bloomStrength;
    fxaa.enabled = profile.fxaa;
    finalFx.material.uniforms.uGrain.value = profile.grain && s.filmGrain ? 0.04 : 0;
    applySize();
    for (const cb of tierListeners) {
      try { cb(profile); } catch (e) { console.warn("tier listener", e); }
    }
  }

  function setTier(name, { fromAuto = false } = {}) {
    if (!PROFILES[name]) return;
    if (name === tierName && !fromAuto) { applyProfile(); return; }
    tierName = name;
    profile = PROFILES[name];
    dynScale = 1;
    applyProfile();
  }

  onSettingsChange((s, prev) => {
    if (s.quality !== prev.quality) {
      if (s.quality === "auto") {
        autoCeiling = startTier;
        setTier(startTier);
      } else setTier(s.quality);
    } else if (s.resScale !== prev.resScale || s.filmGrain !== prev.filmGrain) {
      applyProfile();
    }
  });

  // ---- Adaptive quality ----
  let winTime = 0;
  let winFrames = 0;
  let winSlow = 0;
  let emaMs = 16.7;
  let fastStreak = 0;
  let warmup = 2.5; // ignore shader-compile spikes right after boot / tier swap

  function adapt(dtMs) {
    const s = getSettings();
    emaMs += (dtMs - emaMs) * 0.08;
    if (!(s.quality === "auto" || s.autoQuality)) return;
    if (warmup > 0) { warmup -= dtMs / 1000; return; }
    if (typeof document !== "undefined" && document.hidden) return;
    winTime += dtMs;
    winFrames++;
    if (dtMs > BUDGET_MS * 1.35) winSlow++;
    if (winTime < 1500) return;
    const avg = winTime / winFrames;
    const slowFrac = winSlow / winFrames;
    winTime = 0; winFrames = 0; winSlow = 0;
    if (avg > BUDGET_MS || slowFrac > 0.2) {
      fastStreak = 0;
      if (dynScale > profile.minScale + 0.001) {
        dynScale = Math.max(profile.minScale, dynScale * (avg > BUDGET_MS * 1.4 ? 0.8 : 0.9));
        applySize();
      } else if (s.quality === "auto") {
        const i = QUALITY_TIERS.indexOf(tierName);
        if (i > 0) {
          setTier(QUALITY_TIERS[i - 1], { fromAuto: true });
          warmup = 2;
        }
      }
    } else if (avg < BUDGET_MS * 0.72 && slowFrac < 0.03) {
      fastStreak++;
      if (dynScale < 1 && fastStreak >= 2) {
        dynScale = Math.min(1, dynScale * 1.08);
        applySize();
        fastStreak = 0;
      } else if (s.quality === "auto" && dynScale >= 1 && fastStreak >= 6) {
        const i = QUALITY_TIERS.indexOf(tierName);
        const ceil = QUALITY_TIERS.indexOf(autoCeiling);
        if (i < ceil) { setTier(QUALITY_TIERS[i + 1], { fromAuto: true }); warmup = 2; }
        fastStreak = 0;
      }
    }
  }

  let time = 0;
  let lastRenderAt = 0;
  const grade = { lift: new THREE.Vector3(), gamma: new THREE.Vector3(1, 1, 1), gain: new THREE.Vector3(1, 1, 1), saturation: 1, vignette: 0.32, exposure: 1 };

  /**
   * @param {THREE.Scene} scene
   * @param {THREE.Camera} camera
   * @param {number} dt seconds
   * @param {{speed01?:number, boost?:boolean, flash?:number, heat01?:number, reduceMotion?:boolean}} [fx]
   */
  function render(scene, camera, dt, fx = {}) {
    const now = performance.now();
    if (lastRenderAt) adapt(now - lastRenderAt);
    lastRenderAt = now;
    time += dt;
    const s = getSettings();
    const rm = s.reduceMotion;
    const targetBlur = !rm && profile.speedBlur ? Math.max(0, (fx.speed01 ?? 0) - 0.55) * 1.4 + (fx.boost ? 0.55 : 0) : 0;
    fxState.speedBlur += (targetBlur - fxState.speedBlur) * Math.min(1, dt * 5);
    const targetChroma = !rm && profile.chroma ? 0.0012 + (fx.boost ? 0.004 : 0) + (fx.heat01 ?? 0) * 0.0015 : 0;
    fxState.chroma += (targetChroma - fxState.chroma) * Math.min(1, dt * 6);
    fxState.flash = Math.max(fx.flash ?? 0, fxState.flash - dt * 4);
    fxState.heat += (((fx.heat01 ?? 0) > 0.55 ? ((fx.heat01 - 0.55) / 0.45) : 0) - fxState.heat) * Math.min(1, dt * 3);

    const u = finalFx.material.uniforms;
    u.uTime.value = time;
    u.uSpeedBlur.value = fxState.speedBlur < 0.01 ? 0 : fxState.speedBlur;
    u.uChroma.value = fxState.chroma;
    u.uFlash.value = fxState.flash;
    u.uHeat.value = rm ? fxState.heat * 0.4 : fxState.heat;
    u.uLift.value.copy(grade.lift);
    u.uGamma.value.copy(grade.gamma);
    u.uGain.value.copy(grade.gain);
    u.uSaturation.value = grade.saturation;
    u.uVignette.value = grade.vignette;
    renderer.toneMappingExposure = grade.exposure;

    renderer.info.reset();
    renderPass.scene = scene;
    renderPass.camera = camera;
    composer.render(dt);
  }

  const api = {
    renderer,
    composer,
    bloom,
    grade,
    render,
    get tier() { return tierName; },
    get profile() { return profile; },
    get pixelRatio() { return renderer.getPixelRatio(); },
    get emaMs() { return emaMs; },
    get dynScale() { return dynScale; },
    resize(w, h) {
      cssW = Math.max(1, Math.round(w));
      cssH = Math.max(1, Math.round(h));
      applySize();
    },
    setTier,
    onTierChange(cb) { tierListeners.add(cb); return () => tierListeners.delete(cb); },
    flash(amount = 1, color = 0xffffff) {
      fxState.flash = Math.max(fxState.flash, amount);
      finalFx.material.uniforms.uFlashColor.value.set(color);
    },
    setBloom({ strength, threshold, radius } = {}) {
      if (strength != null) bloom.strength = strength * (profile.bloomStrength / 0.9);
      if (threshold != null) bloom.threshold = threshold;
      if (radius != null) bloom.radius = radius;
    },
  };
  applyProfile();
  return api;
}
