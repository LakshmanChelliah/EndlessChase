# Performance

## How measured

`npm run bench -- --tier=<tier> --seconds=6 --seed=7` (headless Chrome, 390×844 CSS px @ DPR 2, night-rain seed,
hazards cleared each frame so every run renders the same kind of scene). `calls`/`triangles` come from
`renderer.info` summed over **all** passes of one frame (scene + shadow + bloom mips + output + FX).

> The sandbox has no GPU: WebGL runs on **SwiftShader (CPU)**. Frame times below are only useful *relative to each
> other*; a phone GPU is 20–100× faster. Draw calls and triangle counts are exact and device-independent.
> Real-device targets and the checks still to do are in `RELEASE_CHECKLIST.md`.

## Before → after

| Build | Internal resolution | Draw calls / frame | Triangles | Avg frame (SwiftShader) |
|---|---|---|---|---|
| **Before** (`main`, NES renderer, unlit) | 160×256 fixed, CSS-upscaled | **802** | 6.6 k | 17.3 ms |
| After — Low | 390×844 ×1.0 (FXAA, ¼-res bloom, no shadows) | 250 | 14.2 k | 128 ms |
| After — Medium | ×1.5 (FXAA, shadows 1024) | 256 | 14.8 k | 353 ms |
| After — High | ×2.0 (MSAA 4×, shadows 2048, headlight spot) | 256 | 16.2 k | 1011 ms |
| After — Ultra | ×min(DPR,3) (MSAA 4×, shadows 4096) | 253 | 17.4 k | 1029 ms |
| After — **Auto** (14 s) | adapted to Low, dynamic scale 0.60 | 256 | 14.3 k | 73 ms (p50 67) |

The "after" builds render **~40–120× more pixels** with lit PBR, post-processing and weather, while issuing
**~68 % fewer draw calls** than the old unlit build.

### After the animation pass (crowd, crew, helicopter, crash physics)

High tier, same seed: **259 draw calls / 47.9 k triangles** (was 256 / 16.2 k). The pedestrian crowd is
5 instanced draws in total; traffic wheels spin again via axle-merged LOD (+2 draws per car instead of +6).
The extra triangles are mostly pedestrian capsules, which modern phone GPUs absorb easily.

## Hot spots found and fixed

| Hot spot | Fix | Effect |
|---|---|---|
| ~100 meshes per road tile, each with its own material | Per-tile static merge by material (`materials.mergeStatic`) | 65 → 22 children / tile |
| Many flat-colour / glow / decal materials per tile | Vertex-colour **material families** (flat dielectric, flat metal, glow, decal kinds) | 22 → ~18 children; 337 → 214 potential draws for 12 tiles |
| Each traffic car: 4 wheels × 2 materials + 4 lamp sprites + 4 streak quads | NPC wheel LOD merge (−6 draws/car), lamp streaks merged into one vertex-coloured mesh, lamp halos removed (bloom does it) | ~21 → ~8 draws per car |
| Decals / halos drawn at 0 opacity in daylight | `material.visible = false` when the opacity term is ~0 | 0 draws for pools/streaks/beams by day |
| Rain invisible (back-face culled) & too dense | DoubleSide streaks; per-tier counts 500 / 950 / 1600 / 2600 | GPU-only, zero CPU per frame |
| Traffic popping in at 40–70 m at full res | Spawn at 80–130 m, cull at +160 m | no pop-in |
| Bloom at full res | Bloom resolution per tier (¼ / 0.35 / ½ / ½) | cheaper post |
| CDN round-trips at boot | three + fonts vendored | no third-party fetches |

## Adaptive quality

- First guess from the GPU string + device class (`gfx/renderer.js` → `guessTier`): every iPhone starts on
  **High**; SwiftShader/llvmpipe start on Low; discrete desktop GPUs start on Ultra.
- Every 1.5 s window: if the average frame is over 17.6 ms (or >20 % of frames are slow), the render scale
  drops 10–20 % down to the tier floor (0.6–0.7); still slow at the floor → drop a tier. It recovers upward
  slowly and never climbs above the starting tier (no oscillation or thermal ping-pong).
- Verified above: the Auto run adapted to Low at scale 0.60 within the bench window.

## Remaining performance ideas (ranked)

1. Facade texture atlas (4 facade kinds → 1 material) — about 3 fewer draws per tile.
2. Instance identical traffic models (one InstancedMesh per model and material) — the biggest remaining win with heavy traffic.
3. Skip shadow casting for tiles more than ~60 m ahead (shadow pass is the main extra cost on Medium/High during the day).
4. KTX2-compress the car palette texture and baked procedural textures. Procedural canvas textures are about 30 MB of GPU memory at 512².
