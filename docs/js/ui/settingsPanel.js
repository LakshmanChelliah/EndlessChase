/**
 * Settings panel (section#panel-settings): Graphics / Audio / Accessibility / Controls tabs,
 * every control bound to docs/js/settings.js. Rendered once on first open; controls re-sync
 * from onSettingsChange so external changes (e.g. auto quality) show up live.
 */
import {
  DEFAULT_KEYBINDS, QUALITY_TIERS, getSettings, keyLabel, onSettingsChange, resetSettings, updateSettings,
} from "../settings.js";
import { $, esc } from "./dom.js";
import { ICONS } from "./icons.js";
import { emit } from "./actions.js";
import { isModalOpen, popModal, pushModal } from "./modal.js";

const TABS = [
  { id: "graphics", label: "Graphics" },
  { id: "audio", label: "Audio" },
  { id: "access", label: "Accessibility" },
  { id: "controls", label: "Controls" },
];

const ACTION_LABEL = { left: "Steer left", right: "Steer right", brake: "Brake", boost: "Boost", pause: "Pause" };
const CB_DESC = {
  off: "Standard colours",
  protanopia: "Red-weak: danger shows orange, safe shows blue",
  deuteranopia: "Green-weak: danger shows orange, safe shows blue",
  tritanopia: "Blue-weak: safe shows teal, warnings show pink",
};

let root = null;
let syncers = [];
let activeTab = "graphics";
let openedFrom = null;
let listening = null; // { action, slot, btn }
let statusEl = null;

/* ---------- control builders (return HTML; wired after render by data attributes) ---------- */

function row(label, desc, control, extra = "") {
  return `<div class="set-row ${extra}"><div class="set-label"><b>${esc(label)}</b>${desc ? `<small>${esc(desc)}</small>` : ""}</div>${control}</div>`;
}
function toggle(key, label, desc) {
  return row(label, desc, `<button type="button" class="toggle" role="switch" aria-checked="false" data-toggle="${key}" aria-label="${esc(label)}"></button>`);
}
function seg(key, options, label, desc) {
  const btns = options.map(([v, t, aria]) => `<button type="button" role="radio" aria-checked="false" data-seg="${key}" data-value="${v}"${aria ? ` aria-label="${esc(aria)}"` : ""}>${esc(t)}</button>`).join("");
  return `<div class="set-row stack"><div class="set-label"><b>${esc(label)}</b>${desc ? `<small data-desc="${key}">${esc(desc)}</small>` : ""}</div><div class="seg" role="radiogroup" aria-label="${esc(label)}">${btns}</div></div>`;
}
function range(key, label, min, max, step, fmt = "pct") {
  return `<div class="set-row stack"><div class="set-label"><b id="lbl-${key}">${esc(label)}</b><span class="set-value" data-out="${key}"></span></div>`
    + `<input class="range" type="range" min="${min}" max="${max}" step="${step}" data-range="${key}" data-fmt="${fmt}" aria-labelledby="lbl-${key}" /></div>`;
}
function group(title, body) {
  return `<div class="set-group"><p class="set-group-title">${esc(title)}</p><div class="set-list">${body}</div></div>`;
}

function renderTabs() {
  const graphics = group("Rendering",
    seg("quality", [["auto", "Auto"], ...QUALITY_TIERS.map((q) => [q, q === "medium" ? "Med" : q[0].toUpperCase() + q.slice(1), q])], "Quality", "Auto picks a level for this device")
    + toggle("autoQuality", "Adapt to keep 60 fps", "Lowers resolution, then quality, when frames run long")
    + range("resScale", "Resolution scale", 50, 100, 5))
    + group("Display",
      toggle("filmGrain", "Film grain", "Subtle cinematic noise")
      + toggle("showFps", "Show FPS", "Frame rate readout in the corner"));

  const audio = group("Volume",
    range("masterVol", "Master", 0, 100, 1)
    + range("musicVol", "Music", 0, 100, 1)
    + range("sfxVol", "Sound effects", 0, 100, 1)
    + toggle("muted", "Mute all", "Silence the game without losing your levels"));

  const access = group("Vision",
    seg("colorblind", [["off", "Off"], ["protanopia", "Protan", "Protanopia"], ["deuteranopia", "Deutan", "Deuteranopia"], ["tritanopia", "Tritan", "Tritanopia"]], "Colour-blind mode", CB_DESC.off)
    + toggle("highContrastHud", "High-contrast HUD", "Solid backings behind gauges and text")
    + range("hudScale", "HUD size", 85, 125, 5))
    + group("Motion & feel",
      toggle("reduceMotion", "Reduce motion", "Removes shake, speed lines and pulsing effects")
      + range("cameraShake", "Camera shake", 0, 100, 5)
      + toggle("haptics", "Haptics", "Vibrate on crashes and near misses (phones)")
      + toggle("controlHints", "Control hints", "Show which key or swipe does what"));

  const binds = Object.keys(DEFAULT_KEYBINDS).map((a) => `<div class="set-row bind-row"><div class="set-label"><b>${esc(ACTION_LABEL[a] || a)}</b></div><div class="binds">`
    + `<button type="button" class="bind" data-bind="${a}" data-slot="0"></button><button type="button" class="bind" data-bind="${a}" data-slot="1"></button></div></div>`).join("");
  const controls = group("Keyboard", binds)
    + `<p class="set-status" id="bind-status" role="status" aria-live="polite"></p>`
    + `<button type="button" class="btn small" data-act="resetKeys" style="width:100%">Reset keys to defaults</button>`
    + `<p class="set-note">Select a key, then press the new one. Esc cancels. A key already in use swaps places.</p>`
    + `<p class="set-note">Gamepad: <span class="keycap pad">LB</span> <span class="keycap pad">RB</span> or D-pad to steer, <span class="keycap pad">A</span> boost, <span class="keycap pad">B</span> brake, <span class="keycap pad">☰</span> pause. Touch: swipe to steer.</p>`;

  return { graphics, audio, access, controls };
}

function render() {
  root = $("panel-settings");
  if (!root) return null;
  const panels = renderTabs();
  root.innerHTML = `
    <div class="modal-head">
      <h2 class="modal-title" id="settings-title">Settings</h2>
      <button type="button" class="icon-btn" data-act="close" aria-label="Close settings">${ICONS.close}</button>
    </div>
    <div class="tabs" role="tablist" aria-label="Settings sections">
      ${TABS.map((t) => `<button type="button" class="tab" role="tab" id="tab-${t.id}" aria-controls="tp-${t.id}" aria-selected="false" tabindex="-1" data-tab="${t.id}">${t.label}</button>`).join("")}
    </div>
    <div class="modal-body">
      ${TABS.map((t) => `<div class="tabpanel hidden" role="tabpanel" id="tp-${t.id}" aria-labelledby="tab-${t.id}">${panels[t.id]}</div>`).join("")}
    </div>
    <div class="modal-foot" style="display:grid;grid-template-columns:1fr 1.4fr;gap:8px">
      <button type="button" class="btn ghost" data-act="resetAll">Reset all</button>
      <button type="button" class="btn primary" data-act="close">Done</button>
    </div>`;
  statusEl = root.querySelector("#bind-status");
  wire();
  onSettingsChange(() => syncAll());
  return root;
}

function wire() {
  syncers = [];
  root.addEventListener("click", onClick);

  for (const b of root.querySelectorAll("[data-toggle]")) {
    const key = b.dataset.toggle;
    syncers.push((s) => b.setAttribute("aria-checked", String(!!s[key])));
  }

  const segGroups = {};
  for (const b of root.querySelectorAll("[data-seg]")) (segGroups[b.dataset.seg] ||= []).push(b);
  for (const [key, btns] of Object.entries(segGroups)) {
    const desc = root.querySelector(`[data-desc="${key}"]`);
    syncers.push((s) => {
      for (const b of btns) {
        const on = b.dataset.value === String(s[key]);
        b.setAttribute("aria-checked", String(on));
        b.tabIndex = on ? 0 : -1;
      }
      if (desc && key === "colorblind") desc.textContent = CB_DESC[s.colorblind] || "";
      if (desc && key === "quality") desc.textContent = s.quality === "auto" ? "Auto picks a level for this device" : `Fixed at ${s.quality}`;
    });
  }

  for (const r of root.querySelectorAll("[data-range]")) {
    const key = r.dataset.range;
    const out = root.querySelector(`[data-out="${key}"]`);
    const paint = () => {
      const pct = ((r.value - r.min) / (r.max - r.min)) * 100;
      r.style.setProperty("--pct", `${pct}%`);
      if (out) out.textContent = `${r.value}%`;
      r.setAttribute("aria-valuetext", `${r.value}%`);
    };
    r.addEventListener("input", () => {
      paint();
      updateSettings({ [key]: r.value / 100 });
    });
    syncers.push((s) => {
      const v = String(Math.round((+s[key] || 0) * 100));
      if (r.value !== v && document.activeElement !== r) r.value = v;
      paint();
    });
  }

  for (const b of root.querySelectorAll("[data-bind]")) {
    const action = b.dataset.bind;
    const slot = +b.dataset.slot;
    syncers.push((s) => {
      if (listening?.btn === b) return;
      const code = s.keybinds[action]?.[slot];
      b.textContent = code ? keyLabel(code) : "Add";
      b.classList.toggle("empty", !code);
      b.setAttribute("aria-label", `${ACTION_LABEL[action]} key ${slot + 1}: ${code ? keyLabel(code) : "not set"}. Press to change.`);
    });
  }
}

function syncAll() {
  if (!root) return;
  const s = getSettings();
  for (const f of syncers) f(s);
}

function onClick(e) {
  const t = e.target.closest("button");
  if (!t || !root.contains(t)) return;
  if (t.dataset.tab) return selectTab(t.dataset.tab, true);
  if (t.dataset.toggle) {
    const key = t.dataset.toggle;
    updateSettings({ [key]: !getSettings()[key] });
    return;
  }
  if (t.dataset.seg) {
    updateSettings({ [t.dataset.seg]: t.dataset.value });
    return;
  }
  if (t.dataset.bind) {
    startListening(t);
    return;
  }
  switch (t.dataset.act) {
    case "close": closeSettings(); break;
    case "resetKeys":
      cancelListening();
      updateSettings({ keybinds: DEFAULT_KEYBINDS });
      setStatus("Keys reset to defaults.");
      break;
    case "resetAll":
      cancelListening();
      resetSettings();
      setStatus("All settings restored to defaults.");
      break;
    default: break;
  }
}

function selectTab(id, focus = false) {
  activeTab = id;
  for (const t of root.querySelectorAll(".tab")) {
    const on = t.dataset.tab === id;
    t.setAttribute("aria-selected", String(on));
    t.tabIndex = on ? 0 : -1;
    if (on && focus) t.focus();
  }
  for (const p of root.querySelectorAll(".tabpanel")) p.classList.toggle("hidden", p.id !== `tp-${id}`);
  root.querySelector(".modal-body").scrollTop = 0;
  cancelListening();
}

function setStatus(msg) {
  if (statusEl) statusEl.textContent = msg;
}

/* ---------- rebinding ---------- */

function startListening(btn) {
  cancelListening();
  listening = { action: btn.dataset.bind, slot: +btn.dataset.slot, btn };
  btn.classList.add("listening");
  btn.textContent = "Press…";
  setStatus(`Press a key for ${ACTION_LABEL[listening.action]}. Esc cancels.`);
}

function cancelListening(msg) {
  if (!listening) return;
  listening.btn.classList.remove("listening");
  listening = null;
  syncAll();
  if (msg) setStatus(msg);
}

/** Apply a captured key with conflict swapping. Exported for tests. */
export function applyBinding(action, slot, code) {
  const kb = {};
  const cur = getSettings().keybinds;
  for (const [a, keys] of Object.entries(cur)) kb[a] = keys.slice();
  const old = kb[action][slot] || null;
  if (old === code) return { ok: true, msg: `${keyLabel(code)} already ${ACTION_LABEL[action].toLowerCase()}s.` };
  let msg = `${ACTION_LABEL[action]}: ${keyLabel(code)}.`;
  for (const [a, keys] of Object.entries(kb)) {
    const i = keys.indexOf(code);
    if (i < 0 || (a === action && i === slot)) continue;
    if (a === action) {
      // same action, other slot: swap the two slots
      keys[i] = old;
      if (!old) keys.splice(i, 1);
      continue;
    }
    if (old) {
      keys[i] = old;
      msg = `Swapped: ${keyLabel(code)} now ${ACTION_LABEL[action].toLowerCase()}, ${keyLabel(old)} moved to ${ACTION_LABEL[a].toLowerCase()}.`;
    } else if (keys.length > 1) {
      keys.splice(i, 1);
      msg = `${keyLabel(code)} moved from ${ACTION_LABEL[a].toLowerCase()} to ${ACTION_LABEL[action].toLowerCase()}.`;
    } else {
      return { ok: false, msg: `${keyLabel(code)} is the only key for ${ACTION_LABEL[a].toLowerCase()}. Give it another key first.` };
    }
  }
  const mine = kb[action];
  if (slot < mine.length) mine[slot] = code;
  else mine.push(code);
  kb[action] = mine.filter((k, i) => k && mine.indexOf(k) === i);
  updateSettings({ keybinds: kb });
  return { ok: true, msg };
}

function onKey(e) {
  if (listening) {
    if (e.repeat) return true;
    if (e.code === "Escape" || e.key === "Escape") {
      const btn = listening.btn;
      cancelListening("Cancelled.");
      btn.focus();
      return true;
    }
    if (!e.code || e.code === "Tab") return true;
    const { action, slot, btn } = listening;
    listening.btn.classList.remove("listening");
    listening = null;
    const r = applyBinding(action, slot, e.code);
    syncAll();
    setStatus(r.msg);
    btn.focus();
    return true;
  }
  // Tab list: arrow keys switch tabs
  const t = document.activeElement;
  if (t?.classList?.contains("tab") && (e.key === "ArrowLeft" || e.key === "ArrowRight")) {
    const ids = TABS.map((x) => x.id);
    const i = ids.indexOf(activeTab);
    selectTab(ids[(i + (e.key === "ArrowRight" ? 1 : -1) + ids.length) % ids.length], true);
    return true;
  }
  // Segmented control: arrows move the selection (radio-group behaviour)
  if (t?.dataset?.seg && (e.key === "ArrowLeft" || e.key === "ArrowRight")) {
    const btns = [...root.querySelectorAll(`[data-seg="${t.dataset.seg}"]`)];
    const i = btns.indexOf(t);
    const n = btns[(i + (e.key === "ArrowRight" ? 1 : -1) + btns.length) % btns.length];
    updateSettings({ [n.dataset.seg]: n.dataset.value });
    n.focus();
    return true;
  }
  return false;
}

/**
 * @param {{ from?: string, tab?: "graphics"|"audio"|"access"|"controls" }} [opts]
 *   from = who opened it ("menu" | "pause" | …), echoed back in the closeSettings payload.
 */
export function openSettings(opts = {}) {
  if (!root && !render()) return;
  openedFrom = opts.from || null;
  syncAll();
  selectTab(opts.tab && TABS.some((t) => t.id === opts.tab) ? opts.tab : activeTab);
  setStatus("");
  pushModal(root, { onEscape: closeSettings, onKey, focus: root.querySelector(".tab[aria-selected='true']") });
}

export function closeSettings() {
  if (!root || !isModalOpen(root)) return;
  cancelListening();
  popModal(root);
  emit("closeSettings", { from: openedFrom });
}

export function isSettingsOpen() {
  return !!root && isModalOpen(root);
}
