/**
 * Procedural police siren (Web Audio API) — alternating hi/lo yelp.
 *
 * Flow: unlockSirenAudio() inside Play/Retry gesture → startSiren() →
 * setSirenVolume() from heat bar (see SIREN_* in constants.js).
 * Invariant: AudioContext must be created/resumed in a user gesture (iOS).
 * Shares AudioContext with sfx.js via audio.js; output → mixer "siren" bus
 * (js/audio/mixer.js) through a stereo panner so setSirenSpatial() can place it.
 */

import {
  ensureAudioContext, unlockAudio, resumeAudio, getAudioContext,
} from "./audio.js?v=200";
import { getBus } from "./audio/mixer.js?v=200";
import { clamp, glide, makePanner } from "./audio/util.js?v=200";

let master = null;
let osc = null;
let oscGain = null;
let yelpTimer = null;
let playing = false;
let hiTone = true;
let targetVol = 0;
let appliedVol = -1;
let panner = null;
let filter = null;
/** Spatial state (persisted across start/stop so a rebuilt voice keeps its placement). */
const spatial = { pan: 0, dist01: 0, closingSpeed01: 0 };

const FREQ_LO = 680;
const FREQ_HI = 980;
const YELP_MS = 280;
/** Peak output level (0–1). Kept high so the chase is obvious on phone speakers. */
const MAX_GAIN = 0.9;
const VOL_EPS = 0.01;

function ensureMaster() {
  const ctx = ensureAudioContext();
  if (!ctx) return null;
  if (!master) {
    master = ctx.createGain();
    master.gain.value = 0;
    panner = makePanner(ctx);
    master.connect(panner);
    panner.connect(getBus("siren") || ctx.destination);
  }
  return ctx;
}

/** @deprecated Prefer unlockAudio from audio.js; kept for call-site compat. */
export function unlockSirenAudio() {
  return unlockAudio();
}

/** @deprecated Prefer resumeAudio from audio.js; kept for call-site compat. */
export function resumeSirenAudio() {
  resumeAudio();
}

function buildGraph() {
  const ctx = getAudioContext();
  if (!ctx || !master) return;

  teardownNodes();

  osc = ctx.createOscillator();
  osc.type = "square";
  osc.frequency.value = FREQ_HI;

  oscGain = ctx.createGain();
  oscGain.gain.value = 0.55;

  filter = ctx.createBiquadFilter();
  filter.type = "lowpass";
  filter.frequency.value = 3200;
  filter.Q.value = 0.5;

  osc.connect(filter);
  filter.connect(oscGain);
  oscGain.connect(master);

  const t = ctx.currentTime;
  osc.start(t);
  hiTone = true;
  applySpatial(true);
  scheduleYelp();
}

function scheduleYelp() {
  clearYelp();
  yelpTimer = setInterval(() => {
    const ctx = getAudioContext();
    if (!osc || !ctx) return;
    hiTone = !hiTone;
    const f = hiTone ? FREQ_HI : FREQ_LO;
    try {
      const now = ctx.currentTime;
      // Short glide between tones (real sirens slew; avoids a hard edge).
      osc.frequency.cancelScheduledValues(now);
      osc.frequency.setValueAtTime(osc.frequency.value, now);
      osc.frequency.setTargetAtTime(f, now, 0.012);
    } catch (_) { /* ignore */ }
  }, YELP_MS);
}

function clearYelp() {
  if (yelpTimer != null) {
    clearInterval(yelpTimer);
    yelpTimer = null;
  }
}

function teardownNodes(fadeSec = 0) {
  clearYelp();
  const o = osc;
  const g = oscGain;
  const f = filter;
  osc = null;
  oscGain = null;
  filter = null;
  const ctx = getAudioContext();
  const t = ctx ? ctx.currentTime : 0;
  if (fadeSec > 0 && g && ctx) {
    // Fade this voice only (master stays free for an immediate restart).
    glide(g.gain, 0, t, fadeSec / 4);
  }
  try {
    if (o) {
      o.onended = () => {
        for (const n of [o, f, g]) { try { n?.disconnect(); } catch (_) { /* ignore */ } }
      };
      o.stop(t + fadeSec + 0.01);
    }
  } catch (_) { /* ignore */ }
}

/** Begin the looping siren (idempotent). */
export function startSiren() {
  unlockAudio();
  if (!ensureMaster()) return;
  resumeAudio();
  if (playing) return;
  buildGraph();
  playing = true;
  appliedVol = -1;
  const ctx = getAudioContext();
  glide(master.gain, 0, ctx.currentTime, 0.005);
}

/** Stop and tear down the siren. */
export function stopSiren() {
  targetVol = 0;
  appliedVol = -1;
  if (!playing) return;
  playing = false;
  teardownNodes(0.08);
}

/**
 * @param {number} level 0–1 desired loudness
 */
export function setSirenVolume(level) {
  targetVol = Math.max(0, Math.min(1, level));
  const ctx = getAudioContext();
  if (!playing || !ctx || !master) return;
  resumeAudio();
  const next = targetVol * MAX_GAIN;
  if (Math.abs(next - appliedVol) < VOL_EPS) return;
  const now = ctx.currentTime;
  try {
    master.gain.cancelScheduledValues(now);
    const cur = appliedVol < 0 ? 0 : appliedVol;
    master.gain.setValueAtTime(cur, now);
    master.gain.linearRampToValueAtTime(next, now + 0.06);
  } catch (_) {
    try { master.gain.value = next; } catch (__) { /* ignore */ }
  }
  appliedVol = next;
}

export function isSirenPlaying() {
  return playing;
}

export function getSirenDebug() {
  const ctx = getAudioContext();
  return {
    playing,
    unlocked: !!ctx && ctx.state === "running",
    ctxState: ctx ? ctx.state : "none",
    targetVol: +targetVol.toFixed(3),
    appliedVol: +appliedVol.toFixed(3),
    pan: +spatial.pan.toFixed(3),
    dist01: +spatial.dist01.toFixed(3),
    closingSpeed01: +spatial.closingSpeed01.toFixed(3),
  };
}

function applySpatial(instant = false) {
  const ctx = getAudioContext();
  if (!ctx) return;
  const t = ctx.currentTime;
  const tc = instant ? 0.005 : 0.08;
  if (panner) glide(panner.pan, spatial.pan, t, tc);
  // Doppler: approaching → sharper (up to ~+70 cents), receding → flatter.
  if (osc) glide(osc.detune, spatial.closingSpeed01 * 70, t, instant ? 0.005 : 0.15);
  // Distance → air absorption (far sirens lose their top end).
  if (filter) glide(filter.frequency, 3200 - spatial.dist01 * 2200, t, tc);
}

/**
 * Place the siren in the stereo field with a subtle doppler detune.
 * Loudness stays owned by setSirenVolume(); this only colours/places it.
 * @param {{ pan?: number, dist01?: number, closingSpeed01?: number }} p
 *   pan -1 (left) … 1 (right); dist01 0 near … 1 far; closingSpeed01 -1 receding … 1 approaching
 */
export function setSirenSpatial(p = {}) {
  if (p.pan != null) spatial.pan = clamp(p.pan, -1, 1);
  if (p.dist01 != null) spatial.dist01 = clamp(p.dist01);
  if (p.closingSpeed01 != null) spatial.closingSpeed01 = clamp(p.closingSpeed01, -1, 1);
  if (playing) applySpatial(false);
}

/**
 * Volume from the HUD police distance bar (+ optional opening boost).
 *
 * `bar` is heat/100 — the same 0–100% fill shown on the police proximity meter.
 *   • bar < onset (default 60%) → silent (e.g. 30% fill = no sirens)
 *   • bar >= onset → sirens on; louder as the bar climbs (e.g. 75% > 60%)
 *
 * @param {{ bar?: number, opening?: number }} p
 * @param {{ onset?: number, volNear?: number, volOnset?: number }} [cfg]
 */
export function sirenLevelFromProximity(p, cfg = {}) {
  const onset = cfg.onset ?? 0.6;
  const volNear = cfg.volNear ?? 0.9;
  const volOnset = cfg.volOnset ?? 0.3;
  const opening = Math.max(0, Math.min(1, p.opening || 0));
  const bar = Math.max(0, Math.min(1, p.bar ?? 0));

  let barVol = 0;
  if (bar >= onset) {
    const u = (bar - onset) / Math.max(0.001, 1 - onset);
    barVol = volOnset + (volNear - volOnset) * Math.max(0, Math.min(1, u));
  }

  return Math.max(barVol, opening);
}
