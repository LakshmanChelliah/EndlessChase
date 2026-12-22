/**
 * Spatial helpers: doppler pass-by whooshes and siren placement.
 * Pass-bys are voice-limited (MAX_VOICES) so a dense traffic burst can't flood the graph.
 */

import { getBus, getMixerContext } from "./mixer.js?v=201";
import { clamp, noiseSource, startNoise, makePanner } from "./util.js?v=201";
import { setSirenSpatial as sirenSpatial } from "../siren.js?v=201";

const MAX_VOICES = 6;
let active = 0;

/**
 * Doppler whoosh for a near pass: band-passed air (and an engine drone for big vehicles) whose
 * pitch glides down as it passes while the stereo position sweeps from centre toward `pan`.
 * @param {{ pan?: number, relSpeed01?: number, big?: boolean }} p
 *   pan -1 left … 1 right (side the vehicle passes on); relSpeed01 0..1 closing speed
 *   (faster → shorter, brighter, bigger pitch drop); big for trucks/buses (adds low drone).
 */
export function playPassBy(p = {}) {
  const ctx = getMixerContext();
  const bus = getBus("sfx");
  if (!ctx || !bus || active >= MAX_VOICES) return;
  const pan = clamp(p.pan ?? 0, -1, 1);
  const v = clamp(p.relSpeed01 ?? 0.5);
  const big = !!p.big;
  const t = ctx.currentTime + 0.005;
  const dur = (big ? 0.95 : 0.65) - v * 0.25;
  const mid = t + dur * 0.45; // closest approach
  const drop = 1 + v * 0.6; // doppler ratio approaching/receding

  const pn = makePanner(ctx);
  pn.pan.setValueAtTime(pan * 0.15, t);
  pn.pan.linearRampToValueAtTime(pan * 0.9, mid);
  pn.pan.linearRampToValueAtTime(pan, t + dur);
  const out = ctx.createGain();
  const peak = (big ? 0.42 : 0.3) * (0.5 + 0.5 * v);
  out.gain.setValueAtTime(0.0001, t);
  out.gain.exponentialRampToValueAtTime(peak, mid);
  out.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  out.connect(pn);
  pn.connect(bus);

  const s = noiseSource(ctx);
  const bp = ctx.createBiquadFilter();
  bp.type = "bandpass";
  bp.Q.value = big ? 0.9 : 1.3;
  const fc = (big ? 900 : 1500) + v * 1200;
  bp.frequency.setValueAtTime(fc * drop, t);
  bp.frequency.exponentialRampToValueAtTime(fc / drop, t + dur);
  s.connect(bp);
  bp.connect(out);
  startNoise(s, t, dur + 0.03);
  const nodes = [s, bp, out, pn];

  if (big) {
    const o = ctx.createOscillator();
    o.type = "sawtooth";
    const f = 95 + v * 30;
    o.frequency.setValueAtTime(f * drop, t);
    o.frequency.exponentialRampToValueAtTime(f / drop, t + dur);
    const lp = ctx.createBiquadFilter();
    lp.type = "lowpass";
    lp.frequency.value = 420;
    const og = ctx.createGain();
    og.gain.value = 0.5;
    o.connect(lp); lp.connect(og); og.connect(out);
    o.start(t);
    o.stop(t + dur + 0.03);
    nodes.push(o, lp, og);
  }

  active++;
  s.onended = () => {
    active = Math.max(0, active - 1);
    for (const n of nodes) { try { n.disconnect(); } catch (_) { /* ignore */ } }
  };
}

/**
 * Place the siren voice (pan + distance muffling + subtle doppler detune).
 * Volume remains controlled by siren.js setSirenVolume().
 * @param {{ pan?: number, dist01?: number, closingSpeed01?: number }} p
 */
export function setSirenSpatial(p) {
  sirenSpatial(p);
}
