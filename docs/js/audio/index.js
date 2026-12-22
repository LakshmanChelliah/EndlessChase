/**
 * Endless Chase audio facade — import everything audio from here.
 *
 * All sound is procedural Web Audio (no files → CC0 by construction). Unlock the shared
 * AudioContext inside a user gesture first (unlockAudio / unlockSfxAudio / unlockSirenAudio —
 * all the same thing). Volumes follow settings.js (masterVol, musicVol, sfxVol, muted) live.
 *
 * ── Mixer ───────────────────────────────────────────────────────────────────────────────
 *   getBus(name)                 GainNode for "music"|"sfx"|"ambience"|"engine"|"siren"|"master"
 *   applyVolumes()               re-read settings → bus gains (automatic on settings change)
 *   duck(amount=0.6, seconds=1)  briefly lower the music bus
 *   getMixerDebug()
 * ── Engine ──────────────────────────────────────────────────────────────────────────────
 *   startEngine() / stopEngine(fadeSec=0.35)
 *   setEngineState({ speed01, throttle01, boost, braking })   call per frame; gears simulated
 *   engineBoostPop()             blow-off + backfire (auto on boost rising edge, rate-limited)
 *   getEngineDebug()
 * ── Music ───────────────────────────────────────────────────────────────────────────────
 *   startMusic(fadeSec=1.5) / stopMusic(fadeSec=1) / isMusicPlaying()
 *   setMusicIntensity(0..1)      smoothed; layers: pad → bass ≥.15 → drums ≥.4 → lead ≥.7
 *   setMusicSeed(n)              key/tempo/progression per run (applies at next bar)
 *   musicStinger("bust"|"wreck"|"nearMiss"|"milestone"|"boost")
 *   getMusicDebug()
 * ── Ambience ────────────────────────────────────────────────────────────────────────────
 *   setAmbience({ weather, timeOfDay, intensity01, autoThunder })   crossfades beds
 *   stopAmbience(fadeSec=1)
 *   thunder(distance01)          delayed rumble (+crack when close)
 *   setSkid(amount01) / tireScreech(amount01)   continuous screech, per frame
 *   getAmbienceDebug()
 * ── Spatial ─────────────────────────────────────────────────────────────────────────────
 *   playPassBy({ pan, relSpeed01, big })        doppler whoosh
 *   setSirenSpatial({ pan, dist01, closingSpeed01 })
 * ── SFX (sfx.js) / Siren (siren.js) / Context (audio.js) — re-exported unchanged ─────────
 *   playSfx(id, opts?) stopSfx(id?) stopAllSfx() unlockSfxAudio() SFX_CATALOG
 *   startSiren() stopSiren() setSirenVolume(v) isSirenPlaying() getSirenDebug()
 *   sirenLevelFromProximity(p, cfg) unlockSirenAudio() resumeSirenAudio()
 *   unlockAudio() resumeAudio() isAudioUnlocked() getAudioContext()
 * ── Per-frame ───────────────────────────────────────────────────────────────────────────
 *   audioTick(dt)                optional; keeps engine params fresh if you stop calling
 *                                setEngineState. Everything else self-schedules.
 *
 * IMPORTANT: game.js must import sfx.js / siren.js with the SAME ?v= query used below
 * (sfx.js?v=201, siren.js?v=201) — different queries create separate module instances.
 */

export { getBus, applyVolumes, duck, getMixerDebug, BUS_NAMES } from "./mixer.js?v=201";
export { startEngine, stopEngine, setEngineState, engineBoostPop, getEngineDebug } from "./engine.js?v=201";
export {
  startMusic, stopMusic, setMusicIntensity, setMusicSeed, musicStinger, isMusicPlaying, getMusicDebug,
} from "./music.js?v=201";
export {
  setAmbience, stopAmbience, thunder, setSkid, tireScreech, getAmbienceDebug,
} from "./ambience.js?v=201";
export { playPassBy, setSirenSpatial } from "./spatial.js?v=201";
export {
  SFX_CATALOG, playSfx, stopSfx, stopAllSfx, unlockSfxAudio,
} from "../sfx.js?v=201";
export {
  unlockSirenAudio, resumeSirenAudio, startSiren, stopSiren, setSirenVolume,
  isSirenPlaying, getSirenDebug, sirenLevelFromProximity,
} from "../siren.js?v=201";
export {
  unlockAudio, resumeAudio, isAudioUnlocked, getAudioContext, ensureAudioContext,
} from "../audio.js?v=201";

import { engineTick } from "./engine.js?v=201";

/**
 * Optional per-frame hook. Cheap: only pushes engine parameter updates when due.
 * @param {number} [_dt] frame delta in seconds (unused; timing uses the audio clock)
 */
export function audioTick(_dt) {
  engineTick();
}
