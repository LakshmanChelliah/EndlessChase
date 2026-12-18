import { chromium } from "playwright";
const [,, url="http://localhost:4173", out="/tmp/s.png", mode="run", seed=""] = process.argv;
const b = await chromium.launch({ headless: true, executablePath: "/usr/bin/google-chrome", args: ["--use-angle=swiftshader","--enable-unsafe-swiftshader","--ignore-gpu-blocklist"] });
const p = await b.newPage({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 1 });
const errs=[]; p.on("pageerror", e=>errs.push(String(e))); p.on("console", m=>{ if(m.type()==="error"||m.type()==="warning") errs.push(m.type()+": "+m.text()); });
await p.addInitScript((seed)=>{ localStorage.setItem("EndlessChase.Hints.v1", JSON.stringify({howto:true,coach:true})); if(seed) window.__EC_FORCE_SEED=+seed; localStorage.setItem("EndlessChase.Settings.v1", JSON.stringify({quality:"high", autoQuality:false})); }, seed);
await p.goto(url, { waitUntil: "load", timeout: 90000 });
try { await p.waitForFunction(() => !!window.__endlessChase?.startRun, null, { timeout: 90000 }); } catch(e) { console.log("BOOT FAIL", errs.join("\n")); await p.screenshot({path: out}); await b.close(); process.exit(1); }
if (mode === "run") { await p.evaluate(() => window.__endlessChase.startRun({ instant: true })); await p.waitForTimeout(4000); }
else await p.waitForTimeout(2500);
await p.screenshot({ path: out });
console.log(JSON.stringify(await p.evaluate(()=>({r:window.__endlessChase.getRenderInfo(), s:(({biome,distance,alive})=>({biome,distance,alive}))(window.__endlessChase.getState())}))));
console.log(errs.slice(0,15).join("\n"));
await b.close();
