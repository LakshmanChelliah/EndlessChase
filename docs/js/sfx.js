/**
 * Procedural one-shots and short loops (Web Audio API). Output → mixer "sfx" bus
 * (js/audio/mixer.js), so sfxVol / masterVol / muted apply live.
 *
 * IDs: coin | gasFill | gasFull | gasLow | gasCritical | crash | arrested | boost | nearMiss | uiBlip
 *      whoosh | impactHeavy | impactLight | uiConfirm | uiBack | uiHover | combo | powerup
 *      helicopter (loop) | roadblockWarn | thunderClose | countdown | achievement
 *
 * playSfx(id, opts?) — opts is optional and ignored by sounds that don't use it:
 *   combo:     { level }            pitch climbs with combo level
 *   countdown: { final }            true → the higher, longer "GO" beep
 *   whoosh:    { pan }              -1..1
 * Loops (gasFill, helicopter) stop via stopSfx(id) or stopAllSfx().
 */

import {
  ensureAudioContext, unlockAudio, resumeAudio, getAudioContext,
} from "./audio.js?v=201";
import { getBus, duck } from "./audio/mixer.js?v=201";
import {
  autoDispose, noiseSource, startNoise, makePanner, clamp, glide,
} from "./audio/util.js?v=201";

/** Catalog for preview UI / docs. */
export const SFX_CATALOG = [
  { id: "coin", label: "Coin collect", desc: "Metallic two-note pickup (classic coin clink)" },
  { id: "gasFill", label: "Gas filling", desc: "Soft rising triangle + noise glug (loop while held)", loop: true },
  { id: "gasFull", label: "Gas tank full", desc: "Quick rising arpeggio — tank sealed" },
  { id: "gasLow", label: "Low gas warning", desc: "Soft two-tone warning chime (edge once)" },
  { id: "gasCritical", label: "Critical gas", desc: "Faster urgent beep (edge once)" },
  { id: "crash", label: "Crash / wreck", desc: "Sub thump + metal crunch + scattered debris (ducks music)" },
  { id: "arrested", label: "Arrested / bust", desc: "Descending sting + siren chirp + door slam (ducks music)" },
  { id: "boost", label: "Red-light boost", desc: "Power-up rising square sweep" },
  { id: "nearMiss", label: "Near miss", desc: "Soft whoosh / high click" },
  { id: "uiBlip", label: "UI select", desc: "Tiny menu select blip" },
  { id: "whoosh", label: "Whoosh", desc: "Band-passed air sweep (opts.pan)" },
  { id: "impactHeavy", label: "Heavy impact", desc: "Big body hit: sub thump + crunch + clank" },
  { id: "impactLight", label: "Light impact", desc: "Scrape / bump" },
  { id: "uiConfirm", label: "UI confirm", desc: "Rising two-note confirm" },
  { id: "uiBack", label: "UI back", desc: "Falling two-note cancel" },
  { id: "uiHover", label: "UI hover", desc: "Tiny focus tick" },
  { id: "combo", label: "Combo", desc: "Rising chime — pitch climbs with opts.level" },
  { id: "powerup", label: "Power-up", desc: "Sparkly rising arpeggio + shimmer" },
  { id: "helicopter", label: "Helicopter", desc: "Rotor chop loop (stop via stopSfx)", loop: true },
  { id: "roadblockWarn", label: "Roadblock warning", desc: "Two-tone alarm ahead" },
  { id: "thunderClose", label: "Thunder (close)", desc: "Sharp crack + long rumble" },
  { id: "countdown", label: "Countdown beep", desc: "3-2-1 beep (opts.final → GO)" },
  { id: "achievement", label: "Achievement", desc: "Major fanfare arpeggio" },
];

let bus = null;
let gasFillNodes = null;
let heliNodes = null;

function ensureBus() {
  const ctx = ensureAudioContext();
  if (!ctx) return null;
  if (!bus) {
    bus = ctx.createGain();
    bus.gain.value = 0.85;
    bus.connect(getBus("sfx") || ctx.destination);
  }
  return ctx;
}

function tone(freq, {
  type = "square",
  start = 0,
  dur = 0.1,
  gain = 0.22,
  freqEnd = null,
  attack = 0.005,
  release = 0.04,
  exp = false,
  out = null,
} = {}) {
  const ctx = getAudioContext();
  if (!ctx || !bus) return;
  const t0 = ctx.currentTime + start;
  const osc = ctx.createOscillator();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, t0);
  if (freqEnd != null) {
    if (exp) osc.frequency.exponentialRampToValueAtTime(Math.max(1, freqEnd), t0 + dur);
    else osc.frequency.linearRampToValueAtTime(freqEnd, t0 + dur);
  }
  const g = ctx.createGain();
  g.gain.setValueAtTime(0, t0);
  g.gain.linearRampToValueAtTime(gain, t0 + attack);
  g.gain.setValueAtTime(gain, t0 + Math.max(attack, dur - release));
  g.gain.linearRampToValueAtTime(0.0001, t0 + dur);
  osc.connect(g);
  g.connect(out || bus);
  osc.start(t0);
  osc.stop(t0 + dur + 0.02);
  autoDispose(osc, g);
}

function noiseBurst({
  start = 0,
  dur = 0.18,
  gain = 0.35,
  cutoff = 1800,
  cutoffEnd = 400,
  type = "lowpass",
  q = 0.7,
  attack = 0,
  out = null,
} = {}) {
  const ctx = getAudioContext();
  if (!ctx || !bus) return;
  const t0 = ctx.currentTime + start;
  const src = noiseSource(ctx);
  const filter = ctx.createBiquadFilter();
  filter.type = type;
  filter.Q.value = q;
  filter.frequency.setValueAtTime(cutoff, t0);
  filter.frequency.exponentialRampToValueAtTime(Math.max(40, cutoffEnd), t0 + dur);
  const g = ctx.createGain();
  if (attack > 0) {
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.linearRampToValueAtTime(gain, t0 + attack);
  } else {
    g.gain.setValueAtTime(gain, t0);
  }
  g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
  src.connect(filter);
  filter.connect(g);
  g.connect(out || bus);
  startNoise(src, t0, dur + 0.02);
  autoDispose(src, filter, g);
}

/* ------------------------------------------------------------------ classic cues */

function playCoin() {
  // Classic NES coin: held B5 → E6 fifth (no pitch slide), bright square + thin metallic ring
  const b5 = 987.77;
  const e6 = 1318.51;
  tone(b5, { type: "square", dur: 0.07, gain: 0.22, attack: 0.002, release: 0.035 });
  tone(b5 * 2, { type: "triangle", dur: 0.05, gain: 0.06, attack: 0.002, release: 0.03 });
  tone(e6, { type: "square", start: 0.065, dur: 0.14, gain: 0.2, attack: 0.002, release: 0.08 });
  tone(e6 * 2, { type: "triangle", start: 0.065, dur: 0.11, gain: 0.07, attack: 0.002, release: 0.07 });
  // Tiny high sparkle so it reads as metal, not a soft blip
  tone(e6 * 3, { type: "square", start: 0.07, dur: 0.06, gain: 0.04, attack: 0.001, release: 0.04 });
}

function playGasFull() {
  tone(392, { type: "triangle", dur: 0.07, gain: 0.2 });
  tone(523, { type: "triangle", start: 0.06, dur: 0.07, gain: 0.2 });
  tone(659, { type: "triangle", start: 0.12, dur: 0.07, gain: 0.2 });
  tone(784, { type: "square", start: 0.18, dur: 0.12, gain: 0.16, release: 0.06 });
}

function playGasLow() {
  tone(520, { type: "square", dur: 0.09, gain: 0.14 });
  tone(390, { type: "square", start: 0.1, dur: 0.12, gain: 0.14, release: 0.05 });
}

function playGasCritical() {
  tone(720, { type: "square", dur: 0.06, gain: 0.16 });
  tone(720, { type: "square", start: 0.09, dur: 0.06, gain: 0.16 });
  tone(880, { type: "square", start: 0.18, dur: 0.1, gain: 0.18, release: 0.05 });
}

/** Scattered glass/metal debris ticks after an impact. */
function debris(count, spread, gain) {
  for (let i = 0; i < count; i++) {
    const st = 0.06 + Math.random() * spread;
    const f = 2500 + Math.random() * 4500;
    noiseBurst({ start: st, dur: 0.04 + Math.random() * 0.06, gain: gain * (0.5 + Math.random() * 0.5), cutoff: f, cutoffEnd: f * 0.8, type: "bandpass", q: 6 });
  }
}

function playCrash() {
  duck(0.65, 1.1);
  // Sub thump (felt more than heard)
  tone(95, { type: "sine", dur: 0.5, gain: 0.55, freqEnd: 32, exp: true, attack: 0.003, release: 0.3 });
  // Body crunch
  noiseBurst({ dur: 0.45, gain: 0.5, cutoff: 4200, cutoffEnd: 220 });
  tone(180, { type: "sawtooth", dur: 0.3, gain: 0.2, freqEnd: 55, attack: 0.005, release: 0.14 });
  tone(90, { type: "square", start: 0.02, dur: 0.22, gain: 0.1, freqEnd: 40, release: 0.1 });
  // Metal clank
  noiseBurst({ start: 0.01, dur: 0.18, gain: 0.22, cutoff: 1400, cutoffEnd: 900, type: "bandpass", q: 9 });
  debris(6, 0.55, 0.12);
}

function playArrested() {
  duck(0.5, 1.4);
  tone(70, { type: "sine", dur: 0.35, gain: 0.4, freqEnd: 38, exp: true, release: 0.2 });
  tone(660, { type: "square", dur: 0.1, gain: 0.2, freqEnd: 330, release: 0.05 });
  tone(440, { type: "square", start: 0.1, dur: 0.12, gain: 0.18, freqEnd: 220, release: 0.06 });
  tone(880, { type: "square", start: 0.24, dur: 0.08, gain: 0.14 });
  tone(620, { type: "square", start: 0.34, dur: 0.08, gain: 0.14 });
  tone(880, { type: "square", start: 0.44, dur: 0.1, gain: 0.12, release: 0.06 });
  noiseBurst({ start: 0.05, dur: 0.12, gain: 0.18, cutoff: 1200, cutoffEnd: 500 });
  // Car door slam
  noiseBurst({ start: 0.62, dur: 0.16, gain: 0.32, cutoff: 900, cutoffEnd: 120 });
  tone(110, { type: "sine", start: 0.62, dur: 0.14, gain: 0.3, freqEnd: 50, exp: true, release: 0.08 });
}

function playBoost() {
  tone(220, { type: "square", dur: 0.18, gain: 0.16, freqEnd: 880, attack: 0.01, release: 0.05 });
  tone(440, { type: "triangle", start: 0.08, dur: 0.2, gain: 0.14, freqEnd: 1320, release: 0.08 });
}

function playNearMiss() {
  noiseBurst({ dur: 0.08, gain: 0.12, cutoff: 4000, cutoffEnd: 1800 });
  tone(1400, { type: "triangle", dur: 0.05, gain: 0.08, freqEnd: 900, release: 0.03 });
}

function playUiBlip() {
  tone(660, { type: "square", dur: 0.045, gain: 0.12, release: 0.025 });
}

/* ------------------------------------------------------------------ new cues */

function playWhoosh(opts) {
  const ctx = getAudioContext();
  const pan = clamp(opts.pan ?? 0, -1, 1);
  let out = null;
  if (pan !== 0) {
    out = makePanner(ctx);
    out.pan.value = pan;
    out.connect(bus);
    setTimeout(() => { try { out.disconnect(); } catch (_) { /* ignore */ } }, 600);
  }
  noiseBurst({ dur: 0.34, gain: 0.3, cutoff: 700, cutoffEnd: 3200, type: "bandpass", q: 1.4, attack: 0.12, out });
  noiseBurst({ start: 0.12, dur: 0.24, gain: 0.18, cutoff: 3000, cutoffEnd: 500, type: "bandpass", q: 1.2, out });
}

function playImpactHeavy() {
  duck(0.4, 0.5);
  tone(120, { type: "sine", dur: 0.38, gain: 0.5, freqEnd: 38, exp: true, attack: 0.002, release: 0.24 });
  noiseBurst({ dur: 0.3, gain: 0.42, cutoff: 3000, cutoffEnd: 200 });
  noiseBurst({ start: 0.005, dur: 0.22, gain: 0.2, cutoff: 1100, cutoffEnd: 700, type: "bandpass", q: 10 });
  tone(233, { type: "square", start: 0.01, dur: 0.12, gain: 0.06, freqEnd: 180, release: 0.08 });
  debris(3, 0.3, 0.08);
}

function playImpactLight() {
  tone(200, { type: "sine", dur: 0.14, gain: 0.3, freqEnd: 80, exp: true, attack: 0.002, release: 0.08 });
  noiseBurst({ dur: 0.1, gain: 0.22, cutoff: 3500, cutoffEnd: 600 });
}

function playUiConfirm() {
  tone(660, { type: "square", dur: 0.05, gain: 0.1, release: 0.02 });
  tone(990, { type: "square", start: 0.05, dur: 0.09, gain: 0.11, release: 0.05 });
  tone(1980, { type: "triangle", start: 0.05, dur: 0.07, gain: 0.04, release: 0.04 });
}

function playUiBack() {
  tone(660, { type: "square", dur: 0.05, gain: 0.1, release: 0.02 });
  tone(440, { type: "square", start: 0.05, dur: 0.08, gain: 0.1, release: 0.05 });
}

function playUiHover() {
  tone(1500, { type: "sine", dur: 0.03, gain: 0.05, attack: 0.002, release: 0.02 });
}

// Major pentatonic steps, so climbing combos always sound consonant.
const PENTA = [0, 2, 4, 7, 9];
function playCombo(opts) {
  const level = Math.max(1, Math.min(30, Math.floor(+opts.level || 1)));
  const step = level - 1;
  const semis = Math.floor(step / 5) * 12 + PENTA[step % 5];
  const base = 523.25 * Math.pow(2, Math.min(semis, 24) / 12);
  tone(base, { type: "square", dur: 0.06, gain: 0.12, attack: 0.002, release: 0.03 });
  tone(base * 1.5, { type: "square", start: 0.05, dur: 0.1, gain: 0.11, release: 0.06 });
  tone(base * 3, { type: "triangle", start: 0.05, dur: 0.12, gain: 0.05, release: 0.08 });
  if (level >= 5) tone(base * 2, { type: "triangle", start: 0.1, dur: 0.14, gain: 0.08, release: 0.1 });
}

function playPowerup() {
  const notes = [523.25, 659.25, 783.99, 1046.5, 1318.5];
  notes.forEach((f, i) => {
    tone(f, { type: "square", start: i * 0.045, dur: 0.08, gain: 0.11, release: 0.04 });
    tone(f * 2, { type: "triangle", start: i * 0.045 + 0.01, dur: 0.07, gain: 0.04, release: 0.04 });
  });
  tone(300, { type: "sawtooth", dur: 0.32, gain: 0.07, freqEnd: 1600, exp: true, release: 0.1 });
  noiseBurst({ start: 0.1, dur: 0.3, gain: 0.08, cutoff: 6000, cutoffEnd: 9000, type: "highpass" });
}

function playRoadblockWarn() {
  for (let i = 0; i < 3; i++) {
    const st = i * 0.26;
    tone(587, { type: "sawtooth", start: st, dur: 0.12, gain: 0.1, release: 0.03 });
    tone(587 * 1.005, { type: "square", start: st, dur: 0.12, gain: 0.06, release: 0.03 });
    tone(440, { type: "sawtooth", start: st + 0.13, dur: 0.12, gain: 0.1, release: 0.03 });
    tone(440 * 1.005, { type: "square", start: st + 0.13, dur: 0.12, gain: 0.06, release: 0.03 });
  }
}

function playThunderClose() {
  duck(0.3, 1.5);
  noiseBurst({ dur: 0.12, gain: 0.45, cutoff: 1500, cutoffEnd: 6000, type: "highpass" });
  noiseBurst({ start: 0.02, dur: 2.8, gain: 0.55, cutoff: 900, cutoffEnd: 60, attack: 0.06 });
  noiseBurst({ start: 0.5, dur: 1.8, gain: 0.3, cutoff: 300, cutoffEnd: 50, attack: 0.2 });
  tone(55, { type: "sine", start: 0.02, dur: 1.2, gain: 0.3, freqEnd: 30, exp: true, attack: 0.05, release: 0.8 });
}

function playCountdown(opts) {
  if (opts.final) {
    tone(1046.5, { type: "square", dur: 0.42, gain: 0.16, release: 0.2 });
    tone(523.25, { type: "triangle", dur: 0.42, gain: 0.14, release: 0.2 });
    tone(2093, { type: "triangle", dur: 0.3, gain: 0.04, release: 0.15 });
  } else {
    tone(523.25, { type: "square", dur: 0.14, gain: 0.15, release: 0.06 });
    tone(1046.5, { type: "triangle", dur: 0.1, gain: 0.04, release: 0.05 });
  }
}

function playAchievement() {
  const seq = [523.25, 659.25, 783.99, 1046.5];
  seq.forEach((f, i) => tone(f, { type: "square", start: i * 0.09, dur: 0.1, gain: 0.12, release: 0.04 }));
  // Held major chord
  for (const f of [523.25, 659.25, 783.99, 1046.5]) {
    tone(f, { type: "triangle", start: 0.36, dur: 0.6, gain: 0.08, attack: 0.01, release: 0.35 });
  }
  tone(2093, { type: "square", start: 0.36, dur: 0.25, gain: 0.03, release: 0.15 });
  noiseBurst({ start: 0.36, dur: 0.5, gain: 0.05, cutoff: 7000, cutoffEnd: 10000, type: "highpass" });
}

/* ------------------------------------------------------------------ loops */

function startGasFill() {
  if (gasFillNodes) return;
  const ctx = ensureBus();
  if (!ctx || !bus) return;
  resumeAudio();

  const osc = ctx.createOscillator();
  osc.type = "triangle";
  osc.frequency.value = 140;

  const lfo = ctx.createOscillator();
  lfo.type = "sine";
  lfo.frequency.value = 7;
  const lfoGain = ctx.createGain();
  lfoGain.gain.value = 28;
  lfo.connect(lfoGain);
  lfoGain.connect(osc.frequency);

  const noise = noiseSource(ctx, true);
  const nFilter = ctx.createBiquadFilter();
  nFilter.type = "bandpass";
  nFilter.frequency.value = 420;
  nFilter.Q.value = 2.5;
  const nGain = ctx.createGain();
  nGain.gain.value = 0.05;

  const g = ctx.createGain();
  g.gain.value = 0;
  const now = ctx.currentTime;
  g.gain.setValueAtTime(0, now);
  g.gain.linearRampToValueAtTime(0.2, now + 0.06);

  osc.connect(g);
  noise.connect(nFilter);
  nFilter.connect(nGain);
  nGain.connect(g);
  g.connect(bus);

  osc.start(now);
  lfo.start(now);
  startNoise(noise, now);

  // Slow rise so the fill “climbs” while held
  osc.frequency.linearRampToValueAtTime(210, now + 4);

  gasFillNodes = { srcs: [osc, lfo, noise], g, all: [osc, lfo, noise, g, nGain, nFilter, lfoGain] };
}

function stopLoop(nodes, fade = 0.05) {
  if (!nodes) return;
  const ctx = getAudioContext();
  const now = ctx ? ctx.currentTime : 0;
  if (ctx) glide(nodes.g.gain, 0, now, fade / 3);
  const stopAt = now + fade + 0.04;
  for (const s of nodes.srcs) {
    try { s.stop(stopAt); } catch (_) { /* ignore */ }
  }
  setTimeout(() => {
    for (const n of nodes.all) {
      try { n?.disconnect(); } catch (_) { /* ignore */ }
    }
  }, (fade + 0.1) * 1000);
}

function stopGasFill() {
  const n = gasFillNodes;
  gasFillNodes = null;
  stopLoop(n, 0.05);
}

function startHelicopter() {
  if (heliNodes) return;
  const ctx = ensureBus();
  if (!ctx || !bus) return;
  const now = ctx.currentTime;
  // Rotor chop: low noise amplitude-modulated at blade-pass rate (~13 Hz), plus a thumpy sine.
  const noise = noiseSource(ctx, true);
  const lp = ctx.createBiquadFilter();
  lp.type = "lowpass";
  lp.frequency.value = 520;
  lp.Q.value = 1.2;
  const vca = ctx.createGain();
  vca.gain.value = 0.45;
  const thump = ctx.createOscillator();
  thump.type = "sine";
  thump.frequency.value = 52;
  thump.connect(vca);
  const lfo = ctx.createOscillator();
  lfo.type = "triangle";
  lfo.frequency.value = 13;
  const depth = ctx.createGain();
  depth.gain.value = 0.42;
  lfo.connect(depth);
  depth.connect(vca.gain);
  // Turbine whine
  const whine = ctx.createOscillator();
  whine.type = "sine";
  whine.frequency.value = 1850;
  const whineG = ctx.createGain();
  whineG.gain.value = 0.012;
  whine.connect(whineG);

  const g = ctx.createGain();
  g.gain.setValueAtTime(0, now);
  g.gain.setTargetAtTime(0.55, now, 0.4);
  noise.connect(lp);
  lp.connect(vca);
  vca.connect(g);
  whineG.connect(g);
  g.connect(bus);
  startNoise(noise, now);
  thump.start(now);
  lfo.start(now);
  whine.start(now);
  heliNodes = { srcs: [noise, thump, lfo, whine], g, all: [noise, lp, vca, thump, lfo, depth, whine, whineG, g] };
}

function stopHelicopter() {
  const n = heliNodes;
  heliNodes = null;
  stopLoop(n, 0.6);
}

const ONE_SHOTS = {
  coin: playCoin,
  gasFull: playGasFull,
  gasLow: playGasLow,
  gasCritical: playGasCritical,
  crash: playCrash,
  arrested: playArrested,
  boost: playBoost,
  nearMiss: playNearMiss,
  uiBlip: playUiBlip,
  whoosh: playWhoosh,
  impactHeavy: playImpactHeavy,
  impactLight: playImpactLight,
  uiConfirm: playUiConfirm,
  uiBack: playUiBack,
  uiHover: playUiHover,
  combo: playCombo,
  powerup: playPowerup,
  roadblockWarn: playRoadblockWarn,
  thunderClose: playThunderClose,
  countdown: playCountdown,
  achievement: playAchievement,
};

/**
 * Play a named SFX. Loops (`gasFill`, `helicopter`) keep going until stopSfx(id).
 * @param {string} id one of SFX_CATALOG ids
 * @param {{ level?: number, final?: boolean, pan?: number }} [opts] per-sound options
 */
export function playSfx(id, opts) {
  unlockAudio();
  if (!ensureBus()) return;
  resumeAudio();

  if (id === "gasFill") {
    startGasFill();
    return;
  }
  if (id === "helicopter") {
    startHelicopter();
    return;
  }
  const fn = ONE_SHOTS[id];
  if (fn) fn(opts && typeof opts === "object" ? opts : {});
}

/**
 * Stop a looping SFX (`gasFill` or `helicopter`). No id → stop all loops.
 * @param {string} [id]
 */
export function stopSfx(id) {
  if (!id || id === "gasFill") stopGasFill();
  if (!id || id === "helicopter") stopHelicopter();
}

/** Stop all loops (e.g. on run end). */
export function stopAllSfx() {
  stopGasFill();
  stopHelicopter();
}

/** Unlock the shared AudioContext (call inside a user gesture). */
export function unlockSfxAudio() {
  return unlockAudio();
}

export { unlockAudio, resumeAudio };
