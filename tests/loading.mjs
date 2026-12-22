/** Loading screen: normal boot, flaky asset, dead asset + Retry, dead script + Reload. */
import { chromium } from "playwright";
const base = process.argv[2] || "http://localhost:4173";
const browser = await chromium.launch({ headless: true, executablePath: process.env.CHROME_PATH || undefined, args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] });
let failed = 0;
async function check(name, fn) {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  try { await fn(page); console.log("ok  ", name); }
  catch (e) { failed++; console.log("FAIL", name, "-", String(e).split("\n")[0]); }
  await page.close();
}
const booted = (p) => p.waitForFunction(() => !!window.__endlessChase && document.getElementById("boot")?.hidden === true, null, { timeout: 40000 });

await check("normal boot hides the loading screen", async (p) => {
  await p.goto(base);
  await booted(p);
});
await check("a model that fails once is retried automatically", async (p) => {
  let n = 0;
  await p.route("**/police.glb*", (r) => (n++ === 0 ? r.abort() : r.continue()));
  await p.goto(base);
  await booted(p);
});
await check("a model that keeps failing shows Retry, which recovers", async (p) => {
  let down = true;
  await p.route("**/police.glb*", (r) => (down ? r.abort() : r.continue()));
  await p.goto(base);
  await p.waitForSelector("#boot-retry", { state: "visible", timeout: 30000 });
  await p.screenshot({ path: ".scratch/boot-retry.png" });
  down = false;
  await p.click("#boot-retry");
  await booted(p);
});
await check("a script that fails to load offers a reload", async (p) => {
  let down = true;
  await p.route("**/carPool.js*", (r) => (down ? r.abort() : r.continue()));
  await p.goto(base);
  await p.waitForSelector("#boot-retry", { state: "visible", timeout: 15000 });
  down = false;
  await p.click("#boot-retry");
  await booted(p);
});
await browser.close();
if (failed) process.exit(1);
console.log("LOADING_OK");
