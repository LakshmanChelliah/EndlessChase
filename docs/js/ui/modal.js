/**
 * Modal stack for the js/ui panels (loadout, pause, settings, credits).
 * While a modal is open, key events are captured on document (capture phase) and stopped so
 * game.js's window listeners never steer the car; focus is trapped; Esc goes to the top modal;
 * ArrowUp/ArrowDown walk focus like a console menu.
 */
import { focusables } from "./dom.js";

const stack = [];
let installed = false;

/**
 * @param {HTMLElement} el section.panel.modal
 * @param {{ onEscape?: () => void, onKey?: (e: KeyboardEvent) => boolean, focus?: HTMLElement|null }} opts
 */
export function pushModal(el, opts = {}) {
  install();
  const existing = stack.findIndex((m) => m.el === el);
  if (existing >= 0) stack.splice(existing, 1);
  stack.push({ el, returnFocus: document.activeElement, ...opts });
  el.classList.remove("hidden");
  el.classList.remove("panel-enter");
  requestAnimationFrame(() => el.classList.add("panel-enter"));
  const target = opts.focus || focusables(el)[0];
  // Focus after display so focus-visible styling and scrolling work
  requestAnimationFrame(() => target?.focus({ preventScroll: true }));
}

export function popModal(el) {
  const i = stack.findIndex((m) => m.el === el);
  el.classList.add("hidden");
  el.classList.remove("panel-enter");
  if (i < 0) return;
  const [m] = stack.splice(i, 1);
  const rf = m.returnFocus;
  if (rf && document.contains(rf) && rf.offsetParent !== null) rf.focus({ preventScroll: true });
  else if (stack.length) focusables(stack[stack.length - 1].el)[0]?.focus({ preventScroll: true });
  else document.activeElement?.blur?.();
}

export function isModalOpen(el) {
  return el ? stack.some((m) => m.el === el) : stack.length > 0;
}

export function topModal() {
  return stack[stack.length - 1]?.el || null;
}

function install() {
  if (installed) return;
  installed = true;
  document.addEventListener("keydown", onKeyDown, true);
  document.addEventListener("keyup", (e) => { if (stack.length) e.stopPropagation(); }, true);
}

function onKeyDown(e) {
  const top = stack[stack.length - 1];
  if (!top) return;
  e.stopPropagation();
  if (top.onKey && top.onKey(e)) { e.preventDefault(); return; }
  if (e.key === "Escape") {
    e.preventDefault();
    top.onEscape?.();
    return;
  }
  const list = focusables(top.el);
  if (!list.length) return;
  const idx = list.indexOf(document.activeElement);
  if (e.key === "Tab") {
    e.preventDefault();
    const n = (idx + (e.shiftKey ? -1 : 1) + list.length) % list.length;
    list[n].focus();
    return;
  }
  if (e.key === "ArrowDown" || e.key === "ArrowUp") {
    e.preventDefault();
    const dir = e.key === "ArrowDown" ? 1 : -1;
    const n = idx < 0 ? 0 : Math.min(list.length - 1, Math.max(0, idx + dir));
    list[n].focus();
    list[n].scrollIntoView?.({ block: "nearest" });
  }
}
