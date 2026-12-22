/**
 * Weather / city ambience beds (mixer "ambience" bus) + tire screech loop (mixer "sfx" bus).
 *
 * One looping stereo noise source feeds three filtered beds (rain, wind, city hum) — 3 filter
 * chains, ~12 nodes total — crossfaded by setAmbience(). thunder() is a one-shot rumble delayed
 * by distance (speed of sound). setSkid() drives a lazily-built screech voice that tears itself
 * down after a second of silence so idle driving costs nothing.
 */

import { getBus, getMixerContext } from "./mixer.js?v=201";
import { clamp, glide, noiseSource, startNoise, autoDispose, brownBuffer } from "./util.js?v=201";

const WEATHER = {
  //          rain  wind  city  cityCut  rainCut
  clear: [0, 0.25, 1, 900, 5000],
  overcast: [0, 0.45, 0.9, 800, 5000],
  rain: [0.7, 0.4, 0.7, 700, 4200],
  storm: [1, 0.9, 0.5, 600, 3600],
  fog: [0, 0.15, 0.6, 420, 4000],
  snow: [0, 0.55, 0.4, 380, 4000],
};
const TIME_CITY = { dawn: 0.55, day: 1, golden: 0.9, dusk: 0.8, night: 0.65 };

let ctx = null;
let A = null; // bed nodes
let stopT = null;
let thunderTimer = null;
const state = { weather: "clear", timeOfDay: "day", intensity01: 1, autoThunder: false };

function buildBeds() {
  ctx = getMixerContext();
  const bus = getBus("ambience");
  if (!ctx || !bus) return false;
  if (A) return true;
  const t = ctx.currentTime;
  const g = (v) => { const x = ctx.createGain(); x.gain.value = v; return x; };
  const out = g(0);
  out.gain.setTargetAtTime(1, t, 0.6);

  const noise = noiseSource(ctx, true);
  // Rain: bright hiss with a gentle band (droplets) — highpass + lowpass.
  const rainHP = ctx.createBiquadFilter(); rainHP.type = "highpass"; rainHP.frequency.value = 500;
  const rainLP = ctx.createBiquadFilter(); rainLP.type = "lowpass"; rainLP.frequency.value = 5000;
  const rainG = g(0);
  // Wind: resonant bandpass whose centre and level drift with slow LFOs (gusts).
  const windBP = ctx.createBiquadFilter(); windBP.type = "bandpass"; windBP.frequency.value = 420; windBP.Q.value = 1.4;
  const windG = g(0);
  const gust = ctx.createOscillator(); gust.type = "sine"; gust.frequency.value = 0.09;
  const gustF = g(180); const gustA = g(0.25);
  const windVca = g(0.7);
  // City: distant traffic rumble (brown noise, lowpassed).
  const brown = ctx.createBufferSource(); brown.buffer = brownBuffer(ctx); brown.loop = true;
  const cityLP = ctx.createBiquadFilter(); cityLP.type = "lowpass"; cityLP.frequency.value = 900;
  const cityG = g(0);

  noise.connect(rainHP); rainHP.connect(rainLP); rainLP.connect(rainG); rainG.connect(out);
  noise.connect(windBP); windBP.connect(windVca); windVca.connect(windG); windG.connect(out);
  gust.connect(gustF); gustF.connect(windBP.frequency);
  gust.connect(gustA); gustA.connect(windVca.gain);
  brown.connect(cityLP); cityLP.connect(cityG); cityG.connect(out);
  out.connect(bus);

  startNoise(noise, t);
  brown.start(t, Math.random() * 3);
  gust.start(t);
  A = { out, noise, rainHP, rainLP, rainG, windBP, windG, gust, gustF, gustA, windVca, brown, cityLP, cityG };
  return true;
}

function applyBeds(tc = 1.2) {
  if (!A) return;
  const w = WEATHER[state.weather] || WEATHER.clear;
  const k = state.intensity01;
  const tod = TIME_CITY[state.timeOfDay] ?? 1;
  const t = ctx.currentTime;
  glide(A.rainG.gain, w[0] * (0.35 + 0.65 * k) * 0.5, t, tc);
  glide(A.windG.gain, w[1] * (0.4 + 0.6 * k) * 0.55, t, tc);
  glide(A.cityG.gain, w[2] * tod * 0.6, t, tc);
  glide(A.cityLP.frequency, w[3], t, tc);
  glide(A.rainLP.frequency, w[4] * (0.8 + 0.2 * k), t, tc);
  glide(A.gust.frequency, 0.06 + w[1] * 0.12, t, tc);
}

/**
 * Crossfade the ambience beds to a weather / time-of-day mood (≈1–3 s crossfade).
 * @param {{ weather?: "clear"|"overcast"|"rain"|"storm"|"fog"|"snow",
 *           timeOfDay?: "dawn"|"day"|"golden"|"dusk"|"night",
 *           intensity01?: number, autoThunder?: boolean }} p
 *   intensity01 scales rain/wind (default 1). autoThunder (default false) fires random
 *   distant thunder during storms — leave off if visuals call thunder() with their flashes.
 */
export function setAmbience(p = {}) {
  if (p.weather && WEATHER[p.weather]) state.weather = p.weather;
  if (p.timeOfDay && TIME_CITY[p.timeOfDay] != null) state.timeOfDay = p.timeOfDay;
  if (p.intensity01 != null) state.intensity01 = clamp(p.intensity01);
  if (p.autoThunder != null) state.autoThunder = !!p.autoThunder;
  if (stopT) { clearTimeout(stopT); stopT = null; if (A) glide(A.out.gain, 1, ctx.currentTime, 0.4); }
  if (!buildBeds()) return;
  applyBeds();
  scheduleAutoThunder();
}

function scheduleAutoThunder() {
  if (thunderTimer) { clearTimeout(thunderTimer); thunderTimer = null; }
  if (!state.autoThunder || state.weather !== "storm" || !A) return;
  thunderTimer = setTimeout(() => {
    thunderTimer = null;
    thunder(0.3 + Math.random() * 0.7);
    scheduleAutoThunder();
  }, 6000 + Math.random() * 12000);
}

/**
 * Fade out and release all ambience beds (and the skid loop).
 * @param {number} [fadeSec] default 1 s
 */
export function stopAmbience(fadeSec = 1) {
  if (thunderTimer) { clearTimeout(thunderTimer); thunderTimer = null; }
  setSkid(0);
  if (!A) return;
  const f = Math.max(0.05, +fadeSec || 0);
  glide(A.out.gain, 0, ctx.currentTime, f / 4);
  if (stopT) clearTimeout(stopT);
  const nodes = A;
  stopT = setTimeout(() => {
    stopT = null;
    if (A !== nodes) return;
    A = null;
    for (const k of ["noise", "brown", "gust"]) { try { nodes[k].stop(); } catch (_) { /* ignore */ } }
    for (const k of Object.keys(nodes)) { try { nodes[k].disconnect(); } catch (_) { /* ignore */ } }
  }, f * 1000 + 100);
}

/**
 * One-shot thunder. Far strikes arrive later (up to ~2.5 s), quieter and duller.
 * @param {number} [distance01] 0 = overhead crack … 1 = distant rumble
 */
export function thunder(distance01 = 0.5) {
  const c = getMixerContext();
  const bus = getBus("ambience");
  if (!c || !bus) return;
  ctx = c;
  const d = clamp(distance01);
  const t = ctx.currentTime + 0.02 + d * 2.5;
  const level = 0.9 * (1 - 0.65 * d);
  const dur = 2.2 + d * 2;
  const rumble = (start, len, peak, cut) => {
    const s = noiseSource(ctx);
    const lp = ctx.createBiquadFilter(); lp.type = "lowpass";
    lp.frequency.setValueAtTime(cut, start);
    lp.frequency.exponentialRampToValueAtTime(50, start + len);
    const e = ctx.createGain();
    e.gain.setValueAtTime(0.0001, start);
    e.gain.linearRampToValueAtTime(peak, start + 0.08 + d * 0.3);
    e.gain.exponentialRampToValueAtTime(0.0001, start + len);
    s.connect(lp); lp.connect(e); e.connect(bus);
    startNoise(s, start, len + 0.02);
    autoDispose(s, lp, e);
  };
  rumble(t, dur, level, 200 + (1 - d) * 700);
  rumble(t + 0.35 + Math.random() * 0.4, dur * 0.7, level * 0.6, 160 + (1 - d) * 300);
  if (d < 0.35) {
    // Close strike: sharp crack on top.
    const s = noiseSource(ctx);
    const hp = ctx.createBiquadFilter(); hp.type = "highpass"; hp.frequency.value = 1800;
    const e = ctx.createGain();
    e.gain.setValueAtTime(level * 0.7, t);
    e.gain.exponentialRampToValueAtTime(0.0001, t + 0.18);
    s.connect(hp); hp.connect(e); e.connect(bus);
    startNoise(s, t, 0.2);
    autoDispose(s, hp, e);
  }
}

/* ---------------------------------------------------------------- tire screech */

let skid = null;
let skidKill = null;

function buildSkid() {
  const c = getMixerContext();
  const bus = getBus("sfx");
  if (!c || !bus) return false;
  ctx = c;
  const t = ctx.currentTime;
  const noise = noiseSource(ctx, true);
  const bp1 = ctx.createBiquadFilter(); bp1.type = "bandpass"; bp1.frequency.value = 1700; bp1.Q.value = 9;
  const bp2 = ctx.createBiquadFilter(); bp2.type = "bandpass"; bp2.frequency.value = 3100; bp2.Q.value = 12;
  const wob = ctx.createOscillator(); wob.type = "triangle"; wob.frequency.value = 7.3;
  const wobG = ctx.createGain(); wobG.gain.value = 160;
  const g = ctx.createGain(); g.gain.value = 0;
  noise.connect(bp1); noise.connect(bp2);
  bp1.connect(g); bp2.connect(g);
  wob.connect(wobG); wobG.connect(bp1.frequency); wobG.connect(bp2.frequency);
  g.connect(bus);
  startNoise(noise, t);
  wob.start(t);
  skid = { noise, bp1, bp2, wob, wobG, g, amt: 0 };
  return true;
}

/**
 * Continuous tire screech level for drifts / hard braking. Call each frame; 0 fades it out
 * and the voice is released after ~1 s of silence.
 * @param {number} amount01 0..1
 */
export function setSkid(amount01) {
  const a = clamp(amount01);
  if (a <= 0.001) {
    if (!skid || skid.amt === 0) return;
    skid.amt = 0;
    glide(skid.g.gain, 0, ctx.currentTime, 0.05);
    if (!skidKill) {
      const s = skid;
      skidKill = setTimeout(() => {
        skidKill = null;
        if (skid !== s || s.amt > 0) return;
        skid = null;
        try { s.noise.stop(); s.wob.stop(); } catch (_) { /* ignore */ }
        for (const n of [s.noise, s.bp1, s.bp2, s.wob, s.wobG, s.g]) { try { n.disconnect(); } catch (_) { /* ignore */ } }
      }, 1000);
    }
    return;
  }
  if (skidKill) { clearTimeout(skidKill); skidKill = null; }
  if (!skid && !buildSkid()) return;
  if (Math.abs(a - skid.amt) < 0.02) return;
  skid.amt = a;
  const t = ctx.currentTime;
  glide(skid.g.gain, a * a * 0.55, t, 0.04);
  glide(skid.bp1.frequency, 1500 + a * 600, t, 0.08);
  glide(skid.wob.frequency, 6 + a * 5, t, 0.1);
}

/** Alias of setSkid (continuous control, not a one-shot). @param {number} amount01 */
export function tireScreech(amount01) {
  setSkid(amount01);
}

/** Debug snapshot. */
export function getAmbienceDebug() {
  return { active: !!A, ...state, skid: skid ? skid.amt : 0 };
}
