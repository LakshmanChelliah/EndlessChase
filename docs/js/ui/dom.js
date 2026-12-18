/**
 * Tiny DOM helpers shared by the UI modules. No framework, no per-frame allocation.
 */
export const $ = (id) => document.getElementById(id);

/** Escape text for safe interpolation into innerHTML templates. */
export function esc(v) {
  return String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

/** Create an element from an HTML string (single root). */
export function frag(html) {
  const t = document.createElement("template");
  t.innerHTML = html.trim();
  return t.content.firstElementChild;
}

/** Set textContent only when it changed (cheap per-frame writes). */
export function setText(el, v) {
  if (el && el.textContent !== v) el.textContent = v;
}

/** Elements that can take keyboard focus inside a root, in DOM order. */
export function focusables(root) {
  return [...root.querySelectorAll('button:not([disabled]), [href], input:not([disabled]), [tabindex]:not([tabindex="-1"])')]
    .filter((el) => el.offsetParent !== null || el === document.activeElement);
}

/** Restart a CSS animation class without forcing layout every frame (rare events only). */
export function pulseClass(el, cls) {
  if (!el) return;
  el.classList.remove(cls);
  requestAnimationFrame(() => el.classList.add(cls));
}
