#!/usr/bin/env node
/**
 * Copy the runtime dependencies the static client needs into docs/vendor/
 * so GitHub Pages serves everything first-party (no CDN at runtime).
 *
 *   node scripts/vendor.mjs
 *
 * - three core (minified module build)
 * - only the three/addons files we import, plus their relative imports (resolved recursively)
 * - self-hosted latin woff2 fonts (Rajdhani, Orbitron, Press Start 2P) — all SIL OFL 1.1
 */
import fs from "node:fs";
import path from "node:path";

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
const nm = path.join(root, "node_modules");
const out = path.join(root, "docs", "vendor");

const ADDONS = [
  "loaders/GLTFLoader.js",
  "postprocessing/EffectComposer.js",
  "postprocessing/RenderPass.js",
  "postprocessing/ShaderPass.js",
  "postprocessing/UnrealBloomPass.js",
  "postprocessing/OutputPass.js",
  "shaders/FXAAShader.js",
  "utils/BufferGeometryUtils.js",
];

function copy(src, dst) {
  fs.mkdirSync(path.dirname(dst), { recursive: true });
  fs.copyFileSync(src, dst);
}

fs.rmSync(path.join(out, "three"), { recursive: true, force: true });
copy(path.join(nm, "three/build/three.module.min.js"), path.join(out, "three/three.module.js"));
copy(path.join(nm, "three/LICENSE"), path.join(out, "three/LICENSE"));

const jsmRoot = path.join(nm, "three/examples/jsm");
const seen = new Set();
function vendorAddon(rel) {
  if (seen.has(rel)) return;
  seen.add(rel);
  const src = path.join(jsmRoot, rel);
  copy(src, path.join(out, "three/addons", rel));
  const code = fs.readFileSync(src, "utf8");
  for (const m of code.matchAll(/from\s+['"](\.{1,2}\/[^'"]+)['"]/g)) {
    vendorAddon(path.posix.normalize(path.posix.join(path.posix.dirname(rel), m[1])));
  }
}
ADDONS.forEach(vendorAddon);

const FONTS = [
  ["@fontsource/rajdhani", ["500", "600", "700"]],
  ["@fontsource/orbitron", ["600", "800", "900"]],
  ["@fontsource/press-start-2p", ["400"]],
];
fs.rmSync(path.join(out, "fonts"), { recursive: true, force: true });
for (const [pkg, weights] of FONTS) {
  const name = pkg.split("/")[1];
  for (const w of weights) {
    const f = `${name}-latin-${w}-normal.woff2`;
    copy(path.join(nm, pkg, "files", f), path.join(out, "fonts", f));
  }
}
console.log(`vendored three + ${seen.size} addon files + fonts → ${path.relative(root, out)}`);
