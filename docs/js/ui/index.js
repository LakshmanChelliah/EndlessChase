/**
 * Endless Chase UI facade — the only module game.js needs to import.
 *
 *   import * as ui from "./js/ui/index.js";
 *   ui.initUi();                       // once, after DOM is ready (module scripts already are)
 *   ui.setUiActionHandler((action, payload) => { ... });
 *   ui.updateHud(state);               // every frame while running
 *
 * Actions (fn(action, payload)):
 *   "pause"         {}                      HUD pause button, bound pause key, or tab hidden (HUD visible only)
 *   "resume"        {}                      pause menu Resume / Esc / pause key
 *   "restart"       {}                      pause menu Restart run
 *   "quit"          {}                      pause menu Quit to menu
 *   "openSettings"  { from }                notification — the UI has already opened the panel
 *   "closeSettings" { from }                settings closed (from = "menu" | "pause" | caller value)
 *   "openCredits"   {}                      notification — the UI has already opened the panel
 *   "closeCredits"  {}
 *   "dailyRun"      {}                      menu Daily Run button
 *   "loadoutStart"  { carId, daily }        START pressed (loadout already closed itself)
 *   "loadoutBack"   {}                      loadout back button / Esc
 *   "loadoutDaily"  { daily }               Daily Run toggle flipped inside the loadout
 *
 * Settings: this module imports "../settings.js" (no ?v query). game.js must import the same URL
 * ("./js/settings.js") or it gets a second module instance with its own cache and listeners.
 */
import { $ } from "./dom.js";
import { emit } from "./actions.js";
import { initA11y } from "./a11y.js";
import { initHud, setInputMode, getInputMode } from "./hud.js";
import { isPaused } from "./pause.js";
import { openSettings } from "./settingsPanel.js";
import { openCredits } from "./credits.js";
import { isModalOpen } from "./modal.js";
import { actionForKey } from "../settings.js";

export { setUiActionHandler } from "./actions.js";
export {
  initHud, updateHud, setInputMode, getInputMode, showControlHint, hideControlHint, showToast, showFps, resetHudCache,
} from "./hud.js";
export { showPause, hidePause, isPaused } from "./pause.js";
export { openSettings, closeSettings, isSettingsOpen, applyBinding } from "./settingsPanel.js";
export { openLoadout, closeLoadout, setLoadoutConditions, getLoadoutCar } from "./loadout.js";
export { openCredits, closeCredits, CREDITS } from "./credits.js";
export { applyDocSettings, haptic } from "./a11y.js";
export { isModalOpen as isUiModalOpen } from "./modal.js";

let inited = false;

function hudVisible() {
  const h = $("panel-hud");
  return !!h && !h.classList.contains("hidden");
}

/**
 * One-time setup: applies accessibility settings to <html>, builds HUD extras, wires the menu's
 * Settings / Credits / Daily Run buttons and the HUD pause button, listens for the pause key,
 * and (by default) auto-detects the input mode from the last device used.
 * @param {{ autoInputMode?: boolean, pauseOnHide?: boolean, pauseKey?: boolean }} [opts]
 */
export function initUi(opts = {}) {
  if (inited) return;
  inited = true;
  const { autoInputMode = true, pauseOnHide = true, pauseKey = true } = opts;
  initA11y();
  initHud();

  $("btn-settings")?.addEventListener("click", () => { emit("openSettings", { from: "menu" }); openSettings({ from: "menu" }); });
  $("btn-credits")?.addEventListener("click", () => { emit("openCredits"); openCredits(); });
  $("btn-daily")?.addEventListener("click", () => emit("dailyRun"));

  const canPause = () => hudVisible() && !isPaused() && !isModalOpen();
  if (pauseKey) {
    window.addEventListener("keydown", (e) => {
      if (e.repeat || !canPause()) return;
      if (actionForKey(e.code) === "pause") {
        e.preventDefault();
        emit("pause");
      }
    });
  }
  if (pauseOnHide) {
    document.addEventListener("visibilitychange", () => {
      if (document.hidden && canPause()) emit("pause");
    });
  }

  if (autoInputMode) {
    const coarse = window.matchMedia?.("(pointer: coarse)").matches;
    setInputMode(coarse ? "touch" : "keyboard");
    window.addEventListener("pointerdown", (e) => {
      if (e.pointerType === "touch") setInputMode("touch");
    }, { passive: true, capture: true });
    window.addEventListener("keydown", () => { if (getInputMode() !== "keyboard") setInputMode("keyboard"); }, { capture: true, passive: true });
    window.addEventListener("gamepadconnected", () => setInputMode("gamepad"));
  }
}

/**
 * Fill the game-over stats block.
 * @param {{ label: string, value: string|number }[]} stats e.g. [{label:"Near misses", value:12}]
 */
export function setGameOverStats(stats = []) {
  const el = $("go-stats");
  if (!el) return;
  el.replaceChildren(...stats.slice(0, 6).map((s) => {
    const d = document.createElement("div");
    d.className = "go-stat";
    const b = document.createElement("b");
    b.textContent = String(s.value);
    const sp = document.createElement("span");
    sp.textContent = s.label;
    d.append(b, sp);
    return d;
  }));
}

/** Cinematic letterbox bars (also fades HUD extras). */
export function setCinematic(on) {
  document.documentElement.classList.toggle("cinematic", !!on);
}

/** Red edge flash for a hit. Uses the next frame to restart the animation without a reflow. */
export function flashDamage() {
  const el = $("fx-damage");
  if (!el) return;
  el.classList.remove("hit");
  requestAnimationFrame(() => el.classList.add("hit"));
  clearTimeout(flashDamage._t);
  flashDamage._t = setTimeout(() => el.classList.remove("hit"), 500);
}
