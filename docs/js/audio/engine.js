/**
 * Procedural car engine — continuous voice on the mixer "engine" bus.
 *
 * Graph (13 nodes, all persistent while running):
 *   saw A ─┐
 *   saw B ─┼─► vca (firing-pulse AM) ─► shaper (soft drive) ─► lowpass ─► out ─► engine bus
 *   sub sq ┘         ▲ am osc (f/2)                     ▲ intake noise (bandpass)
 *   turbo whine (sine) ─────────────────────────────────┘
 *
 * RPM comes from a simulated 6-speed gearbox driven by speed01: rpm climbs through each gear,
 * drops on upshift (with a brief throttle cut), and the filter opens with throttle/boost.
 * AudioParams are only touched when targets move meaningfully (≤ ~30 updates/s), so the
 * automation timeline stays small even when setEngineState() is called every frame.
 */

import { getBus, getMixerContext } from "./mixer.js?v=201";
import { clamp, glide, noiseSource, startNoise, autoDispose } from "./util.js?v=201";

const IDLE_RPM = 850;
const REDLINE = 7200;
/** Upper speed01 edge of each gear (6 gears). Lower gears are short, like a real box. */
const GEAR_TOP = [0.12, 0.25, 0.4, 0.57, 0.77, 1.0];
const CYL = 4;

let ctx = null;
let n = null; // node bag
let running = false;
const st = {
  speed01: 0, throttle01: 0, boost: false, braking: false,
  gear: 0, rpm: IDLE_RPM, shiftCut: 0, lastApply: 0, lastBoostPop: -10,
  applied: { f: 0, cut: 0, gain: 0, whine: 0, noise: 0 },
};

let shaperCurve = null;
function curve() {
  if (shaperCurve) return shaperCurve;
  const k = 2.2;
  const len = 1024;
  shaperCurve = new Float32Array(len);
  for (let i = 0; i < len; i++) {
    const x = (i / (len - 1)) * 2 - 1;
    shaperCurve[i] = Math.tanh(k * x) / Math.tanh(k);
  }
  return shaperCurve;
}

function rpmToHz(rpm) {
  // 4-stroke: each cylinder fires every 2 revolutions.
  return (rpm / 60) * (CYL / 2);
}

/**
 * Start the engine voice (idempotent). Call after audio is unlocked.
 */
export function startEngine() {
  if (running) return;
  ctx = getMixerContext();
  const bus = getBus("engine");
  if (!ctx || !bus) return;
  running = true;
  const t = ctx.currentTime;
  const f0 = rpmToHz(IDLE_RPM);

  const sawA = ctx.createOscillator(); sawA.type = "sawtooth"; sawA.frequency.value = f0;
  const sawB = ctx.createOscillator(); sawB.type = "sawtooth"; sawB.frequency.value = f0; sawB.detune.value = 9;
  const sub = ctx.createOscillator(); sub.type = "square"; sub.frequency.value = f0 / 2;
  const subG = ctx.createGain(); subG.gain.value = 0.35;
  const am = ctx.createOscillator(); am.type = "sine"; am.frequency.value = f0 / 2;
  const amDepth = ctx.createGain(); amDepth.gain.value = 0.35;
  const vca = ctx.createGain(); vca.gain.value = 0.6;
  const shaper = ctx.createWaveShaper(); shaper.curve = curve(); shaper.oversample = "none";
  const lp = ctx.createBiquadFilter(); lp.type = "lowpass"; lp.frequency.value = 500; lp.Q.value = 2.2;
  const noise = noiseSource(ctx, true);
  const nbp = ctx.createBiquadFilter(); nbp.type = "bandpass"; nbp.frequency.value = 400; nbp.Q.value = 1.1;
  const nG = ctx.createGain(); nG.gain.value = 0.05;
  const whine = ctx.createOscillator(); whine.type = "sine"; whine.frequency.value = 1500;
  const whineG = ctx.createGain(); whineG.gain.value = 0;
  const out = ctx.createGain();
  out.gain.setValueAtTime(0, t);
  out.gain.setTargetAtTime(0.5, t, 0.15);

  sawA.connect(vca); sawB.connect(vca); sub.connect(subG); subG.connect(vca);
  am.connect(amDepth); amDepth.connect(vca.gain);
  vca.connect(shaper); shaper.connect(lp);
  noise.connect(nbp); nbp.connect(nG); nG.connect(lp);
  lp.connect(out);
  whine.connect(whineG); whineG.connect(out);
  out.connect(bus);

  for (const o of [sawA, sawB, sub, am, whine]) o.start(t);
  startNoise(noise, t);

  n = { sawA, sawB, sub, subG, am, amDepth, vca, shaper, lp, noise, nbp, nG, whine, whineG, out };
  st.gear = 0; st.rpm = IDLE_RPM; st.shiftCut = 0; st.lastApply = 0;
  st.applied = { f: 0, cut: 0, gain: 0, whine: 0, noise: 0 };
  apply(true);
}

/**
 * Fade out and release the engine voice.
 * @param {number} [fadeSec] fade length (default 0.35 s)
 */
export function stopEngine(fadeSec = 0.35) {
  if (!running || !n) return;
  running = false;
  const nodes = n;
  n = null;
  const t = ctx.currentTime;
  glide(nodes.out.gain, 0, t, Math.max(0.01, fadeSec / 4));
  const end = t + fadeSec + 0.05;
  for (const o of [nodes.sawA, nodes.sawB, nodes.sub, nodes.am, nodes.whine, nodes.noise]) {
    try { o.stop(end); } catch (_) { /* ignore */ }
  }
  nodes.sawA.onended = () => {
    for (const k of Object.keys(nodes)) { try { nodes[k].disconnect(); } catch (_) { /* ignore */ } }
  };
}

/**
 * Feed the engine each frame (cheap; internally rate-limited).
 * @param {{ speed01?: number, throttle01?: number, boost?: boolean, braking?: boolean }} s
 *   speed01 0..1 of top speed; throttle01 0..1 pedal; boost true while boosting (rising edge
 *   triggers engineBoostPop automatically); braking true while braking (lifts throttle).
 */
export function setEngineState(s = {}) {
  if (s.speed01 != null) st.speed01 = clamp(s.speed01);
  if (s.throttle01 != null) st.throttle01 = clamp(s.throttle01);
  if (s.braking != null) st.braking = !!s.braking;
  if (s.boost != null) {
    const b = !!s.boost;
    if (b && !st.boost) engineBoostPop();
    st.boost = b;
  }
  if (!running || !ctx) return;
  const now = ctx.currentTime;
  if (now - st.lastApply >= 0.033) apply(false);
}

/** Per-frame hook (optional — setEngineState already self-updates). */
export function engineTick() {
  if (running && ctx && ctx.currentTime - st.lastApply >= 0.033) apply(false);
}

function apply(instant) {
  const t = ctx.currentTime;
  const dt = Math.min(0.1, Math.max(0, t - st.lastApply)) || 0.033;
  st.lastApply = t;

  // --- gearbox (with hysteresis so it never hunts between gears)
  const sp = st.speed01;
  let g = st.gear;
  if (g < GEAR_TOP.length - 1 && sp > GEAR_TOP[g] + 0.01) {
    g++;
    st.shiftCut = st.throttle01 > 0.3 ? 0.14 : 0.06;
    if (st.throttle01 > 0.7 && Math.random() < 0.35) shiftCrackle();
  } else if (g > 0 && sp < GEAR_TOP[g - 1] - 0.035) {
    g--;
    st.shiftCut = 0.05;
  }
  st.gear = g;
  const lo = g === 0 ? 0 : GEAR_TOP[g - 1];
  const u = clamp((sp - lo) / Math.max(0.01, GEAR_TOP[g] - lo));
  const floor = g === 0 ? IDLE_RPM : 3000 + g * 150;
  const thr = st.braking ? 0 : st.throttle01;
  let rpm = floor + u * (REDLINE - 600 - floor) + thr * 350 + (st.boost ? 500 : 0);
  if (sp < 0.01) rpm = IDLE_RPM + thr * 2600; // revving in place
  rpm = Math.min(REDLINE, rpm);
  st.rpm = rpm;

  const cutting = st.shiftCut > 0;
  if (cutting) st.shiftCut = Math.max(0, st.shiftCut - dt);

  const load = cutting ? 0.1 : thr * (st.boost ? 1.25 : 1);
  const f = rpmToHz(rpm);
  const rpmN = (rpm - IDLE_RPM) / (REDLINE - IDLE_RPM);
  const cut = 260 + rpmN * 1500 + load * 1700;
  const gain = 0.24 + rpmN * 0.2 + load * 0.24 - (st.braking ? 0.06 : 0);
  const whine = st.boost ? 0.025 + rpmN * 0.03 : rpmN * 0.006;
  const noiseG = 0.03 + load * 0.06 + rpmN * 0.03;

  const A = st.applied;
  const pitchTc = instant ? 0.005 : cutting ? 0.07 : 0.05;
  if (instant || Math.abs(f - A.f) / Math.max(1, A.f) > 0.004) {
    glide(n.sawA.frequency, f, t, pitchTc);
    glide(n.sawB.frequency, f, t, pitchTc);
    glide(n.sub.frequency, f / 2, t, pitchTc);
    glide(n.am.frequency, f / 2, t, pitchTc);
    glide(n.nbp.frequency, 250 + f * 3, t, pitchTc);
    glide(n.whine.frequency, 900 + rpmN * 2600, t, 0.12);
    A.f = f;
  }
  if (instant || Math.abs(cut - A.cut) > 25) { glide(n.lp.frequency, cut, t, 0.06); A.cut = cut; }
  if (instant || Math.abs(gain - A.gain) > 0.01) { glide(n.vca.gain, gain * 1.4, t, cutting ? 0.02 : 0.06); A.gain = gain; }
  if (instant || Math.abs(whine - A.whine) > 0.002) { glide(n.whineG.gain, whine, t, 0.2); A.whine = whine; }
  if (instant || Math.abs(noiseG - A.noise) > 0.005) { glide(n.nG.gain, noiseG, t, 0.08); A.noise = noiseG; }
}

function burst(t, dur, gain, f0, f1, type, q, dest) {
  const src = noiseSource(ctx);
  const bq = ctx.createBiquadFilter();
  bq.type = type; bq.Q.value = q;
  bq.frequency.setValueAtTime(f0, t);
  bq.frequency.exponentialRampToValueAtTime(f1, t + dur);
  const g = ctx.createGain();
  g.gain.setValueAtTime(0.0001, t);
  g.gain.linearRampToValueAtTime(gain, t + 0.004);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  src.connect(bq); bq.connect(g); g.connect(dest);
  startNoise(src, t, dur + 0.02);
  autoDispose(src, bq, g);
}

function pop(t, gain, dest) {
  burst(t, 0.07, gain, 900, 200, "lowpass", 1, dest);
  const o = ctx.createOscillator();
  o.type = "sine";
  o.frequency.setValueAtTime(110, t);
  o.frequency.exponentialRampToValueAtTime(45, t + 0.08);
  const g = ctx.createGain();
  g.gain.setValueAtTime(0.0001, t);
  g.gain.linearRampToValueAtTime(gain * 0.9, t + 0.003);
  g.gain.exponentialRampToValueAtTime(0.0001, t + 0.09);
  o.connect(g); g.connect(dest);
  o.start(t); o.stop(t + 0.1);
  autoDispose(o, g);
}

function shiftCrackle() {
  const dest = getBus("engine");
  if (!dest) return;
  const t = ctx.currentTime + 0.02;
  pop(t, 0.3, dest);
  pop(t + 0.05 + Math.random() * 0.04, 0.2, dest);
}

/**
 * One-shot turbo blow-off "pssh" + exhaust backfire pops. Fires automatically on the boost
 * rising edge in setEngineState; rate-limited to one per 0.4 s so a manual call never doubles.
 */
export function engineBoostPop() {
  const c = getMixerContext();
  const dest = getBus("engine");
  if (!c || !dest) return;
  ctx = c;
  const t = ctx.currentTime;
  if (t - st.lastBoostPop < 0.4) return;
  st.lastBoostPop = t;
  burst(t + 0.005, 0.38, 0.32, 4200, 1300, "bandpass", 1.6, dest); // blow-off valve
  pop(t + 0.06, 0.5, dest);
  pop(t + 0.13 + Math.random() * 0.03, 0.35, dest);
  if (Math.random() < 0.6) pop(t + 0.22 + Math.random() * 0.05, 0.25, dest);
}

/** Debug snapshot. */
export function getEngineDebug() {
  return { running, gear: st.gear + 1, rpm: Math.round(st.rpm), speed01: st.speed01, throttle01: st.throttle01, boost: st.boost };
}
