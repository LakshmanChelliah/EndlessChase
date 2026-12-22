/**
 * Pre-run loadout (section#panel-loadout): car carousel, stat bars, run conditions, Daily Run,
 * START. Emits "loadoutStart" { carId, daily } and closes itself; "loadoutBack" on back/Esc;
 * "loadoutDaily" { daily } when the Daily Run toggle flips (call setLoadoutConditions to update).
 */
import { BUYABLE_CARS, previewUrl } from "../cars.js?v=201";
import { $, esc } from "./dom.js";
import { ICONS, weatherIcon } from "./icons.js";
import { emit } from "./actions.js";
import { isModalOpen, popModal, pushModal } from "./modal.js";

let root = null;
let st = null; // { save, cars, stats, conditions, daily, dailyAvailable, index }
let scrollRaf = 0;

const STAT_KEYS = [["speed", "Top speed"], ["accel", "Accel"], ["handling", "Handling"], ["brakes", "Brakes"]];
const TOD_LABEL = { night: "Night", dawn: "Dawn", day: "Day", golden: "Golden hour", goldenhour: "Golden hour", dusk: "Dusk" };

function cap(s) {
  s = String(s || "");
  return s ? s[0].toUpperCase() + s.slice(1) : "";
}

function isUnlocked(id) {
  const u = st.save?.unlocked;
  return Array.isArray(u) ? u.includes(id) : true;
}

function defaultStats(id) {
  const c = st.cars.find((x) => x.id === id) || {};
  const n = (v) => Math.max(0, Math.min(1, ((+v || 1) - 0.7) / 0.6));
  return { speed: n(c.speed), accel: n(c.accel), handling: n(c.handling), brakes: n(c.brakes) };
}

function condHtml(c = {}) {
  const tod = TOD_LABEL[String(c.timeOfDay || "").toLowerCase().replace(/[\s_-]/g, "")] || cap(c.timeOfDay);
  const main = c.label || [cap(c.weather), tod].filter(Boolean).join(", ") || "Clear, Night";
  const sub = c.label ? [cap(c.weather), tod].filter(Boolean).join(", ") : "Conditions change with every seed";
  return `<span class="lo-cond-icon">${weatherIcon(c.weather, c.timeOfDay)}</span>
    <span class="lo-cond-title">${st?.daily ? "Daily run conditions" : "Run conditions"}</span>
    <span class="lo-cond-main">${esc(main)}<small>${esc(sub)}</small></span>
    ${c.seed != null && c.seed !== "" ? `<span class="lo-cond-seed">#${esc(c.seed)}</span>` : ""}`;
}

function render() {
  root = $("panel-loadout");
  if (!root) return null;
  root.addEventListener("click", onClick);
  return root;
}

function fill() {
  const slides = st.cars.map((c) => {
    const locked = !isUnlocked(c.id);
    return `<div class="lo-slide${locked ? " locked" : ""}" data-id="${esc(c.id)}" role="group" aria-roledescription="slide" aria-label="${esc(c.name)}${locked ? ", locked" : ""}">
      <img src="${esc(previewUrl(c.id))}" alt="" loading="lazy" decoding="async" />
      ${locked ? `<span class="lo-lock">${ICONS.lock}$${(+c.cost || 0).toLocaleString("en-US")}</span>` : ""}
    </div>`;
  }).join("");
  root.innerHTML = `
    <div class="modal-head">
      <button type="button" class="icon-btn" data-act="back" aria-label="Back">${ICONS.back}</button>
      <div style="flex:1;min-width:0">
        <h2 class="modal-title" id="loadout-title">Choose your ride</h2>
      </div>
    </div>
    <div class="lo-stage">
      <div class="lo-track" tabindex="-1">${slides}</div>
      <button type="button" class="icon-btn lo-nav prev" data-act="prev" aria-label="Previous car">${ICONS.prev}</button>
      <button type="button" class="icon-btn lo-nav next" data-act="next" aria-label="Next car">${ICONS.next}</button>
      <div class="lo-namebar"><p class="lo-name" aria-live="polite"></p><span class="lo-count"></span></div>
      <div class="lo-dots" aria-hidden="true">${st.cars.map((c) => `<i class="${isUnlocked(c.id) ? "" : "locked"}"></i>`).join("")}</div>
    </div>
    <div class="modal-body">
      <div class="lo-stats">${STAT_KEYS.map(([k, l]) => `<div><div class="lo-stat-label">${l}<b data-sv="${k}"></b></div><div class="lo-bar"><i data-sb="${k}"></i></div></div>`).join("")}</div>
      <div class="card lo-cond" data-cond></div>
      <div class="card lo-daily${st.dailyAvailable ? "" : " hidden"}">
        <div class="set-label"><b>Daily Run</b><small>Today's city and weather, same for everyone</small></div>
        <button type="button" class="toggle" role="switch" aria-checked="${st.daily}" data-act="daily" aria-label="Daily Run"></button>
      </div>
    </div>
    <div class="modal-foot"><button type="button" class="btn primary lo-start" data-act="start">Start</button></div>`;
  root.querySelector("[data-cond]").innerHTML = condHtml(st.conditions);
  const track = root.querySelector(".lo-track");
  track.addEventListener("scroll", () => {
    if (scrollRaf) return;
    scrollRaf = requestAnimationFrame(() => {
      scrollRaf = 0;
      const w = track.clientWidth || 1;
      const i = Math.round(track.scrollLeft / w);
      if (i !== st.index) setIndex(i, false);
    });
  }, { passive: true });
}

function setIndex(i, scroll = true) {
  const n = st.cars.length;
  if (!n) return;
  i = Math.max(0, Math.min(n - 1, i));
  st.index = i;
  const car = st.cars[i];
  const locked = !isUnlocked(car.id);
  root.querySelector(".lo-name").textContent = car.name;
  root.querySelector(".lo-count").textContent = `${i + 1}/${n}`;
  root.querySelectorAll(".lo-dots i").forEach((d, k) => d.classList.toggle("on", k === i));
  root.querySelector("[data-act='prev']").disabled = i === 0;
  root.querySelector("[data-act='next']").disabled = i === n - 1;
  let stats;
  try { stats = st.stats ? st.stats(car.id) : null; } catch (_) { stats = null; }
  stats = stats || defaultStats(car.id);
  for (const [k] of STAT_KEYS) {
    const v = Math.max(0, Math.min(1, +stats[k] || 0));
    root.querySelector(`[data-sb="${k}"]`).style.transform = `scaleX(${v})`;
    root.querySelector(`[data-sv="${k}"]`).textContent = String(Math.round(v * 10));
  }
  const start = root.querySelector("[data-act='start']");
  start.disabled = locked;
  start.textContent = locked ? `Locked · $${(+car.cost || 0).toLocaleString("en-US")} in Garage` : (st.daily ? "Start daily run" : "Start");
  start.classList.toggle("lo-start", !locked);
  if (scroll) {
    const track = root.querySelector(".lo-track");
    const reduce = document.documentElement.classList.contains("reduce-motion");
    track.scrollTo({ left: i * track.clientWidth, behavior: reduce ? "auto" : "smooth" });
  }
}

function onClick(e) {
  const b = e.target.closest("button[data-act]");
  if (!b || b.disabled) return;
  switch (b.dataset.act) {
    case "prev": setIndex(st.index - 1); break;
    case "next": setIndex(st.index + 1); break;
    case "back": closeLoadout(); emit("loadoutBack"); break;
    case "daily":
      st.daily = !st.daily;
      b.setAttribute("aria-checked", String(st.daily));
      root.querySelector("[data-cond]").innerHTML = condHtml(st.conditions);
      setIndex(st.index, false);
      emit("loadoutDaily", { daily: st.daily });
      break;
    case "start": {
      const carId = st.cars[st.index]?.id;
      if (!carId || !isUnlocked(carId)) return;
      const daily = !!st.daily;
      closeLoadout();
      emit("loadoutStart", { carId, daily });
      break;
    }
    default: break;
  }
}

function onKey(e) {
  const tag = document.activeElement?.tagName;
  if (tag === "INPUT") return false;
  if (e.key === "ArrowLeft") { setIndex(st.index - 1); return true; }
  if (e.key === "ArrowRight") { setIndex(st.index + 1); return true; }
  return false;
}

/**
 * @param {{
 *   save: { unlocked: string[], selectedCar?: string, coins?: number },
 *   cars?: { id: string, name: string, cost?: number }[],
 *   stats?: (id: string) => { speed: number, accel: number, handling: number, brakes: number },
 *   conditions?: { weather?: string, timeOfDay?: string, seed?: string|number, label?: string },
 *   dailyAvailable?: boolean,
 *   daily?: boolean,
 * }} opts
 */
export function openLoadout(opts = {}) {
  if (!root && !render()) return;
  const cars = Array.isArray(opts.cars) && opts.cars.length ? opts.cars : BUYABLE_CARS;
  st = {
    save: opts.save || { unlocked: cars.map((c) => c.id) },
    cars,
    stats: typeof opts.stats === "function" ? opts.stats : null,
    conditions: opts.conditions || {},
    dailyAvailable: !!opts.dailyAvailable,
    daily: !!opts.daily && !!opts.dailyAvailable,
    index: 0,
  };
  fill();
  const sel = Math.max(0, cars.findIndex((c) => c.id === st.save.selectedCar));
  pushModal(root, { onEscape: () => { closeLoadout(); emit("loadoutBack"); }, onKey, focus: root.querySelector("[data-act='start']") });
  // Wait for layout so the track has a width before jumping to the equipped car
  requestAnimationFrame(() => {
    const track = root.querySelector(".lo-track");
    track.scrollLeft = sel * track.clientWidth;
    setIndex(sel, false);
  });
  setIndex(sel, false);
}

/** Update the run-conditions card while the loadout is open (e.g. after Daily Run toggles). */
export function setLoadoutConditions(conditions) {
  if (!st || !root) return;
  st.conditions = conditions || {};
  root.querySelector("[data-cond]").innerHTML = condHtml(st.conditions);
}

export function closeLoadout() {
  if (root && isModalOpen(root)) popModal(root);
}

/** Currently highlighted car id (or null when closed). */
export function getLoadoutCar() {
  return st && root && isModalOpen(root) ? st.cars[st.index]?.id ?? null : null;
}
