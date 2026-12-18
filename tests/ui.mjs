/**
 * UI module test for docs/js/ui/* (HUD extras, settings, pause, loadout, credits, toasts).
 * Runs before game.js wiring exists: imports the UI facade inside the page.
 * Usage: node tests/ui.mjs [baseUrl]   (static server must serve docs/ — `npm run serve`)
 * Screenshots: shots/ui/*.png at 390×844 @2x.
 */
import { chromium } from "playwright";
import { mkdirSync } from "node:fs";

const base = process.argv[2] || "http://localhost:4173";
const OUT = "shots/ui";
mkdirSync(OUT, { recursive: true });

const browser = await chromium.launch({
  headless: true,
  executablePath: process.env.CHROME_PATH || undefined,
  args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"],
});
const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, hasTouch: false });
const page = await ctx.newPage();
const errors = [];
page.on("pageerror", (e) => errors.push(String(e.stack || e)));
page.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });

let passed = 0;
function ok(cond, msg, extra) {
  if (!cond) throw new Error(`FAIL: ${msg}${extra !== undefined ? " " + JSON.stringify(extra) : ""}`);
  passed++;
}
const shot = (name) => page.screenshot({ path: `${OUT}/${name}.png` });
const settingsLS = () => page.evaluate(() => JSON.parse(localStorage.getItem("EndlessChase.Settings.v1") || "null"));
const actions = () => page.evaluate(() => window.__uiActions.slice());
const lastAction = async () => (await actions()).at(-1);
const visible = (sel) => page.evaluate((s) => { const e = document.querySelector(s); return !!e && !e.classList.contains("hidden") && getComputedStyle(e).display !== "none"; }, sel);

await page.goto(base, { waitUntil: "networkidle", timeout: 60000 });
await page.evaluate(() => {
  localStorage.removeItem("EndlessChase.Settings.v1");
  localStorage.setItem("EndlessChase.Hints.v1", JSON.stringify({ howto: true, coach: true }));
});
await page.reload({ waitUntil: "networkidle" });
await page.waitForFunction(() => !!window.__endlessChase?.getSave, null, { timeout: 20000 });
await page.waitForSelector("#btn-play");

// Every id game.js relies on must still exist
const REQUIRED = "btn-car-action btn-coach-next btn-howto btn-howto-next btn-howto-skip btn-menu btn-play btn-pump-hold btn-retry btn-up-accel btn-up-back btn-up-brakes btn-up-handling btn-up-speed btn-upgrades-go btn-upgrades-menu c car-list fx-flash fx-heat-vignette fx-speedlines game-stage go-coins go-high go-missions go-score go-title howto-body howto-callout howto-step howto-title hud-boost hud-coach hud-coach-text hud-coins hud-distance hud-gas-block hud-gas-fill hud-gas-hint hud-gas-warn hud-heat hud-heat-fill hud-high hud-lane-warn hud-light hud-merge-btn hud-mission hud-mission-clear hud-speed hud-station-float hud-turn menu-boarding menu-boarding-line menu-hero menu-high menu-missions panel-gameover panel-howto panel-hud panel-menu panel-pump panel-upgrades pump-bar-now pump-current pump-heat-fill pump-preview pump-shell up-accel-label up-accel-pips up-brakes-label up-brakes-pips up-car-name up-coins up-handling-label up-handling-pips up-speed-label up-speed-pips"
  + " btn-settings btn-credits btn-daily btn-pause go-stats fx-letterbox fx-damage panel-pause panel-settings panel-loadout panel-credits";
const missing = await page.evaluate((ids) => ids.split(" ").filter((id) => !document.getElementById(id)), REQUIRED);
ok(missing.length === 0, "required ids present", missing);

// Boot the UI module the way game.js will
await page.evaluate(async () => {
  window.__uiActions = [];
  const ui = await import("/js/ui/index.js");
  window.__ui = ui;
  ui.initUi({ autoInputMode: false });
  ui.setUiActionHandler((a, p) => window.__uiActions.push({ a, p }));
});
await page.waitForTimeout(3500); // let the menu street scene stream in
await shot("menu");

// ---------------- Settings ----------------
await page.click("#btn-settings");
await page.waitForSelector("#panel-settings:not(.hidden)");
ok((await lastAction()).a === "openSettings", "openSettings emitted from menu");
await page.waitForTimeout(400);
await shot("settings-graphics");

// Quality segmented control
await page.click('#panel-settings [data-seg="quality"][data-value="high"]');
ok((await settingsLS()).quality === "high", "quality → high");
await page.click('#panel-settings [data-toggle="autoQuality"]');
ok((await settingsLS()).autoQuality === false, "autoQuality toggled off");
const setRange = (key, v) => page.evaluate(([k, val]) => {
  const r = document.querySelector(`#panel-settings [data-range="${k}"]`);
  r.value = String(val);
  r.dispatchEvent(new Event("input", { bubbles: true }));
}, [key, v]);
await setRange("resScale", 75);
ok(Math.abs((await settingsLS()).resScale - 0.75) < 1e-6, "resScale → 0.75");
await page.click('#panel-settings [data-toggle="filmGrain"]');
ok((await settingsLS()).filmGrain === false, "filmGrain off");
await page.click('#panel-settings [data-toggle="showFps"]');
ok((await settingsLS()).showFps === true, "showFps on");

// Keyboard: arrow right on the tab list moves to Audio
await page.focus("#tab-graphics");
await page.keyboard.press("ArrowRight");
ok(await visible("#tp-audio"), "ArrowRight switches to Audio tab");
await setRange("masterVol", 40);
await setRange("musicVol", 25);
await setRange("sfxVol", 70);
await page.click('#panel-settings [data-toggle="muted"]');
let s = await settingsLS();
ok(Math.abs(s.masterVol - 0.4) < 1e-6 && Math.abs(s.musicVol - 0.25) < 1e-6 && Math.abs(s.sfxVol - 0.7) < 1e-6 && s.muted === true, "audio settings saved", s);
await page.waitForTimeout(200);
await shot("settings-audio");

await page.click("#tab-access");
await page.click('#panel-settings [data-seg="colorblind"][data-value="deuteranopia"]');
ok((await settingsLS()).colorblind === "deuteranopia", "colorblind → deuteranopia");
ok(await page.evaluate(() => document.documentElement.classList.contains("cb-deuteranopia")), "html.cb-deuteranopia applied");
await page.click('#panel-settings [data-toggle="highContrastHud"]');
ok(await page.evaluate(() => document.documentElement.classList.contains("hc")), "html.hc applied");
await setRange("hudScale", 115);
ok(await page.evaluate(() => document.documentElement.style.getPropertyValue("--hud-scale") === "1.15"), "--hud-scale = 1.15");
await page.click('#panel-settings [data-toggle="reduceMotion"]');
ok(await page.evaluate(() => document.documentElement.classList.contains("reduce-motion")), "html.reduce-motion applied");
await setRange("cameraShake", 40);
await page.click('#panel-settings [data-toggle="haptics"]');
await page.click('#panel-settings [data-toggle="controlHints"]');
s = await settingsLS();
ok(Math.abs(s.cameraShake - 0.4) < 1e-6 && s.haptics === false && s.controlHints === false && s.reduceMotion === true && s.highContrastHud === true, "accessibility settings saved", s);
await page.waitForTimeout(200);
await shot("settings-accessibility");

// Controls: rebind, conflict swap, Esc cancel
await page.click("#tab-controls");
await page.click('#panel-settings [data-bind="left"][data-slot="0"]');
await page.keyboard.press("KeyJ");
ok((await settingsLS()).keybinds.left[0] === "KeyJ", "left rebound to J");
await page.click('#panel-settings [data-bind="right"][data-slot="0"]');
await page.keyboard.press("KeyJ");
s = await settingsLS();
ok(s.keybinds.right[0] === "KeyJ" && s.keybinds.left[0] === "ArrowRight", "conflict swaps keys", s.keybinds);
await page.click('#panel-settings [data-bind="boost"][data-slot="0"]');
await page.keyboard.press("Escape");
ok((await settingsLS()).keybinds.boost[0] === "ArrowUp", "Esc cancels rebinding");
ok(await visible("#panel-settings"), "settings still open after cancelling a rebind");
await page.waitForTimeout(200);
await shot("settings-controls");
await page.click('#panel-settings [data-act="resetKeys"]');
ok((await settingsLS()).keybinds.left[0] === "ArrowLeft", "reset keys to defaults");

await page.keyboard.press("Escape");
ok(!(await visible("#panel-settings")), "Esc closes settings");
const closeA = await lastAction();
ok(closeA.a === "closeSettings" && closeA.p.from === "menu", "closeSettings emitted with from", closeA);

// Restore display settings for the remaining screenshots (keep reduce motion off for visuals)
await page.evaluate(async () => {
  const m = await import("/js/settings.js");
  m.updateSettings({ colorblind: "off", highContrastHud: false, hudScale: 1, reduceMotion: false, controlHints: true, showFps: true });
});

// ---------------- Credits ----------------
await page.click("#btn-credits");
await page.waitForSelector("#panel-credits:not(.hidden)");
ok((await lastAction()).a === "openCredits", "openCredits emitted");
ok(/Three\.js/.test(await page.textContent("#panel-credits")) && /Lakshman Chelliah/.test(await page.textContent("#panel-credits")), "credits list rendered");
await page.waitForTimeout(400);
await shot("credits");
await page.click('#panel-credits .modal-foot [data-act="close"]');
ok((await lastAction()).a === "closeCredits", "closeCredits emitted");

// ---------------- Daily button ----------------
await page.click("#btn-daily");
ok((await lastAction()).a === "dailyRun", "dailyRun emitted");

// ---------------- Loadout ----------------
await page.evaluate(() => {
  window.__ui.openLoadout({
    save: { unlocked: ["mobil", "coupe", "rally"], selectedCar: "coupe", coins: 320 },
    stats: (id) => ({ mobil: { speed: 0.4, accel: 0.35, handling: 0.5, brakes: 0.5 }, coupe: { speed: 0.55, accel: 0.5, handling: 0.55, brakes: 0.6 }, rally: { speed: 0.6, accel: 0.8, handling: 0.95, brakes: 0.9 } }[id] || { speed: 0.8, accel: 0.8, handling: 0.7, brakes: 0.7 }),
    conditions: { weather: "rain", timeOfDay: "night", seed: 48213, label: "Neon downpour" },
    dailyAvailable: true,
  });
});
await page.waitForSelector("#panel-loadout:not(.hidden)");
await page.waitForTimeout(700);
ok((await page.textContent("#panel-loadout .lo-name")) === "Coupe", "loadout opens on selected car");
await shot("loadout");
await page.click('#panel-loadout [data-act="next"]');
await page.waitForTimeout(500);
ok((await page.textContent("#panel-loadout .lo-name")) === "Van", "next car");
ok(await page.evaluate(() => document.querySelector('#panel-loadout [data-act="start"]').disabled), "locked car disables start");
await shot("loadout-locked");
await page.keyboard.press("ArrowLeft");
await page.waitForTimeout(500);
ok((await page.textContent("#panel-loadout .lo-name")) === "Coupe", "ArrowLeft goes back");
await page.click('#panel-loadout [data-act="daily"]');
ok((await lastAction()).a === "loadoutDaily", "loadoutDaily emitted");
await page.click('#panel-loadout [data-act="start"]');
const startA = await lastAction();
ok(startA.a === "loadoutStart" && startA.p.carId === "coupe" && startA.p.daily === true, "loadoutStart payload", startA);
ok(!(await visible("#panel-loadout")), "loadout closed after start");

// ---------------- HUD (real run behind it) ----------------
// This test owns the UI action handler, so start the run directly (Start Engine opens the loadout).
await page.evaluate(() => { window.__ui.closeLoadout?.(); window.__endlessChase.startRun({ instant: true }); });
// game.js is being reworked in parallel: use the real run when it starts, otherwise stage the HUD
const realRun = await page.waitForFunction(() => window.__endlessChase?.getState()?.running === true, null, { timeout: 15000 })
  .then(() => true).catch(() => false);
if (!realRun) {
  console.warn("[ui test] run did not start; staging HUD over the current scene");
  await page.evaluate(() => {
    for (const id of ["panel-menu", "menu-hero", "menu-boarding"]) document.getElementById(id).classList.add("hidden");
    document.getElementById("panel-hud").classList.remove("hidden");
  });
}
const busy = {
  speed: 87, distance: 1834, coins: 412, gas01: 0.32, heat01: 0.55,
  boost: { active: true, t01: 0.6 },
  combo: { count: 7, mult: 3, t01: 0.55 },
  pursuer: { count: 3, nearestDist01: 0.35, helicopter: true },
  threats: [{ side: -1, kind: "cop", urgency01: 0.9 }, { side: 1, kind: "traffic", urgency01: 0.45 }, { side: 0, kind: "cop", urgency01: 0.6 }],
  upcoming: { kind: "offramp", label: "Highway 400", distM: 420, options: [{ dir: "left", label: "Suburbs", hint: "Quiet streets" }, { dir: "right", label: "Highway", hint: "Faster, more cops" }] },
  lanes: { count: 5, current: 2, closed: [4], oncoming: [0] },
  highwayMode: false, biome: "city", paused: false,
};
const hudCheck = await page.evaluate((st) => {
  const ui = window.__ui;
  ui.setInputMode("keyboard");
  ui.updateHud(st);
  ui.updateHud({ ...st, combo: { ...st.combo, t01: 0.5 } });
  ui.showControlHint("right", "Take the exit");
  ui.showToast("Near miss streak ×5", { kind: "achievement" });
  ui.showToast("2 km without a scratch", { kind: "milestone" });
  for (let i = 0; i < 20; i++) ui.showFps(16.4);
  return {
    sign: document.getElementById("hud-route").classList.contains("on"),
    signText: document.getElementById("hud-route").textContent.replace(/\s+/g, " ").trim(),
    combo: document.getElementById("hud-combo").classList.contains("on"),
    lanes: document.querySelectorAll("#hud-lanes .lane").length,
    cur: document.querySelectorAll("#hud-lanes .lane.cur").length,
    threatsOn: document.querySelectorAll(".threat.on").length,
    hint: document.getElementById("hud-hint").classList.contains("on"),
    hintKey: document.querySelector("#hud-hint .keycap")?.textContent,
    toasts: document.querySelectorAll("#ui-toasts .toast").length,
  };
}, busy);
ok(hudCheck.sign && /HIGHWAY 400|Highway 400/i.test(hudCheck.signText) && /400 m/.test(hudCheck.signText), "route sign shows", hudCheck);
ok(hudCheck.combo && hudCheck.lanes === 5 && hudCheck.cur === 1 && hudCheck.threatsOn === 3, "combo, lanes, threats", hudCheck);
ok(hudCheck.hint && hudCheck.hintKey === "→" && hudCheck.toasts === 1, "keyboard hint glyph + one-at-a-time in-run toast", hudCheck);

// Diffing: an identical update must not touch the DOM (freeze the live game so only this test writes)
await page.evaluate(() => window.__endlessChase.debugFreeze?.(true));
const mutations = await page.evaluate(async (st) => {
  const ui = window.__ui;
  // Prime once: the live game wrote its own state last frame
  ui.updateHud({ ...st, combo: { ...st.combo, t01: 0.5 }, heat01: undefined, pursuer: undefined });
  await new Promise((r) => setTimeout(r, 60));
  const targets = ["hud-route", "hud-combo", "hud-lanes", "hud-boost-gauge", "hud-hint"].map((id) => document.getElementById(id));
  let n = 0;
  const mo = new MutationObserver((l) => { n += l.length; });
  for (const t of targets) mo.observe(t, { subtree: true, childList: true, attributes: true, characterData: true });
  for (let i = 0; i < 30; i++) ui.updateHud({ ...st, combo: { ...st.combo, t01: 0.5 }, heat01: undefined, pursuer: undefined });
  await new Promise((r) => setTimeout(r, 30));
  mo.disconnect();
  return n;
}, busy);
ok(mutations === 0, "identical updateHud frames cause no DOM mutations", mutations);
await page.evaluate(() => window.__endlessChase.debugFreeze?.(false));

// Freeze the scene so the screenshot is stable
await page.waitForTimeout(400);
await page.evaluate((st) => window.__ui.updateHud({ ...st, heat01: 0.55 }), busy);
await shot("hud-busy");

// Touch glyphs + gamepad glyphs
await page.evaluate(() => window.__ui.setInputMode("touch"));
ok((await page.textContent("#hud-hint .keycap")) === "SWIPE →", "touch hint glyph");
await page.evaluate(() => {
  window.__ui.updateHud({ upcoming: { kind: "fork", label: "Downtown split", distM: 140, options: [{ dir: "left", label: "Docks" }, { dir: "right", label: "Uptown" }] }, highwayMode: true, lanes: { count: 4, current: 1, closed: [], oncoming: [] } });
});
await page.waitForTimeout(300);
await shot("hud-touch");
await page.evaluate(() => window.__ui.setInputMode("gamepad"));
ok((await page.textContent("#hud-hint .keycap")) === "RB", "gamepad hint glyph");
await page.evaluate(() => {
  window.__ui.hideControlHint();
  window.__ui.updateHud({ upcoming: null, combo: { count: 0, mult: 1, t01: 0 }, threats: [] });
});
ok(!(await page.evaluate(() => document.getElementById("hud-route").classList.contains("on"))), "route sign hides");
ok((await page.evaluate(() => document.querySelectorAll(".threat.on").length)) === 0, "threats clear");

// HUD pause button + pause panel
await page.click("#btn-pause");
ok((await lastAction()).a === "pause", "HUD pause button emits pause");
await page.evaluate(() => window.__ui.showPause());
await page.waitForSelector("#panel-pause:not(.hidden)");
await page.waitForTimeout(400);
await shot("pause");
// Arrow keys must not reach the game while paused
const keyLeak = await page.evaluate(() => {
  let leaked = 0;
  const f = () => { leaked++; };
  window.addEventListener("keydown", f);
  document.getElementById("panel-pause").querySelector("button").focus();
  document.activeElement.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowLeft", code: "ArrowLeft", bubbles: true }));
  window.removeEventListener("keydown", f);
  return leaked;
});
ok(keyLeak === 0, "keys do not reach window (game) listeners while a modal is open", keyLeak);
await page.click('#panel-pause [data-act="settings"]');
await page.waitForSelector("#panel-settings:not(.hidden)");
ok((await lastAction()).p.from === "pause", "settings from pause");
await page.keyboard.press("Escape");
ok(await visible("#panel-pause") && !(await visible("#panel-settings")), "Esc returns from settings to pause");
await page.keyboard.press("Escape");
ok(!(await visible("#panel-pause")) && (await lastAction()).a === "resume", "Esc resumes");
await page.evaluate(() => window.__ui.showPause());
await page.click('#panel-pause [data-act="restart"]');
ok((await lastAction()).a === "restart", "restart emitted");
await page.evaluate(() => window.__ui.showPause());
await page.click('#panel-pause [data-act="quit"]');
ok((await lastAction()).a === "quit", "quit emitted");

// FX hooks
await page.evaluate(() => { window.__ui.setCinematic(true); window.__ui.flashDamage(); });
ok(await page.evaluate(() => document.documentElement.classList.contains("cinematic")), "cinematic class");
await page.evaluate(() => window.__ui.setCinematic(false));

// ---------------- Game over (staged: game.js owns the real flow) ----------------
await page.evaluate(() => {
  for (const id of ["panel-hud", "panel-menu"]) document.getElementById(id).classList.add("hidden");
  const go = document.getElementById("panel-gameover");
  go.classList.remove("hidden");
  go.classList.add("go-bust");
  document.getElementById("go-title").textContent = "Busted!";
  document.getElementById("go-score").textContent = "1834 m";
  const hi = document.getElementById("go-high");
  hi.textContent = "NEW BEST 1834 m";
  hi.classList.add("is-new");
  document.getElementById("go-coins").textContent = "+$412";
  document.getElementById("go-missions").innerHTML = '<p class="go-mission-line">GAS CLEAR +$40</p><p class="go-mission-bonus">BONUS +$20</p>';
  document.getElementById("btn-retry").disabled = false;
  window.__ui.setGameOverStats([{ label: "Near misses", value: 23 }, { label: "Top speed", value: "112" }, { label: "Max combo", value: "x6" }]);
});
ok((await page.evaluate(() => document.querySelectorAll("#go-stats .go-stat").length)) === 3, "go-stats filled");
await page.waitForTimeout(500);
await shot("gameover");

// ---------------- Garage + how-to (game.js panels, restyled) ----------------
await page.evaluate(() => {
  document.getElementById("panel-gameover").classList.add("hidden");
  document.getElementById("panel-menu").classList.remove("hidden");
});
await page.click("#btn-upgrades-menu");
await page.waitForSelector("#panel-upgrades:not(.hidden)");
await page.waitForTimeout(500);
await shot("garage");
await page.click("#btn-up-back");
await page.waitForSelector("#panel-menu:not(.hidden)");
await page.click("#btn-howto");
await page.waitForSelector("#panel-howto:not(.hidden)");
await page.waitForTimeout(400);
await shot("howto");

// Desktop landscape: the 9:16 stage is letterboxed and the UI stays inside it
await page.setViewportSize({ width: 1280, height: 720 });
await page.waitForTimeout(600);
const stageBox = await page.evaluate(() => { const r = document.getElementById("game-stage").getBoundingClientRect(); const u = document.getElementById("ui").getBoundingClientRect(); return { sw: r.width, uw: u.width, ul: u.left, sl: r.left }; });
ok(Math.abs(stageBox.sw - stageBox.uw) < 1 && Math.abs(stageBox.sl - stageBox.ul) < 1, "UI layer matches the stage in landscape", stageBox);
await page.screenshot({ path: `${OUT}/desktop-howto.png` });

// Only UI-module errors fail this test; game.js is under concurrent rework (reported, not fatal)
const uiErrors = errors.filter((e) => /\/js\/ui\/|styles\.css/.test(e));
const otherErrors = errors.filter((e) => !uiErrors.includes(e) && !/favicon|net::ERR/i.test(e));
if (otherErrors.length) console.warn("[ui test] non-UI page errors:", otherErrors.slice(0, 3));
ok(uiErrors.length === 0, "no UI page errors", uiErrors);

console.log(`UI_OK ${passed} checks · screenshots in ${OUT}/`);
await browser.close();
