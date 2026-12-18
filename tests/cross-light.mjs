/**
 * Assert cross-traffic NPCs stop for a red→green flip instead of running the box.
 * Usage: node tests/cross-light.mjs [baseUrl]
 * Expect: `npm run serve` already on :4173
 */
import { chromium } from "playwright";

const base = process.argv[2] || "http://localhost:4173";
const browser = await chromium.launch({ headless: true, executablePath: process.env.CHROME_PATH || undefined, args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] });
const page = await browser.newPage();
// EC_TEST_LOW_QUALITY: SwiftShader renders on the CPU — keep frames fast so input timing stays realistic
await page.addInitScript(() => {
  if (!localStorage.getItem("EndlessChase.Settings.v1")) {
    localStorage.setItem("EndlessChase.Settings.v1", JSON.stringify({ quality: "low", autoQuality: false, resScale: 0.5 }));
  }
});
const errors = [];
/** Start Engine now opens the pre-run loadout; confirm it with START. */
async function clickPlay() {
  await page.click("#btn-play");
  const lo = await page.waitForSelector("#panel-loadout .lo-start", { state: "visible", timeout: 6000 }).catch(() => null);
  if (lo) await lo.click();
}
page.on("pageerror", (e) => errors.push(String(e)));

await page.goto(base, { waitUntil: "networkidle", timeout: 60000 });
await page.waitForSelector("#btn-play", { timeout: 15000 });
await page.waitForFunction(() => !!window.__endlessChase?.startRun, null, { timeout: 30000 });
await page.evaluate(() => localStorage.setItem("EndlessChase.Hints.v1", JSON.stringify({ howto: true, coach: true })));
await clickPlay();
await page.waitForFunction(() => window.__endlessChase?.getState()?.running === true, null, {
  timeout: 20000,
});

// Keep seeking until an intersection exists ahead, then spawn cross traffic on red
let spawned = null;
for (let i = 0; i < 40; i++) {
  spawned = await page.evaluate(() => {
    const g = window.__endlessChase;
    const ix = g.getIntersections?.() || [];
    if (!ix.length) return { ok: false, reason: "waiting" };
    return g.debugSpawnCross(false);
  });
  if (spawned?.ok) break;
  await page.waitForTimeout(250);
}
if (!spawned?.ok) {
  await browser.close();
  throw new Error("failed to spawn cross traffic: " + JSON.stringify(spawned));
}

// Let the car approach the stop line on red
await page.waitForTimeout(900);
const approaching = await page.evaluate(() => window.__endlessChase.getCross());
if (!approaching.length) {
  await browser.close();
  throw new Error("cross car despawned before light flip");
}

// Flip to green — car must stop outside the main-road box (|x| >= ~8 for city)
await page.evaluate(() => window.__endlessChase.debugSetLight("green", 3));
await page.waitForTimeout(1200);

const after = await page.evaluate(() => ({
  cross: window.__endlessChase.getCross(),
  lights: window.__endlessChase.getIntersections(),
}));

const car = after.cross[0];
if (!car) {
  await browser.close();
  throw new Error("cross car missing after green (unexpected despawn)");
}

const absX = Math.abs(car.x);
// City half-width 8 + pad 1.6 → stop ≈ 9.6; allow small tolerance
if (absX < 8.2) {
  await browser.close();
  throw new Error(
    `cross car entered the box on green: x=${car.x} vx=${car.vx} stopped=${car.stopped}`
  );
}
if (Math.abs(car.vx) > 0.5 && absX < 12) {
  await browser.close();
  throw new Error(
    `cross car still rolling into the junction on green: x=${car.x} vx=${car.vx}`
  );
}

if (errors.length) {
  await browser.close();
  throw new Error("page errors: " + errors.join("; "));
}

console.log(
  `CROSS_LIGHT_OK stopped=${!!car.stopped} x=${car.x.toFixed(2)} vx=${(+car.vx).toFixed(2)}`
);
await browser.close();
