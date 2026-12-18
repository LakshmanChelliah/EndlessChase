/**
 * Achievements — small, skill-based goals. Persisted on their own key so they can
 * never corrupt the progress save. No grind, no currency gates.
 *
 *   unlock(id) → definition if newly unlocked, else null
 *   listAchievements() → [{ id, title, desc, unlocked }]
 */
const KEY = "EndlessChase.Achievements.v1";

export const ACHIEVEMENTS = [
  { id: "onramp", title: "Merge Lane", desc: "Take a highway on-ramp" },
  { id: "dodge", title: "Not Today", desc: "Dodge a police ram" },
  { id: "roadblock", title: "Threading the Needle", desc: "Slip through a roadblock gap" },
  { id: "roadblock3", title: "Blockade Runner", desc: "Clear 3 roadblocks in one run" },
  { id: "combo5", title: "Close Shave", desc: "Chain a 5× near-miss combo" },
  { id: "combo10", title: "Paint Trader", desc: "Chain a 10× near-miss combo" },
  { id: "nos", title: "Hit It", desc: "Fire a full NOS charge" },
  { id: "heli", title: "Eye in the Sky", desc: "Survive 20 s under the helicopter" },
  { id: "d1000", title: "Getaway", desc: "Drive 1,000 m in one run" },
  { id: "d3000", title: "Ghost", desc: "Drive 3,000 m in one run" },
  { id: "storm", title: "Storm Chaser", desc: "Drive 500 m in a thunderstorm" },
  { id: "snow", title: "Black Ice", desc: "Drive 500 m in snow" },
  { id: "daily", title: "Regular", desc: "Finish a Daily Run" },
  { id: "scrape", title: "Trading Paint", desc: "Survive a scrape" },
];

let state = null;
function load() {
  if (state) return state;
  try { state = JSON.parse(localStorage.getItem(KEY) || "{}") || {}; } catch (_) { state = {}; }
  return state;
}

export function unlock(id) {
  const s = load();
  if (s[id]) return null;
  const def = ACHIEVEMENTS.find((a) => a.id === id);
  if (!def) return null;
  s[id] = Date.now();
  try { localStorage.setItem(KEY, JSON.stringify(s)); } catch (_) { /* private mode */ }
  return def;
}

export function isUnlocked(id) {
  return !!load()[id];
}

export function listAchievements() {
  const s = load();
  return ACHIEVEMENTS.map((a) => ({ ...a, unlocked: !!s[a.id] }));
}

export function achievementCount() {
  const s = load();
  return { done: ACHIEVEMENTS.filter((a) => s[a.id]).length, total: ACHIEVEMENTS.length };
}
