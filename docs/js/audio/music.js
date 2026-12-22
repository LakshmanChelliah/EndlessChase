/**
 * Adaptive procedural music — dark synthwave chase score on the mixer "music" bus.
 *
 * Lookahead scheduler (setInterval 25 ms, schedules 16th-note steps up to 120 ms ahead on the
 * AudioContext clock → sample-accurate, immune to frame hitches). Four layers crossfade by
 * smoothed intensity:
 *   L0 pad + drone (always)   L1 bass arpeggio (≥0.15)   L2 drums (≥0.4)   L3 lead arp + extra perc (≥0.7)
 * Layers whose gain is ~0 are not scheduled at all, so low intensity costs almost nothing.
 * Seeded: key root, tempo (120–128), progression (minor: i–VI–III–VII and friends), patterns.
 */

import { getBus, getMixerContext } from "./mixer.js?v=201";
import { clamp, glide, rng, mtof, noiseSource, startNoise, autoDispose } from "./util.js?v=201";

const LOOKAHEAD = 0.12;
const TICK_MS = 25;
const MINOR = [0, 2, 3, 5, 7, 8, 10];
const PROGS = [
  [0, 5, 2, 6], // i – VI – III – VII
  [0, 6, 5, 6], // i – VII – VI – VII
  [0, 3, 5, 6], // i – iv – VI – VII
  [5, 6, 0, 0], // VI – VII – i – i
  [0, 2, 6, 5], // i – III – VII – VI
];
const BASS_PATS = [
  [0, null, 12, null, 0, null, 12, null, 0, null, 12, null, 0, null, 12, 7],
  [0, 0, 12, 0, 0, 0, 12, 0, 0, 0, 12, 0, 0, 7, 12, 0],
  [0, null, 0, 12, 0, null, 7, 12, 0, null, 0, 12, 0, 10, 7, 12],
  [0, 0, null, 0, 12, 0, null, 0, 0, 0, null, 0, 12, 0, 7, 0],
];
const ARP_PATS = [
  [0, 1, 2, 3, 2, 1, 0, 1, 2, 3, 2, 1, 0, 1, 2, 3],
  [0, 2, 1, 3, 0, 2, 1, 3, 0, 2, 1, 3, 2, 1, 3, 2],
  [3, 2, 1, 0, 3, 2, 1, 0, 1, 2, 3, 2, 1, 2, 3, 0],
];
const THRESH = [0, 0.15, 0.4, 0.7];

let ctx = null;
let N = null; // persistent nodes
let timer = null;
let playing = false;
let stopTimer = null;
let step = 0;
let bar = 0;
let nextTime = 0;
let intensityTarget = 0.3;
let intensity = 0.3;
let lastTickT = 0;
let appliedI = -1;
let seed = 1;
let cfg = null;
let pendingCfg = null;

function makeCfg(s) {
  const r = rng(s);
  return {
    root: 40 + Math.floor(r() * 8), // E2..B2
    bpm: 120 + Math.floor(r() * 9),
    prog: PROGS[Math.floor(r() * PROGS.length)],
    bass: BASS_PATS[Math.floor(r() * BASS_PATS.length)],
    arp: ARP_PATS[Math.floor(r() * ARP_PATS.length)],
    leadOct: r() < 0.5 ? 24 : 36,
    hatSwing: r() * 0.12,
  };
}
cfg = makeCfg(seed);

/**
 * Choose key / tempo / progression / patterns from a run seed. Applies at the next bar line
 * when playing so the change is musical.
 * @param {number} n any integer seed (e.g. the run's world seed)
 */
export function setMusicSeed(n) {
  seed = (Math.floor(+n) || 0) >>> 0;
  const c = makeCfg(seed ^ 0x5eed);
  if (playing) pendingCfg = c; else cfg = c;
}

function chordTones(deg) {
  return [deg, deg + 2, deg + 4].map((d) => MINOR[d % 7] + 12 * Math.floor(d / 7));
}

function build() {
  ctx = getMixerContext();
  const bus = getBus("music");
  if (!ctx || !bus) return false;
  if (N && N.ctx === ctx) return true;
  const g = (v) => { const x = ctx.createGain(); x.gain.value = v; return x; };
  const out = g(0);
  const layersSum = g(1);
  const layers = [g(0), g(0), g(0), g(0)];
  const padFilter = ctx.createBiquadFilter();
  padFilter.type = "lowpass"; padFilter.frequency.value = 900; padFilter.Q.value = 0.8;
  const padPump = g(1);
  const bassFilter = ctx.createBiquadFilter();
  bassFilter.type = "lowpass"; bassFilter.frequency.value = 700; bassFilter.Q.value = 5;
  const hatHP = ctx.createBiquadFilter();
  hatHP.type = "highpass"; hatHP.frequency.value = 7000;
  const snareBP = ctx.createBiquadFilter();
  snareBP.type = "bandpass"; snareBP.frequency.value = 1800; snareBP.Q.value = 0.7;
  const leadFilter = ctx.createBiquadFilter();
  leadFilter.type = "lowpass"; leadFilter.frequency.value = 2600; leadFilter.Q.value = 1.5;
  const delay = ctx.createDelay(1.0);
  const fb = g(0.38);
  const wet = g(0.32);
  const sting = g(0.9);

  padFilter.connect(padPump); padPump.connect(layers[0]);
  bassFilter.connect(layers[1]);
  hatHP.connect(layers[2]); snareBP.connect(layers[2]);
  leadFilter.connect(layers[3]); leadFilter.connect(delay);
  delay.connect(fb); fb.connect(delay); delay.connect(wet); wet.connect(layers[3]);
  for (const l of layers) l.connect(layersSum);
  layersSum.connect(out);
  out.connect(bus);
  sting.connect(bus);
  N = { ctx, out, layersSum, layers, padFilter, padPump, bassFilter, hatHP, snareBP, leadFilter, delay, fb, wet, sting };
  return true;
}

/* ---------------------------------------------------------------- voices */

function osc(type, freq, t, dur, peak, dest, { attack = 0.005, release = 0.05, detune = 0, freqEnd = null } = {}) {
  const o = ctx.createOscillator();
  o.type = type;
  o.frequency.setValueAtTime(freq, t);
  if (freqEnd) o.frequency.exponentialRampToValueAtTime(freqEnd, t + dur);
  if (detune) o.detune.value = detune;
  const e = ctx.createGain();
  e.gain.setValueAtTime(0.0001, t);
  e.gain.linearRampToValueAtTime(peak, t + attack);
  e.gain.setValueAtTime(peak, t + Math.max(attack, dur - release));
  e.gain.linearRampToValueAtTime(0.0001, t + dur);
  o.connect(e); e.connect(dest);
  o.start(t); o.stop(t + dur + 0.02);
  autoDispose(o, e);
}

function hit(t, dur, peak, dest) {
  const s = noiseSource(ctx);
  const e = ctx.createGain();
  e.gain.setValueAtTime(peak, t);
  e.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  s.connect(e); e.connect(dest);
  startNoise(s, t, dur + 0.02);
  autoDispose(s, e);
}

function kick(t) {
  osc("sine", 150, t, 0.32, 0.9, N.layers[2], { attack: 0.002, release: 0.2, freqEnd: 42 });
  // Sidechain-style pump on the pad (classic synthwave breathing).
  const p = N.padPump.gain;
  p.setTargetAtTime(0.45, t, 0.004);
  p.setTargetAtTime(1, t + 0.03, 0.11);
}
function snare(t, clap) {
  hit(t, clap ? 0.12 : 0.18, clap ? 0.35 : 0.5, N.snareBP);
  osc("triangle", 190, t, 0.1, 0.25, N.layers[2], { attack: 0.002, release: 0.07, freqEnd: 140 });
  if (clap) { hit(t + 0.012, 0.1, 0.25, N.snareBP); hit(t + 0.024, 0.14, 0.3, N.snareBP); }
}
function hat(t, open) { hit(t, open ? 0.22 : 0.045, open ? 0.16 : 0.2, N.hatHP); }
function tom(t, f) { osc("sine", f, t, 0.22, 0.45, N.layers[3], { attack: 0.002, release: 0.15, freqEnd: f * 0.6 }); }

/* ---------------------------------------------------------------- sequencer */

function scheduleStep(s, t) {
  const sp = 60 / cfg.bpm / 4;
  const barIdx = bar % 4;
  const deg = cfg.prog[barIdx];
  const tones = chordTones(deg);
  let chordRoot = tones[0];
  if (chordRoot > 7) chordRoot -= 12;
  const lg = N.layers.map((l, i) => (i === 0 ? 1 : levelFor(i)));

  // L0 pad: once per bar, overlapping bars crossfade.
  if (s === 0) {
    const dur = sp * 16 + 0.35;
    for (const tn of tones) {
      const f = mtof(cfg.root + 12 + tn);
      osc("sawtooth", f, t, dur, 0.07, N.padFilter, { attack: 0.35, release: 0.45, detune: -8 });
      osc("sawtooth", f, t, dur, 0.07, N.padFilter, { attack: 0.35, release: 0.45, detune: 8 });
    }
    osc("sine", mtof(cfg.root + chordRoot), t, dur, 0.22, N.layers[0], { attack: 0.3, release: 0.5 });
  }
  // L1 bass
  if (lg[1] > 0.01) {
    const off = cfg.bass[s];
    if (off != null) {
      osc("sawtooth", mtof(cfg.root + chordRoot + off), t, sp * 0.9, 0.3, N.bassFilter, { attack: 0.004, release: sp * 0.5 });
    }
  }
  // L2 drums
  if (lg[2] > 0.01) {
    const fourFloor = intensity > 0.6;
    if (s === 0 || s === 8 || (fourFloor && (s === 4 || s === 12))) kick(t);
    if (s === 4 || s === 12) snare(t, intensity > 0.75);
    const hatOn = intensity > 0.55 ? true : s % 4 === 2;
    if (hatOn) hat(t + (s % 2 ? cfg.hatSwing * sp : 0), false);
  }
  // L3 lead arp + extra percussion
  if (lg[3] > 0.01) {
    const four = [tones[0], tones[1], tones[2], tones[0] + 12];
    const tn = four[cfg.arp[s]];
    osc("square", mtof(cfg.root + cfg.leadOct + tn), t, sp * 0.8, 0.06, N.leadFilter, { attack: 0.003, release: sp * 0.5 });
    if (s % 4 === 2) hat(t, true);
    if (barIdx === 3 && s >= 12) tom(t, [220, 180, 150, 120][s - 12]);
  }
}

function levelFor(i) {
  return clamp((intensity - THRESH[i]) / 0.15);
}

function tick() {
  if (!ctx || !N) return;
  const now = ctx.currentTime;
  const dt = Math.min(0.5, Math.max(0, now - lastTickT));
  lastTickT = now;
  // Smooth intensity (~1.2 s time constant) so layers breathe in rather than snap.
  intensity += (intensityTarget - intensity) * (1 - Math.exp(-dt / 1.2));
  // Only touch params when they moved (keeps the automation timeline tiny).
  if (Math.abs(intensity - appliedI) > 0.004) {
    appliedI = intensity;
    for (let i = 1; i < 4; i++) glide(N.layers[i].gain, levelFor(i), now, 0.25);
    glide(N.padFilter.frequency, 700 + intensity * 2200, now, 0.4);
    glide(N.bassFilter.frequency, 450 + intensity * 1100, now, 0.4);
  }

  if (nextTime < now - 0.05) nextTime = now + 0.05; // resumed after suspension: skip, don't burst
  const sp = () => 60 / cfg.bpm / 4;
  while (nextTime < now + LOOKAHEAD) {
    if (step === 0 && pendingCfg) { cfg = pendingCfg; pendingCfg = null; }
    if (playing) scheduleStep(step, nextTime);
    nextTime += sp();
    step = (step + 1) % 16;
    if (step === 0) bar++;
  }
  // Delay time tracks tempo (dotted 8th).
  if (N.delayBpm !== cfg.bpm) { N.delayBpm = cfg.bpm; glide(N.delay.delayTime, sp() * 3, now, 0.1); }
}

/**
 * Start (or resume) the score with a fade-in. Idempotent. Call after audio unlock.
 * @param {number} [fadeSec] fade-in length (default 1.5 s)
 */
export function startMusic(fadeSec = 1.5) {
  if (!build()) return;
  if (stopTimer) { clearTimeout(stopTimer); stopTimer = null; }
  const now = ctx.currentTime;
  glide(N.out.gain, 1, now, Math.max(0.01, fadeSec / 3));
  if (playing && timer) return;
  playing = true;
  if (!timer) {
    step = 0; bar = 0;
    nextTime = now + 0.06;
    lastTickT = now;
    appliedI = -1;
    timer = setInterval(tick, TICK_MS);
    tick();
  }
}

/**
 * Fade the score out and stop scheduling.
 * @param {number} [fadeSec] fade-out length (default 1 s)
 */
export function stopMusic(fadeSec = 1) {
  if (!N || !ctx) { playing = false; return; }
  const f = Math.max(0.02, +fadeSec || 0);
  glide(N.out.gain, 0, ctx.currentTime, f / 4);
  if (stopTimer) clearTimeout(stopTimer);
  stopTimer = setTimeout(() => {
    stopTimer = null;
    playing = false;
    if (timer) { clearInterval(timer); timer = null; }
  }, f * 1000 + 200);
}

/**
 * Target intensity (0 calm … 1 full chase). Smoothed internally — call as often as you like.
 * @param {number} v 0..1
 */
export function setMusicIntensity(v) {
  intensityTarget = clamp(v);
}

/** True while the scheduler is running. */
export function isMusicPlaying() {
  return playing && !!timer;
}

/**
 * Musical one-shot in the current key, on the music bus (plays even if the score is stopped).
 * Briefly ducks the score underneath.
 * @param {"bust"|"wreck"|"nearMiss"|"milestone"|"boost"} kind
 */
export function musicStinger(kind) {
  if (!build()) return;
  const t = ctx.currentTime + 0.01;
  const r = cfg.root;
  const dest = N.sting;
  const localDuck = (amt, sec) => {
    const p = N.layersSum.gain;
    glide(p, 1 - amt, t, 0.03);
    p.setTargetAtTime(1, t + sec, 0.4);
  };
  const triad = (base, minor) => [0, minor ? 3 : 4, 7].map((x) => mtof(base + x));
  switch (kind) {
    case "bust": {
      localDuck(0.85, 2.2);
      // Dissonant falling brass-ish cluster + low boom.
      for (const x of [0, 1, 6, 12]) {
        osc("sawtooth", mtof(r + 12 + x), t, 1.6, 0.06, dest, { attack: 0.01, release: 1.0, freqEnd: mtof(r + x) });
      }
      osc("sine", 70, t, 1.4, 0.6, dest, { attack: 0.004, release: 1.0, freqEnd: 30 });
      break;
    }
    case "wreck": {
      localDuck(0.8, 1.6);
      // "Tape stop" chord: minor triad sliding down an octave.
      for (const f of triad(r + 24, true)) {
        osc("sawtooth", f, t, 0.9, 0.06, dest, { attack: 0.005, release: 0.4, freqEnd: f / 2.2 });
      }
      osc("sine", 90, t, 0.8, 0.5, dest, { attack: 0.003, release: 0.6, freqEnd: 32 });
      break;
    }
    case "nearMiss": {
      const fs = triad(r + 36, true);
      fs.forEach((f, i) => osc("square", f, t + i * 0.035, 0.12, 0.04, dest, { release: 0.08 }));
      osc("triangle", mtof(r + 48), t + 0.1, 0.18, 0.03, dest, { release: 0.12 });
      break;
    }
    case "milestone": {
      localDuck(0.35, 1.2);
      const seq = [0, 3, 7, 12, 15, 19].map((x) => mtof(r + 24 + x));
      seq.forEach((f, i) => osc("square", f, t + i * 0.07, 0.16, 0.05, dest, { release: 0.1 }));
      for (const f of triad(r + 24, false)) osc("sawtooth", f, t + 0.42, 0.9, 0.04, dest, { attack: 0.02, release: 0.6 });
      break;
    }
    case "boost": {
      // Noise riser + power fifth.
      const s = noiseSource(ctx);
      const bp = ctx.createBiquadFilter();
      bp.type = "bandpass"; bp.Q.value = 2;
      bp.frequency.setValueAtTime(400, t);
      bp.frequency.exponentialRampToValueAtTime(6000, t + 0.45);
      const e = ctx.createGain();
      e.gain.setValueAtTime(0.0001, t);
      e.gain.linearRampToValueAtTime(0.25, t + 0.4);
      e.gain.linearRampToValueAtTime(0.0001, t + 0.5);
      s.connect(bp); bp.connect(e); e.connect(dest);
      startNoise(s, t, 0.52);
      autoDispose(s, bp, e);
      for (const x of [0, 7, 12]) osc("sawtooth", mtof(r + 12 + x), t + 0.42, 0.5, 0.06, dest, { attack: 0.005, release: 0.35 });
      break;
    }
    default:
      break;
  }
}

/** Debug snapshot. */
export function getMusicDebug() {
  return { playing: isMusicPlaying(), intensity: +intensity.toFixed(3), target: intensityTarget, bpm: cfg.bpm, root: cfg.root, prog: cfg.prog, bar, seed };
}
