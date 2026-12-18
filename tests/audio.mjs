/**
 * Playwright audio test: drives every procedural audio API via docs/sfx-preview.html and asserts
 * no page/console errors, the context runs, settings reach the mixer, and signal reaches master.
 * Usage: CHROME_PATH=/usr/bin/google-chrome node tests/audio.mjs [baseUrl]
 */
import { chromium } from "playwright";

const base = process.argv[2] || "http://localhost:4173";
const browser = await chromium.launch({
  headless: true,
  executablePath: process.env.CHROME_PATH || undefined,
  args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist", "--autoplay-policy=no-user-gesture-required"],
});
const page = await browser.newPage();
const errors = [];
page.on("pageerror", (e) => errors.push("pageerror: " + String(e)));
page.on("console", (msg) => { if (msg.type() === "error") errors.push("console: " + msg.text()); });

const fail = async (msg) => { console.error("AUDIO_FAIL", msg, errors); await browser.close(); process.exit(1); };
const wait = (ms) => page.waitForTimeout(ms);

await page.goto(base + "/sfx-preview.html", { waitUntil: "networkidle", timeout: 60000 });
await page.waitForFunction(() => !!window.__audio, null, { timeout: 10000 });

// Unlock with a real click (user gesture path).
await page.click("#eng-start");
await wait(200);

const ctxState = await page.evaluate(() => window.__audio.getAudioContext()?.state);
if (ctxState !== "running") await fail("AudioContext not running: " + ctxState);

// Signal meter on the pre-master sum bus.
await page.evaluate(() => {
  const A = window.__audio;
  const ctx = A.getAudioContext();
  const an = ctx.createAnalyser();
  an.fftSize = 2048;
  A.getBus("master").connect(an);
  const buf = new Float32Array(an.fftSize);
  window.__peak = 0;
  setInterval(() => {
    an.getFloatTimeDomainData(buf);
    let p = 0;
    for (const v of buf) p = Math.max(p, Math.abs(v));
    window.__peak = Math.max(window.__peak, p);
  }, 20);
});
const peakSince = async (fn, ms) => {
  await page.evaluate(() => { window.__peak = 0; });
  await page.evaluate(fn);
  await wait(ms);
  return page.evaluate(() => window.__peak);
};

// Engine through the gears via UI + API
await page.click("#eng-sweep");
await wait(1200);
const eng = await page.evaluate(() => window.__audio.getEngineDebug());
if (!eng.running || eng.gear < 1) await fail("engine not running: " + JSON.stringify(eng));
await page.evaluate(async () => {
  const A = window.__audio;
  for (let i = 0; i <= 60; i++) {
    A.setEngineState({ speed01: i / 60, throttle01: 1, boost: i > 30 && i < 40, braking: i > 50 });
    A.audioTick(1 / 60);
    await new Promise((r) => setTimeout(r, 16));
  }
  A.engineBoostPop();
});
const engDbg = await page.evaluate(() => window.__audio.getEngineDebug());
if (engDbg.gear < 5) await fail("gearbox did not climb: " + JSON.stringify(engDbg));
await page.click("#eng-sweep");
let pk = await peakSince(() => {}, 300);
if (pk < 0.01) await fail("engine produced no signal, peak=" + pk);
await page.click("#eng-stop");

// Music: start, layers, seed, stingers
await page.click("#mus-start");
await page.evaluate(() => window.__audio.setMusicIntensity(1));
await wait(2500);
let mus = await page.evaluate(() => window.__audio.getMusicDebug());
if (!mus.playing || mus.intensity < 0.6) await fail("music not ramping: " + JSON.stringify(mus));
await page.fill("#mus-seed", "4242");
await page.click("#mus-seed-apply");
for (const k of ["bust", "wreck", "nearMiss", "milestone", "boost"]) {
  await page.click(`[data-stinger="${k}"]`);
  await wait(150);
}
pk = await peakSince(() => {}, 400);
if (pk < 0.01) await fail("music produced no signal, peak=" + pk);
await page.evaluate(() => window.__audio.setMusicIntensity(0));
await page.click("#mus-stop");
await wait(1900);
mus = await page.evaluate(() => window.__audio.getMusicDebug());
if (mus.playing) await fail("music did not stop");

// Ambience: every weather × a time of day, thunder, skid
for (const w of ["clear", "overcast", "rain", "storm", "fog", "snow"]) {
  await page.selectOption("#amb-weather", w);
  await page.click("#amb-start");
  await wait(120);
}
await page.evaluate(() => {
  const A = window.__audio;
  for (const t of ["dawn", "day", "golden", "dusk", "night"]) A.setAmbience({ timeOfDay: t, intensity01: 0.7 });
  A.setAmbience({ weather: "storm", autoThunder: true });
});
await page.click("#amb-thunder-near");
await page.click("#amb-thunder-far");
await page.evaluate(async () => {
  const A = window.__audio;
  for (let i = 0; i <= 20; i++) { A.setSkid(i / 20); await new Promise((r) => setTimeout(r, 16)); }
  A.tireScreech(0.5);
  A.setSkid(0);
});
pk = await peakSince(() => {}, 300);
if (pk < 0.005) await fail("ambience produced no signal, peak=" + pk);
await page.click("#amb-stop");

// Spatial + siren
await page.click("#pb-left");
await page.click("#pb-right");
await page.click("#pb-truck");
await page.evaluate(() => { for (let i = 0; i < 12; i++) window.__audio.playPassBy({ pan: Math.sin(i), relSpeed01: i / 12, big: i % 3 === 0 }); });
await page.click("#sir-start");
await page.evaluate(() => {
  const A = window.__audio;
  A.setSirenSpatial({ pan: -0.8, dist01: 0.7, closingSpeed01: 0.9 });
  A.setSirenVolume(A.sirenLevelFromProximity({ bar: 0.8 }));
  A.setSirenSpatial({ pan: 0.5 });
});
await wait(400);
const sir = await page.evaluate(() => window.__audio.getSirenDebug());
if (!sir.playing || sir.pan !== 0.5 || sir.dist01 !== 0.7) await fail("siren spatial: " + JSON.stringify(sir));
await page.click("#sir-stop");
await page.evaluate(() => { const A = window.__audio; A.startSiren(); A.stopSiren(); A.startSiren(); A.stopSiren(); });

// Every SFX row (legacy one-arg calls via UI, opts calls via API)
const ids = await page.evaluate(() => window.__audio.SFX_CATALOG.map((x) => x.id));
for (const id of ids) {
  await page.click(`[data-sfx="${id}"] >> nth=0`);
  await wait(60);
}
await page.evaluate(() => {
  const A = window.__audio;
  for (let l = 1; l <= 15; l++) A.playSfx("combo", { level: l });
  A.playSfx("countdown", { final: true });
  A.playSfx("whoosh", { pan: -0.6 });
  A.playSfx("crash");
  A.playSfx("arrested");
  A.playSfx("unknownId");
  A.playSfx("coin", null);
  A.stopSfx("helicopter");
  A.stopSfx("gasFill");
  A.playSfx("helicopter");
  A.playSfx("gasFill");
  A.stopAllSfx();
  A.stopSfx();
});
await wait(300);

// Settings → mixer (live)
await page.evaluate(() => {
  document.getElementById("vol-music").value = "0";
  document.getElementById("vol-music").dispatchEvent(new Event("input"));
});
await page.click("#vol-muted");
await wait(400);
const mixMuted = await page.evaluate(() => window.__audio.getMixerDebug());
if (mixMuted.master > 0.01 || mixMuted.music > 0.01) await fail("settings not applied: " + JSON.stringify(mixMuted));
await page.click("#vol-muted");
await page.evaluate(() => {
  document.getElementById("vol-music").value = "0.6";
  document.getElementById("vol-music").dispatchEvent(new Event("input"));
});
await page.click("#btn-duck");
await wait(200);
const mixDuck = await page.evaluate(() => window.__audio.getMixerDebug());
if (mixDuck.master < 0.1 || mixDuck.duck > 0.6) await fail("unmute/duck failed: " + JSON.stringify(mixDuck));

// The UI panel imports settings.js without ?v= — that instance must drive the mixer too.
await page.evaluate(async () => { const m = await import("/js/settings.js"); m.updateSettings({ muted: true }); });
await wait(300);
const mixUi = await page.evaluate(() => window.__audio.getMixerDebug());
if (mixUi.master > 0.01) await fail("unversioned settings instance not applied: " + JSON.stringify(mixUi));
await page.evaluate(async () => { const m = await import("/js/settings.js"); m.updateSettings({ muted: false }); });

// Restore persisted settings so other tests start clean
await page.evaluate(() => localStorage.removeItem("EndlessChase.Settings.v1"));

await wait(500);
if (errors.length) await fail("errors");
console.log("AUDIO_OK", JSON.stringify({ sfx: ids.length, engine: engDbg, mixer: mixDuck }));
await browser.close();
