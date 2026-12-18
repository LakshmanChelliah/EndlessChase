/**
 * Frame-time + draw-call benchmark (headless Chrome).
 *   node tests/bench.mjs [baseUrl] [--tier=high] [--seconds=6] [--shot=out.png] [--seed=123]
 * Prints BENCH_JSON {...}. Note: headless uses SwiftShader (CPU), so absolute ms are far
 * slower than a phone GPU — compare runs relative to each other; calls/triangles are exact.
 */
import { chromium } from "playwright";

const args = Object.fromEntries(process.argv.slice(2).filter((a) => a.startsWith("--")).map((a) => {
  const [k, v] = a.slice(2).split("=");
  return [k, v ?? "1"];
}));
const base = process.argv.slice(2).find((a) => !a.startsWith("--")) || "http://localhost:4173";
const seconds = Number(args.seconds || 6);

const browser = await chromium.launch({
  headless: true,
  executablePath: process.env.CHROME_PATH || undefined,
  args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"],
});
const page = await browser.newPage({ viewport: { width: 390, height: 844 }, deviceScaleFactor: Number(args.dpr || 2) });
const errors = [];
page.on("pageerror", (e) => errors.push(String(e)));
page.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });

await page.addInitScript(({ tier, seed }) => {
  localStorage.setItem("EndlessChase.Hints.v1", JSON.stringify({ howto: true, coach: true }));
  if (tier) {
    const s = JSON.parse(localStorage.getItem("EndlessChase.Settings.v1") || "{}");
    s.quality = tier;
    s.autoQuality = false;
    localStorage.setItem("EndlessChase.Settings.v1", JSON.stringify(s));
  }
  if (seed) window.__EC_FORCE_SEED = Number(seed);
}, { tier: args.tier || null, seed: args.seed || null });

await page.goto(base, { waitUntil: "networkidle", timeout: 60000 });
await page.waitForFunction(() => !!window.__endlessChase?.startRun, null, { timeout: 30000 });
await page.evaluate(() => window.__endlessChase.startRun({ instant: true }));
await page.waitForTimeout(1500);
await page.evaluate(() => window.__endlessChase.debugClearHazards?.());

const result = await page.evaluate((secs) => new Promise((resolve) => {
  const times = [];
  let last = performance.now();
  const end = last + secs * 1000;
  function f(now) {
    times.push(now - last);
    last = now;
    try { window.__endlessChase.debugClearHazards?.(); } catch (_) { /* keep sampling */ }
    if (now < end) requestAnimationFrame(f);
    else {
      times.sort((a, b) => a - b);
      const avg = times.reduce((a, b) => a + b, 0) / times.length;
      resolve({
        frames: times.length,
        avgMs: +avg.toFixed(2),
        p50Ms: +times[Math.floor(times.length * 0.5)].toFixed(2),
        p95Ms: +times[Math.floor(times.length * 0.95)].toFixed(2),
        render: window.__endlessChase.getRenderInfo?.() ?? null,
        state: (({ biome, distance, gfx }) => ({ biome, distance: Math.round(distance), gfx }))(window.__endlessChase.getState()),
      });
    }
  }
  requestAnimationFrame(f);
}), seconds);

if (args.shot) await page.screenshot({ path: args.shot });
console.log("BENCH_JSON " + JSON.stringify({ ...result, tier: args.tier || "default", errors: errors.slice(0, 5) }));
await browser.close();
