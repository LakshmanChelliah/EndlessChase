/**
 * Single outbound channel from the UI to the game.
 * Actions: pause, resume, restart, quit, openSettings, closeSettings, loadoutStart, loadoutBack,
 * loadoutDaily, openCredits, closeCredits, dailyRun.
 */
let handler = null;

/** @param {(action: string, payload?: object) => void} fn */
export function setUiActionHandler(fn) {
  handler = typeof fn === "function" ? fn : null;
}

export function emit(action, payload = {}) {
  try {
    handler?.(action, payload);
  } catch (e) {
    console.warn("[ui] action handler threw for", action, e);
  }
  document.dispatchEvent(new CustomEvent("ui:action", { detail: { action, payload } }));
}
