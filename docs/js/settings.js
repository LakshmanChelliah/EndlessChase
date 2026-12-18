/**
 * Player settings — persisted separately from the save file so a bad settings
 * blob can never wipe progress. Every system reads through getSettings() and
 * subscribes with onSettingsChange() for live updates (no reload needed).
 *
 * Key: EndlessChase.Settings.v1
 */

export const SETTINGS_KEY = "EndlessChase.Settings.v1";

/** Quality tiers, cheapest first. "auto" picks + adapts at runtime. */
export const QUALITY_TIERS = ["low", "medium", "high", "ultra"];

export const DEFAULT_KEYBINDS = {
  left: ["ArrowLeft", "KeyA"],
  right: ["ArrowRight", "KeyD"],
  brake: ["ArrowDown", "KeyS", "Space"],
  boost: ["ArrowUp", "KeyW", "ShiftLeft"],
  pause: ["Escape", "KeyP"],
};

export const DEFAULT_SETTINGS = Object.freeze({
  quality: "auto", // auto | low | medium | high | ultra
  autoQuality: true, // dynamic resolution + tier downgrade when over budget
  resScale: 1, // 0.5–1 multiplier on the tier's pixel ratio
  masterVol: 0.9,
  musicVol: 0.6,
  sfxVol: 0.9,
  muted: false,
  colorblind: "off", // off | protanopia | deuteranopia | tritanopia
  reduceMotion: false, // kills shake, roll, FOV kick, speed lines, CA
  hudScale: 1, // 0.85–1.25
  highContrastHud: false,
  cameraShake: 1, // 0–1
  filmGrain: true,
  showFps: false,
  haptics: true,
  controlHints: true,
  keybinds: DEFAULT_KEYBINDS,
});

let current = null;
const listeners = new Set();

function sanitize(raw) {
  const s = { ...DEFAULT_SETTINGS, ...(raw && typeof raw === "object" ? raw : {}) };
  if (s.quality !== "auto" && !QUALITY_TIERS.includes(s.quality)) s.quality = "auto";
  const clamp = (v, lo, hi, d) => (Number.isFinite(+v) ? Math.min(hi, Math.max(lo, +v)) : d);
  s.resScale = clamp(s.resScale, 0.5, 1, 1);
  s.masterVol = clamp(s.masterVol, 0, 1, DEFAULT_SETTINGS.masterVol);
  s.musicVol = clamp(s.musicVol, 0, 1, DEFAULT_SETTINGS.musicVol);
  s.sfxVol = clamp(s.sfxVol, 0, 1, DEFAULT_SETTINGS.sfxVol);
  s.hudScale = clamp(s.hudScale, 0.85, 1.25, 1);
  s.cameraShake = clamp(s.cameraShake, 0, 1, 1);
  if (!["off", "protanopia", "deuteranopia", "tritanopia"].includes(s.colorblind)) s.colorblind = "off";
  const kb = {};
  for (const [action, def] of Object.entries(DEFAULT_KEYBINDS)) {
    const v = s.keybinds?.[action];
    kb[action] = Array.isArray(v) && v.length ? v.filter((k) => typeof k === "string").slice(0, 3) : def.slice();
  }
  s.keybinds = kb;
  for (const k of ["autoQuality", "muted", "reduceMotion", "highContrastHud", "filmGrain", "showFps", "haptics", "controlHints"]) {
    s[k] = !!s[k];
  }
  // OS-level reduce-motion is respected on first launch only (player can override after).
  return s;
}

export function getSettings() {
  if (current) return current;
  let raw = null;
  try {
    raw = JSON.parse(localStorage.getItem(SETTINGS_KEY) || "null");
  } catch (_) { raw = null; }
  if (!raw) {
    raw = {};
    try {
      if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) raw.reduceMotion = true;
    } catch (_) { /* ignore */ }
  }
  current = sanitize(raw);
  return current;
}

/** Merge + persist + notify. Returns the new settings object. */
export function updateSettings(partial) {
  const prev = getSettings();
  current = sanitize({ ...prev, ...partial });
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(current));
  } catch (_) { /* private mode — keep in memory */ }
  for (const cb of listeners) {
    try { cb(current, prev); } catch (e) { console.warn("settings listener", e); }
  }
  return current;
}

export function resetSettings() {
  return updateSettings({ ...DEFAULT_SETTINGS, keybinds: DEFAULT_KEYBINDS });
}

/** @param {(s: object, prev: object) => void} cb @returns {() => void} unsubscribe */
export function onSettingsChange(cb) {
  listeners.add(cb);
  return () => listeners.delete(cb);
}

/** Which action (if any) a KeyboardEvent.code is bound to. */
export function actionForKey(code) {
  const kb = getSettings().keybinds;
  for (const [action, keys] of Object.entries(kb)) {
    if (keys.includes(code)) return action;
  }
  return null;
}

/** Human label for a KeyboardEvent.code ("KeyA" → "A", "ArrowLeft" → "←"). */
export function keyLabel(code) {
  if (!code) return "—";
  const map = { ArrowLeft: "←", ArrowRight: "→", ArrowUp: "↑", ArrowDown: "↓", Space: "SPACE", Escape: "ESC", ShiftLeft: "SHIFT", ShiftRight: "SHIFT", Enter: "ENTER" };
  if (map[code]) return map[code];
  if (code.startsWith("Key")) return code.slice(3);
  if (code.startsWith("Digit")) return code.slice(5);
  return code.toUpperCase();
}
