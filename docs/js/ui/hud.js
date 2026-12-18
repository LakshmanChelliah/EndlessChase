/**
 * HUD driver: restyled game.js HUD ids + new elements (threat chevrons, route sign, combo ring,
 * lane strip, control hint, pursuit chips), toasts and the FPS readout.
 *
 * updateHud(s) is called every frame. It diffs against the last written value per field and only
 * touches the DOM when something visible changed; per-frame writes are text, class toggles,
 * opacity, width on contained bars, or SVG dash offsets — never innerHTML (that only happens
 * when the route sign / lane count / input mode actually changes).
 */
import { getSettings, keyLabel, onSettingsChange } from "../settings.js";
import { $, esc, frag, setText } from "./dom.js";
import { ICONS, SIGN_ARROW, SIGN_ARROW_UP } from "./icons.js";
import { emit } from "./actions.js";

const last = Object.create(null);
let els = null;
let inputMode = "touch";
let hint = null;
let lastUp = null; // last upcoming-route object rendered
let fpsAcc = { t: 0, frames: 0, ms: 0 };

const THREAT_TAG = { cop: "COP", cross: "CROSS", roadblock: "BLOCK", traffic: "TRAFFIC", helicopter: "HELI" };
const PAD = { left: "LB", right: "RB", brake: "B", boost: "A", pause: "☰" };
const TOUCH = { left: "SWIPE ←", right: "SWIPE →", brake: "SWIPE ↓", boost: "SWIPE ↑", pause: "❚❚" };

/** Keycap HTML for an action in the current input mode. */
export function glyphHtml(action, mode = inputMode) {
  if (mode === "gamepad") return `<span class="keycap pad">${esc(PAD[action] || action)}</span>`;
  if (mode === "touch") return `<span class="keycap touch">${esc(TOUCH[action] || action)}</span>`;
  const code = getSettings().keybinds?.[action]?.[0];
  return `<span class="keycap">${esc(keyLabel(code))}</span>`;
}

export function initHud() {
  if (els) return els;
  const hud = $("panel-hud");
  if (!hud) return null;
  const heat = $("hud-heat");

  const threat = (side) => frag(`<div class="threat ${side}" aria-hidden="true"><i></i><i></i><i></i><span class="threat-tag"></span></div>`);
  const tl = threat("left");
  const tr = threat("right");
  const tb = threat("behind");

  const sign = frag(`<div id="hud-route" class="route-sign" role="status" aria-live="polite">
      <div class="rs-tab"><span class="rs-kind">EXIT</span><b class="rs-dist">0 m</b></div>
      <div class="rs-board"><p class="rs-label"></p><div class="rs-opts"></div></div>
    </div>`);

  const combo = frag(`<div id="hud-combo" class="combo" aria-live="off">
      <div class="combo-info"><b class="combo-count">0</b><span>COMBO</span></div>
      <div class="combo-ring">
        <svg viewBox="0 0 40 40" aria-hidden="true"><circle class="ring-bg" cx="20" cy="20" r="16"/><circle class="ring-fg" cx="20" cy="20" r="16" pathLength="100"/></svg>
        <span class="combo-mult"><span><small>x</small><span class="combo-x">2</span></span></span>
      </div>
    </div>`);

  const lanes = frag(`<div id="hud-lanes" class="lanes empty" aria-hidden="true"></div>`);
  const ctl = frag(`<div id="hud-hint" class="ctl-hint" role="status" aria-live="polite"><span class="ctl-glyph"></span><span class="ctl-text"></span></div>`);

  const meta = frag(`<div class="pursuit-meta"><span class="pursuit-chip cops hidden"></span><span class="pursuit-chip heli hidden">${ICONS.heli}</span></div>`);
  heat?.appendChild(meta);

  hud.append(tl, tr, tb, sign, combo, lanes, ctl);

  const pauseBtn = $("btn-pause");
  if (pauseBtn) pauseBtn.addEventListener("click", () => emit("pause"));

  els = {
    hud,
    distance: $("hud-distance"),
    coins: $("hud-coins"),
    speed: $("hud-speed"),
    gasBlock: $("hud-gas-block"),
    gasFill: $("hud-gas-fill"),
    heat,
    heatFill: $("hud-heat-fill"),
    copsChip: meta.querySelector(".cops"),
    heliChip: meta.querySelector(".heli"),
    boostGauge: $("hud-boost-gauge"),
    boostRing: $("hud-boost-ring"),
    threats: { "-1": tl, 1: tr, 0: tb },
    sign,
    signKind: sign.querySelector(".rs-kind"),
    signDist: sign.querySelector(".rs-dist"),
    signLabel: sign.querySelector(".rs-label"),
    signOpts: sign.querySelector(".rs-opts"),
    combo,
    comboCount: combo.querySelector(".combo-count"),
    comboX: combo.querySelector(".combo-x"),
    comboRing: combo.querySelector(".ring-fg"),
    lanes,
    ctl,
    ctlGlyph: ctl.querySelector(".ctl-glyph"),
    ctlText: ctl.querySelector(".ctl-text"),
    toasts: $("ui-toasts") || document.getElementById("ui")?.appendChild(frag('<div id="ui-toasts" class="ui-toasts" aria-live="polite"></div>')),
    fps: $("ui-fps") || document.getElementById("ui")?.appendChild(frag('<div id="ui-fps" class="ui-fps hidden" aria-hidden="true"></div>')),
  };
  combo.addEventListener("animationend", () => combo.classList.remove("bump"));

  onSettingsChange((s, prev) => {
    if (!s.controlHints) hideControlHint();
    if (!s.showFps) els.fps?.classList.add("hidden");
    if (JSON.stringify(s.keybinds) !== JSON.stringify(prev.keybinds) && inputMode === "keyboard") refreshGlyphs();
  });
  return els;
}

function changed(key, v) {
  if (last[key] === v) return false;
  last[key] = v;
  return true;
}

function clamp01(v) {
  v = +v;
  return v > 0 ? (v < 1 ? v : 1) : 0;
}

/** @param {object} s see index.js for the full shape; every field is optional. */
export function updateHud(s) {
  if (!els && !initHud()) return;
  if (!s) return;

  if (s.speed != null) {
    const v = Math.max(0, Math.round(s.speed));
    if (changed("speed", v)) els.speed.textContent = String(v);
  }
  if (s.distance != null) {
    const v = Math.max(0, Math.floor(s.distance));
    if (changed("dist", v)) els.distance.textContent = `${v} m`;
  }
  if (s.coins != null && changed("coins", s.coins | 0)) els.coins.textContent = `$${s.coins | 0}`;

  if (s.gas01 != null) {
    const g = Math.round(clamp01(s.gas01) * 200) / 2;
    if (changed("gas", g)) {
      els.gasFill.style.width = `${g}%`;
      const tier = g < 15 ? "critical" : g < 40 ? "low" : "ok";
      if (changed("gasTier", tier)) {
        els.gasBlock.classList.remove("ok", "low", "critical");
        els.gasBlock.classList.add(tier);
      }
    }
  }

  // Pursuit meter: the cop marker rides the end of the fill toward your car
  const p = s.pursuer;
  if (s.heat01 != null || p) {
    const near = p && p.count > 0 ? 1 - clamp01(p.nearestDist01) : 0;
    const v = Math.round(Math.max(clamp01(s.heat01 ?? 0), near) * 100);
    if (changed("heat", v)) {
      els.heatFill.style.width = `${v}%`;
      if (changed("heatHot", v >= 70)) els.heat.classList.toggle("hot", v >= 70);
    }
  }
  if (p) {
    const c = p.count | 0;
    if (changed("cops", c)) {
      els.copsChip.textContent = `×${c}`;
      els.copsChip.classList.toggle("hidden", c < 2);
    }
    if (changed("heli", !!p.helicopter)) els.heliChip.classList.toggle("hidden", !p.helicopter);
  }

  if (s.boost) {
    const on = !!s.boost.active;
    const off = on ? Math.round((1 - clamp01(s.boost.t01)) * 100) : 100;
    if (changed("boostOn", on)) els.boostGauge?.classList.toggle("active", on);
    if (changed("boostOff", off) && els.boostRing) els.boostRing.style.strokeDashoffset = String(off);
  }

  if (s.combo) updateCombo(s.combo);
  if (s.threats) updateThreats(s.threats);
  if (s.upcoming !== undefined) updateRoute(s.upcoming);
  if (s.lanes) updateLanes(s.lanes, !!s.highwayMode);
  else if (s.highwayMode != null && changed("hw", !!s.highwayMode)) els.lanes.classList.toggle("hw", !!s.highwayMode);
  if (s.biome && changed("biome", s.biome)) els.hud.dataset.biome = s.biome;
  if (s.paused != null && changed("paused", !!s.paused)) els.hud.classList.toggle("is-paused", !!s.paused);
}

function updateCombo(c) {
  const count = c.count | 0;
  const on = count >= 2 || (+c.mult || 1) > 1;
  if (changed("comboOn", on)) els.combo.classList.toggle("on", on);
  if (!on) return;
  if (changed("comboCount", count)) els.comboCount.textContent = String(count);
  const mult = Math.round((+c.mult || 1) * 10) / 10;
  const prevMult = last.comboMult;
  if (changed("comboMult", mult)) {
    els.comboX.textContent = String(mult);
    if (prevMult != null && mult > prevMult && !document.documentElement.classList.contains("reduce-motion")) {
      els.combo.classList.remove("bump");
      // class re-add on next frame restarts the keyframes without a forced reflow
      requestAnimationFrame(() => els.combo.classList.add("bump"));
    }
  }
  const off = Math.round((1 - clamp01(c.t01)) * 100);
  if (changed("comboOff", off)) els.comboRing.style.strokeDashoffset = String(off);
  if (changed("comboHot", off > 75)) els.combo.classList.toggle("hot", off > 75);
}

const tmpThreat = { "-1": null, 0: null, 1: null };
function updateThreats(list) {
  tmpThreat[-1] = tmpThreat[0] = tmpThreat[1] = null;
  for (let i = 0; i < list.length; i++) {
    const t = list[i];
    const side = t.side < 0 ? -1 : t.side > 0 ? 1 : 0;
    const cur = tmpThreat[side];
    if (!cur || (t.urgency01 || 0) > (cur.urgency01 || 0)) tmpThreat[side] = t;
  }
  for (const side of [-1, 0, 1]) {
    const t = tmpThreat[side];
    const el = els.threats[side];
    const u = t ? clamp01(t.urgency01 ?? 0.5) : 0;
    const on = !!t && u > 0.02;
    const key = `th${side}`;
    if (changed(key, on)) el.classList.toggle("on", on);
    if (!on) continue;
    const kind = t.kind || "traffic";
    if (changed(`${key}k`, kind)) {
      el.classList.remove("k-cop", "k-cross", "k-roadblock", "k-traffic", "k-helicopter");
      el.classList.add(`k-${kind}`);
      el.lastElementChild.textContent = THREAT_TAG[kind] || "";
    }
    const tier = u > 0.75 ? 3 : u > 0.4 ? 2 : 1;
    if (changed(`${key}u`, tier)) {
      el.classList.toggle("u2", tier === 2);
      el.classList.toggle("u3", tier === 3);
    }
    const op = Math.round((0.45 + u * 0.55) * 10) / 10;
    if (changed(`${key}o`, op)) el.style.setProperty("--tu", String(op));
  }
}

function fmtDist(m) {
  m = Math.max(0, m);
  if (m >= 1000) return `${(Math.round(m / 100) / 10).toFixed(1)} km`;
  if (m >= 100) return `${Math.round(m / 50) * 50} m`;
  return `${Math.max(0, Math.round(m / 10) * 10)} m`;
}

const KIND_TAB = { onramp: "ENTRANCE", offramp: "EXIT", fork: "SPLIT", light: "SIGNAL", gas: "FUEL", roadblock: "ROADBLOCK", tunnel: "TUNNEL" };

function updateRoute(up) {
  const on = !!up;
  if (changed("routeOn", on)) els.sign.classList.toggle("on", on);
  if (!on) return;
  const key = `${up.kind}|${up.label}|${JSON.stringify(up.options || null)}|${inputMode}`;
  if (changed("routeKey", key)) renderRoute(up);
  const d = fmtDist(+up.distM || 0);
  if (changed("routeDist", d)) els.signDist.textContent = d;
  const near = (+up.distM || 0) < 150;
  if (changed("routeNear", near)) els.sign.classList.toggle("near", near);
}

function renderRoute(up) {
  lastUp = up;
  const sign = els.sign;
  sign.className = `route-sign on k-${up.kind || "fork"}${last.routeNear ? " near" : ""}`;
  els.signKind.textContent = KIND_TAB[up.kind] || "AHEAD";
  els.signLabel.textContent = up.label || "";
  const opts = Array.isArray(up.options) ? up.options.slice(0, 2) : [];
  els.signOpts.classList.toggle("one", opts.length === 1);
  els.signOpts.innerHTML = opts.map((o) => {
    const dir = o.dir === "right" ? "right" : "left";
    const action = o.input === "left" || o.input === "right" ? o.input : dir;
    const arrow = o.straight ? SIGN_ARROW_UP : SIGN_ARROW;
    return `<div class="rs-opt ${dir}">${arrow}<span class="rs-text"><b>${esc(o.label)}</b>${o.hint ? `<small>${esc(o.hint)}</small>` : ""}${glyphHtml(action)}</span></div>`;
  }).join("");
}

function updateLanes(l, hw) {
  const count = Math.max(0, Math.min(8, l.count | 0));
  if (changed("laneCount", count)) {
    els.lanes.innerHTML = "<i class=\"lane\"></i>".repeat(count);
    els.lanes.classList.toggle("empty", count === 0);
    last.laneState = null;
  }
  if (changed("hw", hw)) els.lanes.classList.toggle("hw", hw);
  const closed = l.closed || [];
  const oncoming = l.oncoming || [];
  const state = `${l.current}|${closed.join(",")}|${oncoming.join(",")}`;
  if (!changed("laneState", state)) return;
  const cells = els.lanes.children;
  for (let i = 0; i < cells.length; i++) {
    const c = cells[i];
    c.classList.toggle("cur", i === l.current);
    c.classList.toggle("closed", closed.includes(i));
    c.classList.toggle("oncoming", oncoming.includes(i));
  }
}

function refreshGlyphs() {
  if (hint) renderHint();
  last.routeKey = null; // forces a re-render on the next updateHud
  if (last.routeOn && lastUp && els) renderRoute(lastUp); // keep current while paused
}

/** @param {"touch"|"keyboard"|"gamepad"} mode */
export function setInputMode(mode) {
  if (!["touch", "keyboard", "gamepad"].includes(mode) || mode === inputMode) return;
  inputMode = mode;
  document.documentElement.dataset.input = mode;
  refreshGlyphs();
}

export function getInputMode() {
  return inputMode;
}

function renderHint() {
  if (!els || !hint) return;
  els.ctlGlyph.innerHTML = hint.action ? glyphHtml(hint.action) : "";
  setText(els.ctlText, hint.text || "");
}

/**
 * Contextual prompt above the lane strip, e.g. showControlHint("left", "to take exit").
 * The glyph follows the input mode. No-op when settings.controlHints is off.
 */
export function showControlHint(action, text = "") {
  if (!els && !initHud()) return;
  if (!getSettings().controlHints) return;
  hint = { action, text };
  renderHint();
  els.ctl.classList.add("on");
}

export function hideControlHint() {
  hint = null;
  els?.ctl.classList.remove("on");
}

const TOAST_ICON = { achievement: ICONS.trophy, milestone: ICONS.flag, info: ICONS.info };
const TOAST_TAG = { achievement: "Achievement", milestone: "Milestone", info: "" };

/**
 * Stacked, auto-dismissing toast. icon may be an SVG/HTML string or a short emoji/text.
 * @param {string} text
 * @param {{ kind?: "achievement"|"info"|"milestone", icon?: string, sub?: string, ms?: number }} [opts]
 */
export function showToast(text, opts = {}) {
  if (!els) initHud();
  const host = els?.toasts || $("ui-toasts");
  if (!host) return null;
  const kind = ["achievement", "milestone", "info"].includes(opts.kind) ? opts.kind : "info";
  const icon = opts.icon ? (String(opts.icon).trim().startsWith("<") ? opts.icon : esc(opts.icon)) : TOAST_ICON[kind];
  const sub = opts.sub ?? TOAST_TAG[kind];
  const el = frag(`<div class="toast k-${kind}" role="status"><span class="toast-icon">${icon}</span><span class="toast-text">${sub ? `<small>${esc(sub)}</small>` : ""}<b>${esc(text)}</b></span></div>`);
  // In a run, toasts are one-at-a-time and brief so they never stack toward the road
  const inRun = !!document.querySelector("#panel-hud:not(.hidden)");
  if (inRun) while (host.firstElementChild) host.firstElementChild.remove();
  host.appendChild(el);
  while (host.children.length > 3) host.firstElementChild.remove();
  const ms = opts.ms ?? (inRun ? 1500 : kind === "achievement" ? 3600 : 2600);
  setTimeout(() => {
    el.classList.add("out");
    setTimeout(() => el.remove(), 320);
  }, ms);
  return el;
}

/**
 * Feed the frame time every frame; the readout refreshes 4×/s. Hidden unless settings.showFps.
 * @param {number} ms frame time in milliseconds
 */
export function showFps(ms) {
  if (!els && !initHud()) return;
  const el = els.fps;
  if (!el) return;
  if (!getSettings().showFps) {
    if (!el.classList.contains("hidden")) el.classList.add("hidden");
    return;
  }
  fpsAcc.frames++;
  fpsAcc.ms += +ms || 0;
  const now = performance.now();
  if (now - fpsAcc.t < 250) return;
  const avg = fpsAcc.ms / Math.max(1, fpsAcc.frames);
  const fps = avg > 0 ? Math.round(1000 / avg) : 0;
  fpsAcc = { t: now, frames: 0, ms: 0 };
  el.classList.remove("hidden");
  el.textContent = `${fps} FPS · ${avg.toFixed(1)} ms`;
  el.classList.toggle("slow", avg > 17.5 && avg <= 25);
  el.classList.toggle("bad", avg > 25);
}

/** For tests/debug: drop cached diff state so the next updateHud rewrites everything. */
export function resetHudCache() {
  for (const k of Object.keys(last)) delete last[k];
}
