/**
 * Small shared helpers for the procedural audio modules (internal — not part of the facade).
 * Everything here is allocation-light: one cached noise buffer per context, click-free ramps,
 * and auto-disconnect for one-shot nodes so the graph never grows without bound.
 */

/** @param {number} v @param {number} [lo] @param {number} [hi] */
export function clamp(v, lo = 0, hi = 1) {
  v = +v;
  if (!Number.isFinite(v)) return lo;
  return v < lo ? lo : v > hi ? hi : v;
}

/**
 * Click-free move of an AudioParam toward `value` (exponential approach, time-constant `tc`).
 * Holds the current value first so a pending ramp never jumps.
 * @param {AudioParam} param @param {number} value @param {number} t @param {number} [tc]
 */
export function glide(param, value, t, tc = 0.03) {
  try {
    if (param.cancelAndHoldAtTime) param.cancelAndHoldAtTime(t);
    else {
      const cur = param.value;
      param.cancelScheduledValues(t);
      param.setValueAtTime(cur, t);
    }
    param.setTargetAtTime(value, t, Math.max(0.001, tc));
  } catch (_) {
    try { param.value = value; } catch (__) { /* ignore */ }
  }
}

const noiseCache = new WeakMap();
/**
 * Two seconds of stereo white noise, generated once per AudioContext and shared by every voice.
 * @param {BaseAudioContext} ctx @returns {AudioBuffer}
 */
export function noiseBuffer(ctx) {
  let buf = noiseCache.get(ctx);
  if (buf) return buf;
  const len = Math.floor(ctx.sampleRate * 2);
  buf = ctx.createBuffer(2, len, ctx.sampleRate);
  for (let ch = 0; ch < 2; ch++) {
    const d = buf.getChannelData(ch);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
  }
  noiseCache.set(ctx, buf);
  return buf;
}

const brownCache = new WeakMap();
/** Four seconds of mono brown (1/f²) noise — low rumble beds. */
export function brownBuffer(ctx) {
  let buf = brownCache.get(ctx);
  if (buf) return buf;
  const len = Math.floor(ctx.sampleRate * 4);
  buf = ctx.createBuffer(1, len, ctx.sampleRate);
  const d = buf.getChannelData(0);
  let last = 0;
  for (let i = 0; i < len; i++) {
    last = (last + 0.02 * (Math.random() * 2 - 1)) / 1.02;
    d[i] = last * 3.5;
  }
  // Fade the loop seam so looping never clicks.
  const fade = Math.min(2048, len >> 2);
  for (let i = 0; i < fade; i++) {
    const k = i / fade;
    d[len - 1 - i] = d[len - 1 - i] * k + d[i] * (1 - k);
  }
  brownCache.set(ctx, buf);
  return buf;
}

/**
 * Disconnect every node once `src` ends (one-shot hygiene).
 * @param {AudioScheduledSourceNode} src @param {...AudioNode} nodes
 */
export function autoDispose(src, ...nodes) {
  src.onended = () => {
    try { src.disconnect(); } catch (_) { /* ignore */ }
    for (const n of nodes) {
      try { n.disconnect(); } catch (_) { /* ignore */ }
    }
  };
}

/** A noise source starting at a random offset in the shared buffer. */
export function noiseSource(ctx, loop = false) {
  const src = ctx.createBufferSource();
  src.buffer = noiseBuffer(ctx);
  src.loop = loop;
  return src;
}

/** Start a noise source at a random offset (decorrelates simultaneous hits). */
export function startNoise(src, t, dur) {
  const off = Math.random() * 1.5;
  if (dur != null && !src.loop) src.start(t, off, dur);
  else src.start(t, off);
}

/** StereoPannerNode where available (Safari 14.1+), else a pass-through gain with a fake .pan. */
export function makePanner(ctx) {
  if (ctx.createStereoPanner) return ctx.createStereoPanner();
  const g = ctx.createGain();
  g.pan = { value: 0, setValueAtTime() {}, linearRampToValueAtTime() {}, setTargetAtTime() {}, cancelScheduledValues() {} };
  return g;
}

/** Deterministic PRNG (mulberry32). @param {number} seed */
export function rng(seed) {
  let a = (seed >>> 0) || 0x9e3779b9;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** MIDI note → Hz. */
export function mtof(m) {
  return 440 * Math.pow(2, (m - 69) / 12);
}
