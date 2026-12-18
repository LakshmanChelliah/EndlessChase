/**
 * Credits panel (section#panel-credits). CREDITS is data: the lead appends entries
 * (e.g. CREDITS.push({ what, who, license, url })) before or after first open.
 */
import { $, esc } from "./dom.js";
import { ICONS } from "./icons.js";
import { emit } from "./actions.js";
import { isModalOpen, popModal, pushModal } from "./modal.js";

/** @type {{ what: string, who: string, license: string, url?: string }[]} */
export const CREDITS = [
  { what: "Three.js", who: "mrdoob & contributors", license: "MIT", url: "https://threejs.org" },
  { what: "Lowpoly cars", who: "Cosmo", license: "CC0" },
  { what: "Orbitron typeface", who: "Matt McInerney", license: "SIL OFL 1.1" },
  { what: "Rajdhani typeface", who: "Indian Type Foundry", license: "SIL OFL 1.1" },
  { what: "Press Start 2P typeface", who: "CodeMan38", license: "SIL OFL 1.1" },
  { what: "Procedural textures & audio", who: "Generated in-game", license: "CC0" },
];

export const GAME_BY = "Lakshman Chelliah";

let root = null;

function render() {
  root = $("panel-credits");
  if (!root) return null;
  root.addEventListener("click", (e) => {
    if (e.target.closest("[data-act='close']")) closeCredits();
  });
  return root;
}

function fill() {
  const items = CREDITS.map((c) => `<li class="credit"><span class="credit-what">${c.url ? `<a href="${esc(c.url)}" target="_blank" rel="noopener noreferrer">${esc(c.what)}</a>` : esc(c.what)}</span>`
    + `<span class="credit-who">${esc(c.who)}</span><span class="credit-lic">${esc(c.license)}</span></li>`).join("");
  root.innerHTML = `
    <div class="modal-head">
      <h2 class="modal-title" id="credits-title">Credits</h2>
      <button type="button" class="icon-btn" data-act="close" aria-label="Close credits">${ICONS.close}</button>
    </div>
    <div class="modal-body">
      <ul class="credits-list set-list">${items}</ul>
      <div class="credits-sign"><span>A game by</span><b>${esc(GAME_BY)}</b></div>
    </div>
    <div class="modal-foot"><button type="button" class="btn primary" data-act="close">Back</button></div>`;
}

export function openCredits() {
  if (!root && !render()) return;
  fill();
  pushModal(root, { onEscape: closeCredits, focus: root.querySelector(".modal-foot .btn") });
}

export function closeCredits() {
  if (!root || !isModalOpen(root)) return;
  popModal(root);
  emit("closeCredits");
}
