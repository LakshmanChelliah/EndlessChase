/**
 * Pause menu (section#panel-pause). Buttons emit resume / restart / openSettings / quit.
 * Esc (or the bound pause key) resumes.
 */
import { actionForKey } from "../settings.js";
import { $, esc } from "./dom.js";
import { emit } from "./actions.js";
import { isModalOpen, popModal, pushModal } from "./modal.js";
import { openSettings } from "./settingsPanel.js";

let root = null;

function render() {
  root = $("panel-pause");
  if (!root) return null;
  root.innerHTML = `
    <div class="card card-lightbar pause-card">
      <h2 class="pause-title" id="pause-title">Paused</h2>
      <p class="pause-sub" data-sub>The chase is on hold</p>
      <button type="button" class="btn primary" data-act="resume">Resume</button>
      <button type="button" class="btn" data-act="restart">Restart run</button>
      <button type="button" class="btn" data-act="settings">Settings</button>
      <button type="button" class="btn ghost" data-act="quit">Quit to menu</button>
      <p class="pause-hint">Esc to resume</p>
    </div>`;
  root.addEventListener("click", (e) => {
    const b = e.target.closest("button[data-act]");
    if (!b) return;
    const act = b.dataset.act;
    if (act === "resume") { hidePause(); emit("resume"); }
    else if (act === "restart") { hidePause(); emit("restart"); }
    else if (act === "quit") { hidePause(); emit("quit"); }
    else if (act === "settings") { emit("openSettings", { from: "pause" }); openSettings({ from: "pause" }); }
  });
  return root;
}

/** @param {{ subtitle?: string }} [opts] */
export function showPause(opts = {}) {
  if (!root && !render()) return;
  const sub = root.querySelector("[data-sub]");
  sub.innerHTML = esc(opts.subtitle || "The chase is on hold");
  if (isModalOpen(root)) return;
  pushModal(root, {
    onEscape: () => { hidePause(); emit("resume"); },
    onKey: (e) => {
      if (e.key !== "Escape" && actionForKey(e.code) === "pause" && !e.repeat) {
        hidePause();
        emit("resume");
        return true;
      }
      return false;
    },
  });
}

export function hidePause() {
  if (root && isModalOpen(root)) popModal(root);
}

export function isPaused() {
  return !!root && isModalOpen(root);
}
