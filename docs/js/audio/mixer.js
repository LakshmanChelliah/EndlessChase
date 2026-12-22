/**
 * Mixer — bus graph shared by every audio module.
 *
 *   music ─► duck ─┐
 *   sfx ───────────┤
 *   ambience ──────┼─► sum ─► compressor (gentle limiter) ─► master (masterVol / muted) ─► destination
 *   engine ────────┤
 *   siren ─────────┘
 *
 * Volumes follow settings.js live: music ← musicVol; sfx/engine/siren/ambience ← sfxVol;
 * master ← masterVol (0 when muted). The graph is built lazily the first time a bus is
 * requested and an AudioContext exists (audio.js creates it inside the unlock gesture).
 */

import { ensureAudioContext, getAudioContext } from "../audio.js?v=201";
import { getSettings, onSettingsChange } from "../settings.js";
// ui/* imports settings.js without a query; different URLs = separate module instances, so
// subscribe to both until imports are unified (harmless: both read the same localStorage key).
import * as settingsUnversioned from "../settings.js";
import { clamp, glide } from "./util.js?v=201";

/** Mix balance per bus (pre-volume trims so nothing dominates at 100%). */
const TRIM = { music: 0.5, sfx: 1, ambience: 0.55, engine: 0.42, siren: 0.8 };
export const BUS_NAMES = Object.freeze(Object.keys(TRIM));

let ctx = null;
let master = null;
let comp = null;
let sum = null;
let duckGain = null;
const buses = {};
let unsub = null;
let hidden = false;
let duckUntil = 0;
/** Most recent settings object delivered by either settings instance. */
let latest = null;

function readSettings() {
  if (latest) return latest;
  try { return getSettings(); } catch (_) { return { masterVol: 0.9, musicVol: 0.6, sfxVol: 0.9, muted: false }; }
}

function build() {
  const c = ensureAudioContext();
  if (!c) return null;
  if (ctx === c && master) return c;
  ctx = c;

  master = c.createGain();
  master.gain.value = 0;
  comp = c.createDynamicsCompressor();
  // Gentle bus glue + safety limiting: only catches peaks (stacked crashes + siren + music).
  comp.threshold.value = -10;
  comp.knee.value = 8;
  comp.ratio.value = 6;
  comp.attack.value = 0.004;
  comp.release.value = 0.2;
  sum = c.createGain();
  sum.gain.value = 1;
  duckGain = c.createGain();
  duckGain.gain.value = 1;

  sum.connect(comp);
  comp.connect(master);
  master.connect(c.destination);

  for (const name of BUS_NAMES) {
    const g = c.createGain();
    g.gain.value = 0;
    if (name === "music") { g.connect(duckGain); duckGain.connect(sum); } else g.connect(sum);
    buses[name] = g;
  }

  if (!unsub) {
    const onChange = (next) => { latest = next; applyVolumes(); };
    const u1 = onSettingsChange(onChange);
    const u2 = settingsUnversioned.onSettingsChange !== onSettingsChange
      ? settingsUnversioned.onSettingsChange(onChange) : () => {};
    unsub = () => { u1(); u2(); };
  }
  if (typeof document !== "undefined" && !build._vis) {
    build._vis = true;
    document.addEventListener("visibilitychange", () => {
      hidden = document.visibilityState === "hidden";
      applyVolumes();
    });
  }
  applyVolumes(true);
  return c;
}

/**
 * Get (lazily creating) a mixer bus. Connect your voices to the returned GainNode.
 * Returns null if Web Audio is unavailable.
 * @param {"music"|"sfx"|"ambience"|"engine"|"siren"|"master"} name
 * @returns {GainNode|null}
 */
export function getBus(name) {
  if (!build()) return null;
  if (name === "master") return sum;
  return buses[name] || buses.sfx;
}

/** The mixer's AudioContext (creating it if needed). @returns {AudioContext|null} */
export function getMixerContext() {
  return build();
}

/**
 * Re-read settings and ramp every bus to its target volume (click-free).
 * Called automatically on settings changes; safe to call any time.
 * @param {boolean} [instant] jump instead of ramp (only used while silent at build time)
 */
export function applyVolumes(instant = false) {
  if (!ctx || !master) return;
  const s = readSettings();
  const t = ctx.currentTime;
  const tc = instant ? 0.005 : 0.04;
  const m = s.muted || hidden ? 0 : clamp(s.masterVol);
  glide(master.gain, m, t, tc);
  for (const name of BUS_NAMES) {
    const vol = name === "music" ? clamp(s.musicVol) : clamp(s.sfxVol);
    // Perceptual taper: sliders feel linear in loudness.
    glide(buses[name].gain, TRIM[name] * vol * vol, t, tc);
  }
}

/**
 * Briefly lower the music bus (crash stingers, busts) then recover.
 * Overlapping calls keep the deepest duck and the latest release.
 * @param {number} [amount] 0–1 reduction (0.6 → music at 40%)
 * @param {number} [seconds] hold time before recovering
 */
export function duck(amount = 0.6, seconds = 1) {
  if (!build()) return;
  const t = ctx.currentTime;
  const a = clamp(amount);
  const hold = Math.max(0.05, +seconds || 0);
  const target = 1 - a;
  const cur = duckGain.gain.value;
  glide(duckGain.gain, Math.min(cur, target), t, 0.03);
  duckUntil = Math.max(duckUntil, t + hold);
  duckGain.gain.setTargetAtTime(1, duckUntil, 0.35);
}

/** Debug snapshot of bus gains. */
export function getMixerDebug() {
  if (!ctx) return { ready: false };
  const out = { ready: true, ctxState: ctx.state, master: +master.gain.value.toFixed(3), duck: +duckGain.gain.value.toFixed(3) };
  for (const n of BUS_NAMES) out[n] = +buses[n].gain.value.toFixed(3);
  return out;
}

export { getAudioContext };
