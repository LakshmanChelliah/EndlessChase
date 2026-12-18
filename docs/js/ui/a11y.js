/**
 * Applies display-affecting settings to <html>: colour-blind palette, reduce motion,
 * high-contrast HUD, HUD scale. Runs on init and on every settings change.
 */
import { getSettings, onSettingsChange } from "../settings.js";

const CB = ["protanopia", "deuteranopia", "tritanopia"];
let unsub = null;

export function applyDocSettings(s = getSettings()) {
  const root = document.documentElement;
  for (const c of CB) root.classList.toggle(`cb-${c}`, s.colorblind === c);
  root.classList.toggle("reduce-motion", !!s.reduceMotion);
  root.classList.toggle("hc", !!s.highContrastHud);
  const scale = String(Math.round((+s.hudScale || 1) * 100) / 100);
  if (root.style.getPropertyValue("--hud-scale") !== scale) root.style.setProperty("--hud-scale", scale);
}

export function initA11y() {
  applyDocSettings();
  if (!unsub) unsub = onSettingsChange((s) => applyDocSettings(s));
}

/** Short vibration if the player allows haptics and the device supports it. */
export function haptic(pattern = 12) {
  try {
    if (getSettings().haptics && navigator.vibrate) navigator.vibrate(pattern);
  } catch (_) { /* unsupported */ }
}
