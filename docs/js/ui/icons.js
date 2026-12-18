/** Inline SVG icons (stroke = currentColor unless noted). */
const s = (body, vb = "0 0 24 24") => `<svg viewBox="${vb}" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;

export const ICONS = {
  close: s('<path d="M6 6l12 12M18 6L6 18"/>'),
  back: s('<path d="M15 5l-7 7 7 7"/>'),
  prev: s('<path d="M15 5l-7 7 7 7"/>'),
  next: s('<path d="M9 5l7 7-7 7"/>'),
  lock: s('<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/>'),
  trophy: s('<path d="M8 4h8v5a4 4 0 0 1-8 0z"/><path d="M8 6H5a3 3 0 0 0 3 4M16 6h3a3 3 0 0 1-3 4M12 13v4M8 21h8M9 17h6"/>'),
  info: s('<circle cx="12" cy="12" r="9"/><path d="M12 11v6M12 7.5v.5"/>'),
  flag: s('<path d="M5 21V4M5 4h11l-2 4 2 4H5"/>'),
  heli: s('<path d="M3 5h14M10 5v3"/><path d="M6 12a4 4 0 0 1 4-4h3a5 5 0 0 1 0 10h-3a4 4 0 0 1-4-4z"/><path d="M18 13h3M9 18l-1 2M14 18l1 2"/>'),
  // Weather / time of day (fills tuned for the dark condition tile)
  moon: s('<path d="M20 14.5A8 8 0 1 1 9.5 4a6.5 6.5 0 0 0 10.5 10.5z" fill="#ffe2a8" stroke="#ffe2a8"/>'),
  sun: s('<circle cx="12" cy="12" r="4.5" fill="#ffcf5c" stroke="#ffcf5c"/><path d="M12 2v2.5M12 19.5V22M2 12h2.5M19.5 12H22M4.9 4.9l1.8 1.8M17.3 17.3l1.8 1.8M4.9 19.1l1.8-1.8M17.3 6.7l1.8-1.8" stroke="#ffcf5c"/>'),
  sunset: s('<path d="M7 16a5 5 0 0 1 10 0" fill="#ff9a3c" stroke="#ff9a3c"/><path d="M3 16h18M5 20h14M12 4v4M5.5 9.5l1.6 1.6M18.5 9.5l-1.6 1.6" stroke="#ffb547"/>'),
  cloud: s('<path d="M7 18a4.5 4.5 0 0 1-.6-9 6 6 0 0 1 11.3 1.6A3.8 3.8 0 0 1 17.5 18z" fill="#b9c4d8" stroke="#b9c4d8"/>'),
  rain: s('<path d="M7 14a4.5 4.5 0 0 1-.6-9 6 6 0 0 1 11.3 1.6A3.8 3.8 0 0 1 17.5 14z" fill="#9fb0cc" stroke="#9fb0cc"/><path d="M8 17l-1 3M12 17l-1 3M16 17l-1 3" stroke="#4fe3ff"/>'),
  storm: s('<path d="M7 13a4.5 4.5 0 0 1-.6-9 6 6 0 0 1 11.3 1.6A3.8 3.8 0 0 1 17.5 13z" fill="#7f8ca6" stroke="#7f8ca6"/><path d="M12.5 13l-2.5 4h3l-2 4" stroke="#ffcf5c"/>'),
  fog: s('<path d="M4 9h16M3 13h18M5 17h14" stroke="#c9d3e3"/>'),
  snow: s('<path d="M12 3v18M4.2 7.5l15.6 9M4.2 16.5l15.6-9" stroke="#e6f3ff"/>'),
};

/** Arrow used on the route sign: an up-then-bend highway arrow pointing left. */
export const SIGN_ARROW = '<svg class="rs-arrow" viewBox="0 0 24 24" aria-hidden="true"><path d="M16 21V12a3 3 0 0 0-3-3H7" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round"/><path d="M9.5 4.5L4.5 9l5 4.5" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/></svg>';
export const SIGN_ARROW_UP = '<svg class="rs-arrow" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 21V5M6 10.5L12 4.5l6 6" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/></svg>';

export function weatherIcon(weather, timeOfDay) {
  const w = String(weather || "").toLowerCase();
  if (w.includes("storm") || w.includes("thunder")) return ICONS.storm;
  if (w.includes("rain") || w.includes("drizzle") || w.includes("wet")) return ICONS.rain;
  if (w.includes("snow")) return ICONS.snow;
  if (w.includes("fog") || w.includes("mist") || w.includes("haze")) return ICONS.fog;
  if (w.includes("cloud") || w.includes("overcast")) return ICONS.cloud;
  const t = String(timeOfDay || "").toLowerCase();
  if (t.includes("night") || t.includes("midnight")) return ICONS.moon;
  if (t.includes("golden") || t.includes("dusk") || t.includes("dawn") || t.includes("sunset") || t.includes("sunrise")) return ICONS.sunset;
  return ICONS.sun;
}
