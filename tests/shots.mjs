/**
 * Deterministic screenshot sweep (headless Chrome).
 *   node tests/shots.mjs [baseUrl] --out=shots/after --set=conditions|tiers|features|all [--dpr=2]
 *
 * conditions: one gameplay frame per time-of-day × weather (fixed seeds found by search)
 * tiers:      same seed/camera at Low / Medium / High / Ultra
 * features:   highway, turning/drift, menu, settings, pause, loadout (via game debug hooks)
 * Prints SHOT <file> <json-state> per image and SHOTS_OK at the end.
 */
import fs from "node:fs";
import path from "node:path";
import { chromium } from "playwright";

const args = Object.fromEntries(process.argv.slice(2).filter((a) => a.startsWith("--")).map((a) => {
  const [k, v] = a.slice(2).split("=");
  return [k, v ?? "1"];
}));
const base = process.argv.slice(2).find((a) => !a.startsWith("--")) || "http://localhost:4173";
const out = args.out || "shots/after";
const set = args.set || "all";
const dpr = Number(args.dpr || 1);
fs.mkdirSync(out, { recursive: true });

const browser = await chromium.launch({
  headless: true,
  executablePath: process.env.CHROME_PATH || undefined,
  args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"],
});
const errors = [];

async function open({ seed = null, tier = "high", settings = {} } = {}) {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, deviceScaleFactor: dpr });
  page.on("pageerror", (e) => errors.push(String(e)));
  page.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });
  await page.addInitScript(({ seed, tier, settings }) => {
    localStorage.setItem("EndlessChase.Hints.v1", JSON.stringify({ howto: true, coach: true }));
    localStorage.setItem("EndlessChase.Settings.v1", JSON.stringify({ quality: tier, autoQuality: false, filmGrain: false, ...settings }));
    if (seed != null) window.__EC_FORCE_SEED = seed;
    Math.random = (() => { let t = 12345; return () => { t = (t + 0x6d2b79f5) | 0; let r = Math.imul(t ^ (t >>> 15), 1 | t); r = (r + Math.imul(r ^ (r >>> 7), 61 | r)) ^ r; return ((r ^ (r >>> 14)) >>> 0) / 4294967296; }; })();
  }, { seed, tier, settings });
  await page.goto(base, { waitUntil: "load", timeout: 90000 });
  await page.waitForFunction(() => !!window.__endlessChase?.startRun, null, { timeout: 90000 });
  return page;
}

async function shot(page, name) {
  const file = path.join(out, `${name}.png`);
  await page.screenshot({ path: file });
  const st = await page.evaluate(() => {
    const s = window.__endlessChase.getState();
    return { biome: s.biome, conditions: s.conditions?.label, gfx: s.gfx, render: window.__endlessChase.getRenderInfo() };
  });
  console.log("SHOT", file, JSON.stringify(st));
}

async function drive(page, ms = 3000, { clear = true } = {}) {
  await page.evaluate(() => window.__endlessChase.startRun({ instant: true }));
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (clear) await page.evaluate(() => window.__endlessChase.debugClearHazards?.());
    await page.waitForTimeout(250);
  }
}

/** Find seeds that roll each condition combo we want to show. */
async function findSeeds(wanted) {
  const page = await open();
  const found = await page.evaluate((wanted) => {
    const res = {};
    for (let s = 1; s < 4000 && Object.keys(res).length < wanted.length; s++) {
      const c = window.__endlessChase.rollConditions(s);
      const key = `${c.timeOfDay}-${c.weather}`;
      if (wanted.includes(key) && !res[key]) res[key] = s;
    }
    return res;
  }, wanted);
  await page.close();
  return found;
}

if (set === "conditions" || set === "all") {
  const wanted = ["night-clear", "night-rain", "dusk-storm", "golden-clear", "day-clear", "dawn-fog", "night-snow", "day-overcast"];
  const seeds = await findSeeds(wanted);
  for (const key of wanted) {
    if (seeds[key] == null) continue;
    const page = await open({ seed: seeds[key] });
    await drive(page, 2600);
    await shot(page, `cond-${key}`);
    await page.close();
  }
}

if (set === "tiers" || set === "all") {
  const seeds = await findSeeds(["night-rain"]);
  for (const tier of ["low", "medium", "high", "ultra"]) {
    const page = await open({ seed: seeds["night-rain"], tier });
    await drive(page, 2600);
    await shot(page, `tier-${tier}`);
    await page.close();
  }
}

if (set === "features" || set === "all") {
  const seeds = await findSeeds(["night-clear", "golden-clear"]);
  // Title street
  let page = await open({ seed: seeds["night-clear"] });
  await page.waitForTimeout(1500);
  await shot(page, "feature-menu");
  await page.close();
  // Highway
  page = await open({ seed: seeds["golden-clear"] });
  await drive(page, 800);
  await page.evaluate(() => window.__endlessChase.debugGoHighway?.());
  for (let i = 0; i < 14; i++) {
    await page.evaluate(() => { window.__endlessChase.debugClearHazards?.(); window.__endlessChase.debugAdvance?.(10); });
    await page.waitForTimeout(220);
  }
  await page.waitForTimeout(800);
  await shot(page, "feature-highway");
  await page.close();
  // Turning / drift
  page = await open({ seed: seeds["night-clear"] });
  await drive(page, 2000);
  await page.keyboard.press("ArrowLeft");
  await page.waitForTimeout(120);
  await shot(page, "feature-turn");
  await page.close();
}

console.log(errors.length ? "SHOT_ERRORS " + JSON.stringify(errors.slice(0, 10)) : "SHOTS_OK");
await browser.close();
