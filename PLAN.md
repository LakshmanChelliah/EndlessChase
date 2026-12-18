# Endless Chase — "AAA pass" plan

Branch: `feat/aaa-overhaul`. Game stays playable at every commit. See `DECISIONS.md` for every call made on the owner's behalf.

## Locked direction (Phase 0 answers)

| Axis | Choice |
|---|---|
| Visual leap | Full-resolution 3D, PBR materials, bloom (drop the 160×256 NES buffer) |
| Platforms | Modern phones: iPhone 12 Pro = floor, iPhone 17 Pro Max = ceiling; desktop browsers also work |
| Art direction | A city whose **weather and time of day are rolled from the run seed** |
| Engine | Stay on Three.js / WebGL2 (r160, now vendored locally) |
| Perf | Auto-scaling tiers Low/Med/High/Ultra, 60 fps target, dynamic resolution + auto-downgrade |
| Assets | CC0 + CC-BY with an in-game credits screen; procedural where downloads can't reach |
| Scope | Go big |
| Camera | Keep the current high chase-cam height (low cam let the car block the road). Add feel via roll/FOV/shake, not by lowering it |

## Architecture

```
docs/
  game.js                  run loop, gameplay (existing, extended)
  js/settings.js           persisted player settings + live change events   (new)
  js/gfx/renderer.js       renderer, composer (bloom/grade/vignette/grain/CA/FXAA),
                           quality tiers, dynamic resolution, auto-downgrade (new)
  js/gfx/textures.js       procedural HD textures: asphalt, concrete, facades
                           (+ emissive night windows), grass, normal/roughness maps (new)
  js/gfx/materials.js      cached PBR material factory, emissive "glow" materials,
                           segment static-mesh merging (draw-call reduction) (new)
  js/gfx/atmosphere.js     seed → {timeOfDay, weather}; sky dome shader, sun/moon,
                           hemisphere + directional light w/ shadows, env map (PMREM),
                           fog, lightning (new)
  js/gfx/particles.js      rain streaks, snow, tire smoke, sparks, skid marks (new)
  js/nes.js                world/segment builder (kept: same userData contract,
                           now builds PBR + emissive props through materials.js)
  js/vehicle.js            GLB cars → PBR, wheel spin/steer, lights (extended)
  js/pursuit.js            chase AI: rubber-band cops, flankers, roadblocks, waves,
                           helicopter (new)
  js/audio/*               mixer buses, engine synth, adaptive music, weather ambience,
                           doppler pass-bys (new — parallel workstream)
  js/ui/*                  settings, pause, loadout, credits, HUD indicators (new —
                           parallel workstream)
  vendor/                  three r160 + addons + OFL fonts (no CDN at runtime)
tests/  smoke / gas-station / cross-light (existing) + bench.mjs + shots.mjs (new)
```

## Workstreams (priority order — must-haves first)

1. **Renderer foundation** — full-res DPR-aware rendering, ACES tonemapping, bloom, grade,
   quality tiers + dynamic resolution + auto-downgrade, FPS overlay. *(must)*
2. **World remaster** — PBR + procedural HD textures, emissive night windows/signage,
   streetlights with light pools, merged static geometry (draw calls ↓), district variety. *(must)*
3. **Atmosphere** — seed-rolled time of day (dawn/day/golden/dusk/night) × weather
   (clear/overcast/rain/storm/fog/snow), sky dome, shadows, env reflections, wet roads,
   rain/snow particles, lightning. *(must — owner's explicit ask)*
4. **Highway** — 4-lane one-way highway reachable by on-ramps from the city, off-ramps back,
   overpasses, gantry signs, faster speed-flow traffic, higher-speed state (FOV/speed lines),
   highway roadblock patterns. *(must)*
5. **Driving feel** — eased lane-change curves, body roll + suspension, wheel spin/steer,
   drift smoke + skid marks, camera bank roll, input buffering, forgiving hitboxes. *(must)*
6. **Player-options UI** — HUD redesign (indicators for forks/exits, boost, threats, pursuer
   meter, combo), control hints per input device, pre-run loadout, pause, settings
   (quality, res scale, a11y, rebinding, audio, colorblind, reduce-motion), credits. *(must)*
7. **Chase AI & pacing** — rubber-banding pursuers, flankers, roadblocks, escalating waves,
   telegraphs, near-miss combo rewards, clear difficulty curve. *(must)*
8. **Audio** — engine synth, adaptive music tied to heat, weather ambience, doppler. *(must)*
9. **Bug fixes** — anything found along the way; restart < 2 s. *(must)*
10. **Extras** — helicopter searchlight at max heat, daily seeded run, achievements,
    photo mode, gamepad support, haptics. *(go-big)*
11. **Verification** — smoke + new tests, per-tier screenshots, PERF.md before/after,
    RELEASE_CHECKLIST.md.

## Dependencies added (justification)

- `three@0.160.1` (devDependency, vendored into `docs/vendor/`): same version the game already
  used via CDN; vendoring removes the runtime CDN dependency.
- `@fontsource/{rajdhani,orbitron,press-start-2p}` (devDependency, vendored woff2): self-hosted
  OFL fonts for the new HUD; no Google Fonts call at runtime.
- No runtime npm dependencies; still no build step.

## Parallelization

- Audio (`docs/js/audio/*`, `sfx.js`, `siren.js`, `audio.js`) — subagent, disjoint files.
- UI (`index.html`, `styles.css`, `docs/js/ui/*`) — subagent, disjoint files; game.js wiring done
  by the lead to avoid conflicts.
- Rendering, world, gameplay (`game.js`, `nes.js`, `vehicle.js`, `docs/js/gfx/*`) — lead.
