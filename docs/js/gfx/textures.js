/**
 * Procedural HD texture set — generated once at boot on 2D canvases (CC0 by construction,
 * no downloads). Every surface gets albedo + (where it matters) a packed "ORM-ish" map and
 * a tangent-space normal map derived from a height field.
 *
 * Packed map convention (used by materials.js shader patches):
 *   roughnessMap: R = puddle mask (0..1), G = roughness, B = unused
 * Facades also get an emissiveMap of lit windows; materials scale it by "lights on".
 */
import * as THREE from "three";

const cache = new Map();

/** Deterministic PRNG so textures are identical every boot (and between players). */
function rng(seed) {
  let t = seed >>> 0;
  return () => {
    t = (t + 0x6d2b79f5) | 0;
    let r = Math.imul(t ^ (t >>> 15), 1 | t);
    r = (r + Math.imul(r ^ (r >>> 7), 61 | r)) ^ r;
    return ((r ^ (r >>> 14)) >>> 0) / 4294967296;
  };
}

function canvas(w, h) {
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  return [c, c.getContext("2d", { willReadFrequently: true })];
}

/** Value-noise field (tileable) for organic variation. */
function noiseField(size, cells, seed) {
  const r = rng(seed);
  const grid = new Float32Array(cells * cells);
  for (let i = 0; i < grid.length; i++) grid[i] = r();
  const out = new Float32Array(size * size);
  for (let y = 0; y < size; y++) {
    const gy = (y / size) * cells;
    const y0 = Math.floor(gy) % cells;
    const y1 = (y0 + 1) % cells;
    const fy = gy - Math.floor(gy);
    const sy = fy * fy * (3 - 2 * fy);
    for (let x = 0; x < size; x++) {
      const gx = (x / size) * cells;
      const x0 = Math.floor(gx) % cells;
      const x1 = (x0 + 1) % cells;
      const fx = gx - Math.floor(gx);
      const sx = fx * fx * (3 - 2 * fx);
      const a = grid[y0 * cells + x0];
      const b = grid[y0 * cells + x1];
      const c = grid[y1 * cells + x0];
      const d = grid[y1 * cells + x1];
      out[y * size + x] = (a + (b - a) * sx) * (1 - sy) + (c + (d - c) * sx) * sy;
    }
  }
  return out;
}

function fbm(size, seed, octaves = 4, base = 4) {
  const out = new Float32Array(size * size);
  let amp = 0.5;
  let norm = 0;
  for (let o = 0; o < octaves; o++) {
    const f = noiseField(size, base << o, seed + o * 101);
    for (let i = 0; i < out.length; i++) out[i] += f[i] * amp;
    norm += amp;
    amp *= 0.5;
  }
  for (let i = 0; i < out.length; i++) out[i] /= norm;
  return out;
}

/** Height field (0..1, size×size) → tangent-space normal map canvas. */
function normalFromHeight(height, size, strength = 2.0) {
  const [c, ctx] = canvas(size, size);
  const img = ctx.createImageData(size, size);
  const at = (x, y) => height[((y + size) % size) * size + ((x + size) % size)];
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const dx = (at(x + 1, y) - at(x - 1, y)) * strength;
      const dy = (at(x, y + 1) - at(x, y - 1)) * strength;
      const nx = -dx;
      const ny = dy;
      const nz = 1;
      const len = Math.hypot(nx, ny, nz);
      const i = (y * size + x) * 4;
      img.data[i] = ((nx / len) * 0.5 + 0.5) * 255;
      img.data[i + 1] = ((ny / len) * 0.5 + 0.5) * 255;
      img.data[i + 2] = ((nz / len) * 0.5 + 0.5) * 255;
      img.data[i + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  return c;
}

function toTex(c, { srgb = true, repeat = true, anisotropy = 8 } = {}) {
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  if (repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = anisotropy;
  t.generateMipmaps = true;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.magFilter = THREE.LinearFilter;
  t.needsUpdate = true;
  return t;
}

// ---------------------------------------------------------------- asphalt
function makeAsphalt() {
  const S = 512;
  const r = rng(11);
  const n = fbm(S, 7, 5, 4);
  const fine = fbm(S, 19, 2, 64);
  const puddle = fbm(S, 31, 4, 3);
  const [c, ctx] = canvas(S, S);
  const img = ctx.createImageData(S, S);
  const height = new Float32Array(S * S);
  const [rc, rctx] = canvas(S, S);
  const rimg = rctx.createImageData(S, S);
  for (let i = 0; i < S * S; i++) {
    const v = n[i];
    const f = fine[i];
    const speck = r() < 0.03 ? (r() - 0.3) * 60 : 0;
    const base = 38 + v * 22 + (f - 0.5) * 28 + speck;
    img.data[i * 4] = base;
    img.data[i * 4 + 1] = base + 1;
    img.data[i * 4 + 2] = base + 4;
    img.data[i * 4 + 3] = 255;
    height[i] = f * 0.6 + v * 0.4;
    // puddles collect in low spots of the macro noise
    const p = Math.max(0, Math.min(1, (0.42 - puddle[i]) * 7));
    rimg.data[i * 4] = p * 255;
    rimg.data[i * 4 + 1] = (0.78 + (f - 0.5) * 0.25 - p * 0.1) * 255;
    rimg.data[i * 4 + 2] = 0;
    rimg.data[i * 4 + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  rctx.putImageData(rimg, 0, 0);
  // Cracks + tar seal lines
  ctx.lineCap = "round";
  for (let k = 0; k < 14; k++) {
    ctx.strokeStyle = `rgba(12,12,14,${0.35 + r() * 0.35})`;
    ctx.lineWidth = 0.8 + r() * 1.6;
    ctx.beginPath();
    let x = r() * S;
    let y = r() * S;
    ctx.moveTo(x, y);
    for (let s = 0; s < 8; s++) {
      x += (r() - 0.5) * 60;
      y += (r() - 0.5) * 60;
      ctx.lineTo(x, y);
    }
    ctx.stroke();
  }
  // Oil stains / patch repairs
  for (let k = 0; k < 6; k++) {
    const x = r() * S;
    const y = r() * S;
    const g = ctx.createRadialGradient(x, y, 2, x, y, 20 + r() * 40);
    g.addColorStop(0, "rgba(10,10,12,0.45)");
    g.addColorStop(1, "rgba(10,10,12,0)");
    ctx.fillStyle = g;
    ctx.fillRect(x - 70, y - 70, 140, 140);
  }
  for (let k = 0; k < 3; k++) {
    ctx.fillStyle = `rgba(${22 + r() * 10},${22 + r() * 10},${26 + r() * 10},0.55)`;
    ctx.fillRect(r() * S, r() * S, 40 + r() * 90, 30 + r() * 60);
  }
  return {
    map: toTex(c),
    roughnessMap: toTex(rc, { srgb: false }),
    normalMap: toTex(normalFromHeight(height, S, 3.5), { srgb: false }),
  };
}

// ---------------------------------------------------------------- concrete sidewalk
function makeConcrete({ seed = 3, tile = 128, tone = 118, gap = true } = {}) {
  const S = 512;
  const r = rng(seed);
  const n = fbm(S, seed, 4, 4);
  const fine = fbm(S, seed + 9, 2, 96);
  const [c, ctx] = canvas(S, S);
  const img = ctx.createImageData(S, S);
  const height = new Float32Array(S * S);
  const [rc, rctx] = canvas(S, S);
  const rimg = rctx.createImageData(S, S);
  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const i = y * S + x;
      const seam = gap && (x % tile < 2 || y % tile < 2);
      const v = tone + (n[i] - 0.5) * 30 + (fine[i] - 0.5) * 22 - (seam ? 45 : 0);
      img.data[i * 4] = v;
      img.data[i * 4 + 1] = v;
      img.data[i * 4 + 2] = v + 3;
      img.data[i * 4 + 3] = 255;
      height[i] = seam ? 0 : 0.5 + fine[i] * 0.3;
      rimg.data[i * 4] = 0;
      rimg.data[i * 4 + 1] = (0.82 + (fine[i] - 0.5) * 0.2) * 255;
      rimg.data[i * 4 + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  rctx.putImageData(rimg, 0, 0);
  for (let k = 0; k < 20; k++) {
    ctx.fillStyle = `rgba(30,30,32,${0.05 + r() * 0.12})`;
    ctx.beginPath();
    ctx.arc(r() * S, r() * S, 2 + r() * 10, 0, Math.PI * 2);
    ctx.fill();
  }
  return {
    map: toTex(c),
    roughnessMap: toTex(rc, { srgb: false }),
    normalMap: toTex(normalFromHeight(height, S, 2.0), { srgb: false }),
  };
}

// ---------------------------------------------------------------- grass / dirt
function makeGrass() {
  const S = 512;
  const n = fbm(S, 41, 5, 4);
  const fine = fbm(S, 43, 2, 128);
  const [c, ctx] = canvas(S, S);
  const img = ctx.createImageData(S, S);
  const height = new Float32Array(S * S);
  for (let i = 0; i < S * S; i++) {
    const v = n[i];
    const f = fine[i];
    img.data[i * 4] = 40 + v * 40 + f * 18;
    img.data[i * 4 + 1] = 62 + v * 50 + f * 30;
    img.data[i * 4 + 2] = 28 + v * 18;
    img.data[i * 4 + 3] = 255;
    height[i] = f;
  }
  ctx.putImageData(img, 0, 0);
  return { map: toTex(c), normalMap: toTex(normalFromHeight(height, S, 2.5), { srgb: false }) };
}

// ---------------------------------------------------------------- facades
/**
 * Facade atlas tile: `cols` windows × `rows` floors. World size (m) = cols*colW × rows*floorH.
 * Returns albedo, emissive (lit windows), roughness (windows glossy), normal.
 */
function makeFacade(kind, seed) {
  const W = 512;
  const H = 512;
  const r = rng(seed);
  const cols = kind === "glass" ? 8 : kind === "brick" ? 6 : kind === "residential" ? 4 : 7;
  const rows = 8;
  const cw = W / cols;
  const rh = H / rows;
  const [c, ctx] = canvas(W, H);
  const [ec, ectx] = canvas(W, H);
  const [rc, rctx] = canvas(W, H);
  const [hc, hctx] = canvas(W, H);
  ectx.fillStyle = "#000";
  ectx.fillRect(0, 0, W, H);
  // Base wall
  const wallColors = {
    glass: ["#1b2a36", "#203241"],
    brick: ["#6e3428", "#7a3b2c"],
    concrete: ["#8a8780", "#7d7a74"],
    dark: ["#22242a", "#1c1e24"],
    residential: ["#b8a58c", "#9fb0b8"],
  }[kind];
  ctx.fillStyle = wallColors[0];
  ctx.fillRect(0, 0, W, H);
  rctx.fillStyle = "rgb(0,210,0)"; // rough walls
  rctx.fillRect(0, 0, W, H);
  hctx.fillStyle = "#808080";
  hctx.fillRect(0, 0, W, H);
  // Wall texture detail
  if (kind === "brick") {
    for (let y = 0; y < H; y += 8) {
      const off = (y / 8) % 2 ? 9 : 0;
      for (let x = -off; x < W; x += 18) {
        const t = r();
        ctx.fillStyle = `rgb(${100 + t * 40},${44 + t * 18},${34 + t * 12})`;
        ctx.fillRect(x + 1, y + 1, 16, 6);
        hctx.fillStyle = "#9a9a9a";
        hctx.fillRect(x + 1, y + 1, 16, 6);
      }
    }
  } else if (kind === "concrete" || kind === "dark") {
    for (let y = 0; y < H; y += rh) {
      for (let x = 0; x < W; x += cw * 2) {
        const t = r();
        ctx.fillStyle = kind === "dark" ? `rgba(255,255,255,${0.02 + t * 0.03})` : `rgba(0,0,0,${0.03 + t * 0.06})`;
        ctx.fillRect(x + 1, y + 1, cw * 2 - 2, rh - 2);
      }
    }
  } else if (kind === "residential") {
    for (let y = 0; y < H; y += 6) {
      ctx.fillStyle = `rgba(0,0,0,${0.08 + r() * 0.04})`;
      ctx.fillRect(0, y, W, 1);
      hctx.fillStyle = "#606060";
      hctx.fillRect(0, y, W, 1);
    }
  } else if (kind === "glass") {
    // Spandrel bands between floors
    for (let y = 0; y < H; y += rh) {
      ctx.fillStyle = "#0f171e";
      ctx.fillRect(0, y + rh * 0.78, W, rh * 0.22);
    }
  }
  // Windows
  const litPalette = ["#ffd9a0", "#ffe7c0", "#fff3dc", "#cfe6ff", "#a9d2ff", "#ffcf8a", "#b8fff0"];
  for (let row = 0; row < rows; row++) {
    const floorLit = r() < 0.75; // whole dark floors read as real offices/apartments
    for (let col = 0; col < cols; col++) {
      let x;
      let y;
      let w;
      let h;
      if (kind === "glass") {
        x = col * cw + 2; y = row * rh + 2; w = cw - 4; h = rh * 0.74;
      } else if (kind === "residential") {
        x = col * cw + cw * 0.28; y = row * rh + rh * 0.25; w = cw * 0.44; h = rh * 0.5;
      } else {
        x = col * cw + cw * 0.18; y = row * rh + rh * 0.2; w = cw * 0.64; h = rh * 0.56;
      }
      // glass base (reflective dark)
      const g = ctx.createLinearGradient(x, y, x + w, y + h);
      g.addColorStop(0, kind === "glass" ? "#2b4a60" : "#1d2a35");
      g.addColorStop(1, kind === "glass" ? "#12212c" : "#0d1319");
      ctx.fillStyle = g;
      ctx.fillRect(x, y, w, h);
      rctx.fillStyle = "rgb(0,26,0)"; // glossy glass
      rctx.fillRect(x, y, w, h);
      hctx.fillStyle = "#404040";
      hctx.fillRect(x, y, w, h);
      if (kind !== "glass") {
        // frame + sill
        ctx.strokeStyle = kind === "dark" ? "#3a3d46" : "#d8d2c4";
        ctx.lineWidth = 2;
        ctx.strokeRect(x, y, w, h);
        ctx.fillStyle = "rgba(0,0,0,0.35)";
        ctx.fillRect(x - 2, y + h, w + 4, 3);
        hctx.fillStyle = "#c0c0c0";
        hctx.fillRect(x - 2, y + h, w + 4, 3);
      } else {
        ctx.fillStyle = "#0b1218";
        ctx.fillRect(x + w / 2 - 1, y, 2, h);
      }
      // Emissive: lit interior
      if (floorLit && r() < (kind === "glass" ? 0.55 : 0.45)) {
        const col0 = litPalette[(r() * litPalette.length) | 0];
        const ig = ectx.createLinearGradient(x, y, x, y + h);
        ig.addColorStop(0, col0);
        ig.addColorStop(1, shade(col0, 0.55));
        ectx.fillStyle = ig;
        ectx.fillRect(x + 1, y + 1, w - 2, h - 2);
        // blinds / silhouettes
        if (r() < 0.35) {
          ectx.fillStyle = "rgba(0,0,0,0.45)";
          for (let b = y + 3; b < y + h; b += 4) ectx.fillRect(x + 1, b, w - 2, 1);
        }
        if (r() < 0.15) {
          ectx.fillStyle = "rgba(0,0,0,0.6)";
          ectx.fillRect(x + w * (0.2 + r() * 0.5), y + h * 0.35, w * 0.12, h * 0.65);
        }
        // faint daytime hint in albedo
        ctx.fillStyle = "rgba(255,230,190,0.06)";
        ctx.fillRect(x, y, w, h);
      } else if (r() < 0.1) {
        // TV flicker blue
        ectx.fillStyle = "rgba(80,120,255,0.55)";
        ectx.fillRect(x + w * 0.2, y + h * 0.3, w * 0.6, h * 0.5);
      }
    }
  }
  // Dark-tower neon accent lines (emissive)
  if (kind === "dark") {
    const neon = r() < 0.5 ? "#ff2a6d" : "#05d9e8";
    ectx.fillStyle = neon;
    ctx.fillStyle = shade(neon, 0.6);
    for (let y = rh - 3; y < H; y += rh * 2) {
      ectx.fillRect(0, y, W, 2);
      ctx.fillRect(0, y, W, 2);
    }
  }
  // Grime streaks
  for (let k = 0; k < 18; k++) {
    const x = r() * W;
    const g = ctx.createLinearGradient(x, 0, x, H);
    g.addColorStop(0, "rgba(0,0,0,0)");
    g.addColorStop(1, `rgba(0,0,0,${0.05 + r() * 0.08})`);
    ctx.fillStyle = g;
    ctx.fillRect(x, r() * H * 0.5, 3 + r() * 8, H);
  }
  const height = new Float32Array(W * H);
  const hd = hctx.getImageData(0, 0, W, H).data;
  for (let i = 0; i < W * H; i++) height[i] = hd[i * 4] / 255;
  const colW = kind === "glass" ? 2.4 : kind === "residential" ? 2.6 : 2.5;
  return {
    map: toTex(c),
    emissiveMap: toTex(ec),
    roughnessMap: toTex(rc, { srgb: false }),
    normalMap: toTex(normalFromHeight(height, W, 1.6), { srgb: false }),
    /** World meters covered by one texture tile (u, v). */
    tileW: cols * colW,
    tileH: rows * 3.2,
    cols,
    rows,
  };
}

function shade(hex, k) {
  const n = parseInt(hex.slice(1), 16);
  const r = Math.round(((n >> 16) & 255) * k);
  const g = Math.round(((n >> 8) & 255) * k);
  const b = Math.round((n & 255) * k);
  return `rgb(${r},${g},${b})`;
}

// ---------------------------------------------------------------- storefront podium
function makeStorefront(seed) {
  const W = 1024;
  const H = 128; // one 4 m storey, 8 shops × 4 m
  const r = rng(seed);
  const [c, ctx] = canvas(W, H);
  const [ec, ectx] = canvas(W, H);
  const [rc, rctx] = canvas(W, H);
  ectx.fillStyle = "#000";
  ectx.fillRect(0, 0, W, H);
  rctx.fillStyle = "rgb(0,200,0)";
  rctx.fillRect(0, 0, W, H);
  const signs = ["NOODLES", "24H", "PAWN", "BAR", "PHARMACY", "LIQUOR", "DINER", "ARCADE", "TATTOO", "CAFE", "LAUNDRY", "PIZZA", "HOTEL", "RAMEN", "DELI", "GYM"];
  const neon = ["#ff2a6d", "#05d9e8", "#f9c80e", "#7cff6b", "#ff8c42", "#c77dff", "#ffffff"];
  const shopW = W / 8;
  for (let i = 0; i < 8; i++) {
    const x = i * shopW;
    // pilaster
    ctx.fillStyle = r() < 0.5 ? "#2a2a30" : "#3b3530";
    ctx.fillRect(x, 0, shopW, H);
    // sign band
    ctx.fillStyle = "#111";
    ctx.fillRect(x + 4, 6, shopW - 8, 26);
    const col = neon[(r() * neon.length) | 0];
    const word = signs[(r() * signs.length) | 0];
    ectx.font = "bold 20px Orbitron, Rajdhani, Arial, sans-serif";
    ectx.textAlign = "center";
    ectx.textBaseline = "middle";
    ectx.fillStyle = col;
    ectx.shadowColor = col;
    ectx.shadowBlur = 8;
    ectx.fillText(word, x + shopW / 2, 19);
    ectx.shadowBlur = 0;
    ctx.fillStyle = shade(col, 0.45);
    ctx.font = "bold 20px Orbitron, Rajdhani, Arial, sans-serif";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(word, x + shopW / 2, 19);
    // shop glass
    const gx = x + 8;
    const gy = 40;
    const gw = shopW - 16;
    const gh = H - 46;
    ctx.fillStyle = "#16222c";
    ctx.fillRect(gx, gy, gw, gh);
    rctx.fillStyle = "rgb(0,20,0)";
    rctx.fillRect(gx, gy, gw, gh);
    const open = r() < 0.7;
    if (open) {
      const warm = r() < 0.6;
      const g = ectx.createLinearGradient(0, gy, 0, gy + gh);
      g.addColorStop(0, warm ? "#ffd8a8" : "#d8ecff");
      g.addColorStop(1, warm ? "#8a5a30" : "#4a6a8a");
      ectx.fillStyle = g;
      ectx.fillRect(gx + 2, gy + 2, gw - 4, gh - 4);
      // shelves / silhouettes
      ectx.fillStyle = "rgba(0,0,0,0.35)";
      for (let s = gy + 18; s < gy + gh; s += 16) ectx.fillRect(gx + 4, s, gw - 8, 3);
    } else {
      // roller shutter
      ctx.fillStyle = "#5a5c62";
      ctx.fillRect(gx, gy, gw, gh);
      ctx.fillStyle = "rgba(0,0,0,0.25)";
      for (let s = gy; s < gy + gh; s += 4) ctx.fillRect(gx, s, gw, 1);
      rctx.fillStyle = "rgb(0,120,0)";
      rctx.fillRect(gx, gy, gw, gh);
    }
    // door mullion
    ctx.fillStyle = "#0a0a0c";
    ctx.fillRect(gx + gw * 0.62, gy, 3, gh);
  }
  return { map: toTex(c), emissiveMap: toTex(ec), roughnessMap: toTex(rc, { srgb: false }), tileW: 32, tileH: 4 };
}

// ---------------------------------------------------------------- roofs
function makeRoof() {
  const S = 256;
  const n = fbm(S, 77, 4, 8);
  const [c, ctx] = canvas(S, S);
  const img = ctx.createImageData(S, S);
  for (let i = 0; i < S * S; i++) {
    const v = 46 + n[i] * 30;
    img.data[i * 4] = v;
    img.data[i * 4 + 1] = v;
    img.data[i * 4 + 2] = v + 4;
    img.data[i * 4 + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  return { map: toTex(c) };
}

// ---------------------------------------------------------------- neon blade signs
const SIGN_WORDS = ["HOTEL", "BAR", "OPEN", "CLUB", "MOTEL", "KARAOKE", "SUSHI", "JAZZ", "CASINO", "NOODLE", "TAXI", "24/7", "ROOMS", "LIVE"];
const SIGN_COLORS = ["#ff2a6d", "#05d9e8", "#f9c80e", "#7cff6b", "#ff8c42", "#c77dff", "#ff4f4f"];

/** Vertical blade-sign atlas: N signs side by side; returns texture + per-sign uv rects. */
function makeSignAtlas() {
  const N = 8;
  const cellW = 64;
  const H = 256;
  const [c, ctx] = canvas(N * cellW, H);
  const r = rng(5);
  ctx.fillStyle = "#000";
  ctx.fillRect(0, 0, N * cellW, H);
  for (let i = 0; i < N; i++) {
    const word = SIGN_WORDS[(r() * SIGN_WORDS.length) | 0];
    const col = SIGN_COLORS[i % SIGN_COLORS.length];
    const x = i * cellW;
    ctx.strokeStyle = col;
    ctx.lineWidth = 3;
    ctx.shadowColor = col;
    ctx.shadowBlur = 6;
    ctx.strokeRect(x + 5, 5, cellW - 10, H - 10);
    ctx.fillStyle = col;
    ctx.font = "bold 30px Orbitron, Rajdhani, Arial, sans-serif";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    const letters = word.split("");
    const step = Math.min(34, (H - 30) / letters.length);
    letters.forEach((ch, k) => {
      ctx.fillText(ch, x + cellW / 2, 20 + step * (k + 0.5));
    });
    ctx.shadowBlur = 0;
  }
  return { map: toTex(c, { repeat: false }), count: N };
}

// ---------------------------------------------------------------- soft sprites
function radial(stops, size = 128) {
  const [c, ctx] = canvas(size, size);
  const g = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  for (const [o, col] of stops) g.addColorStop(o, col);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  return toTex(c, { repeat: false });
}

/** Elongated vertical streak (wet-road light reflection). */
function streak() {
  const W = 64;
  const H = 256;
  const [c, ctx] = canvas(W, H);
  const g = ctx.createLinearGradient(0, 0, 0, H);
  g.addColorStop(0, "rgba(255,255,255,0)");
  g.addColorStop(0.15, "rgba(255,255,255,0.9)");
  g.addColorStop(0.5, "rgba(255,255,255,0.45)");
  g.addColorStop(1, "rgba(255,255,255,0)");
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, W, H);
  // soften the sides
  ctx.globalCompositeOperation = "destination-in";
  const h = ctx.createLinearGradient(0, 0, W, 0);
  h.addColorStop(0, "rgba(0,0,0,0)");
  h.addColorStop(0.5, "rgba(0,0,0,1)");
  h.addColorStop(1, "rgba(0,0,0,0)");
  ctx.fillStyle = h;
  ctx.fillRect(0, 0, W, H);
  return toTex(c, { repeat: false });
}

/** Headlight beam cone texture (soft, fades with distance). */
function beam() {
  const W = 128;
  const H = 256;
  const [c, ctx] = canvas(W, H);
  const g = ctx.createLinearGradient(0, H, 0, 0);
  g.addColorStop(0, "rgba(255,255,255,0.85)");
  g.addColorStop(1, "rgba(255,255,255,0)");
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, W, H);
  ctx.globalCompositeOperation = "destination-in";
  const h = ctx.createLinearGradient(0, 0, W, 0);
  h.addColorStop(0, "rgba(0,0,0,0)");
  h.addColorStop(0.5, "rgba(0,0,0,1)");
  h.addColorStop(1, "rgba(0,0,0,0)");
  ctx.fillStyle = h;
  ctx.fillRect(0, 0, W, H);
  return toTex(c, { repeat: false });
}

/** Tire skid mark strip (dark, rubbery, alpha). */
function skid() {
  const W = 32;
  const H = 128;
  const [c, ctx] = canvas(W, H);
  const r = rng(91);
  for (let y = 0; y < H; y++) {
    const a = 0.5 + r() * 0.35;
    ctx.fillStyle = `rgba(8,8,8,${a})`;
    ctx.fillRect(4 + r() * 2, y, W - 8 - r() * 2, 1);
  }
  return toTex(c);
}

/**
 * Build (or return cached) texture set. Call once after renderer exists so anisotropy is valid.
 * @param {{anisotropy?:number}} [opts]
 */
export function getTextures(opts = {}) {
  if (cache.has("all")) return cache.get("all");
  const t0 = performance.now();
  const set = {
    asphalt: makeAsphalt(),
    concrete: makeConcrete({ seed: 3, tile: 128, tone: 112 }),
    plaza: makeConcrete({ seed: 8, tile: 64, tone: 96 }),
    curb: makeConcrete({ seed: 13, tile: 512, tone: 150, gap: false }),
    grass: makeGrass(),
    roof: makeRoof(),
    facades: {
      glass: makeFacade("glass", 101),
      brick: makeFacade("brick", 202),
      concrete: makeFacade("concrete", 303),
      dark: makeFacade("dark", 404),
      residential: makeFacade("residential", 505),
    },
    storefront: makeStorefront(606),
    signs: makeSignAtlas(),
    glow: radial([[0, "rgba(255,255,255,1)"], [0.25, "rgba(255,255,255,0.55)"], [1, "rgba(255,255,255,0)"]]),
    pool: radial([[0, "rgba(255,255,255,1)"], [0.22, "rgba(255,255,255,0.55)"], [0.6, "rgba(255,255,255,0.12)"], [1, "rgba(255,255,255,0)"]], 256),
    smoke: radial([[0, "rgba(255,255,255,0.8)"], [0.6, "rgba(255,255,255,0.25)"], [1, "rgba(255,255,255,0)"]], 64),
    streak: streak(),
    beam: beam(),
    skid: skid(),
  };
  const aniso = opts.anisotropy ?? 8;
  const all = [];
  const walk = (o) => {
    for (const v of Object.values(o)) {
      if (v && v.isTexture) all.push(v);
      else if (v && typeof v === "object") walk(v);
    }
  };
  walk(set);
  for (const t of all) t.anisotropy = aniso;
  set.buildMs = Math.round(performance.now() - t0);
  cache.set("all", set);
  return set;
}

export function setTextureAnisotropy(n) {
  const set = cache.get("all");
  if (!set) return;
  const walk = (o) => {
    for (const v of Object.values(o)) {
      if (v && v.isTexture) { v.anisotropy = n; v.needsUpdate = true; } else if (v && typeof v === "object") walk(v);
    }
  };
  walk(set);
}
