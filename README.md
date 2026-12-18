# Endless Chase

A cinematic **getaway endless runner** for phone and desktop browsers: weave through a neon city, take the on-ramp, outrun rubber-banding cops, roadblocks and a helicopter searchlight — in weather and light rolled fresh from every run's seed. Three.js / WebGL2, no build step, Unity C# systems kept for a later native port.

**Live demo:** [lakshmanchelliah.github.io/EndlessChase](https://lakshmanchelliah.github.io/EndlessChase/)

## Features

- **Seeded conditions** — every run rolls a time of day (dawn · midday · golden hour · dusk · night) × weather (clear · overcast · rain · thunderstorm · fog · snow): sky, sun/moon shadows, fog, reflections, wet roads, snow cover, rain/snow particles and lightning all follow it. A **Daily Run** gives everyone the same seed.
- **Full-res PBR city** — procedural districts (downtown towers, midtown brick, industrial, waterfront), storefronts and neon blade signs, night-lit windows, streetlights with light pools and wet-road streaks, skyline, suburbs, bloom + filmic grade.
- **Highway** — 4-lane one-way highway reached by on-ramps (and left by exits): overpasses, gantry signs, faster speed-flow traffic that signals lane changes and merges from on-ramps, a higher-speed state with FOV kick.
- **Chase AI** — heat sets how many cops ride you and how close; flankers *telegraph* rams (they wobble toward you first), roadblock waves always leave one gap, a helicopter searchlight pins your heat at max level.
- **Feel** — eased lane changes, body roll + suspension, spinning/steering wheels, drift smoke + skid marks, banked camera, scrape-instead-of-death on last-moment dodges.
- **Animation** — crashes become a physics tumble (the car you hit is knocked away, debris flies); scrapes dent the body and heavy damage smokes; articulated crew sprint out of the bank; pedestrians walk the sidewalks (umbrellas in rain, startle when you blast past); detailed police helicopter with spinning rotors; blinking roof beacons and buzzing neon.
- **Skill economy** — near-miss combos, player-fired NOS charged by risky driving, 14 skill achievements, missions, garage unlocks/upgrades.
- **Options** — pause, quality tiers (Auto/Low/Medium/High/Ultra with dynamic resolution), resolution scale, volumes, colour-blind modes, reduce motion, HUD scale, high-contrast HUD, camera shake, key rebinding, touch / keyboard / gamepad with per-device hints.
- **Audio** — procedural engine with gear shifts, adaptive music tied to heat, weather ambience + thunder, doppler pass-bys, spatial siren.

## Tech stack

| Layer | Choice |
|-------|--------|
| Client | Vanilla ES modules + [Three.js](https://threejs.org/) r160, **vendored** in `docs/vendor/` (no CDN at runtime) |
| Rendering | HDR composer: MSAA (High+), UnrealBloom, ACES, grade/vignette/grain/CA/speed-blur, FXAA (Low/Med); PCF shadows; PMREM env |
| Hosting | GitHub Pages (`docs/` as site root) |
| Audio | Web Audio API, fully procedural |
| Persistence | `localStorage`: `EndlessChase.Save.v1` (progress, unchanged), `EndlessChase.Settings.v1`, `EndlessChase.Achievements.v1` |
| Tests | Playwright (`tests/*.mjs`) |
| Future port | Unity 2022.3 LTS C# (`Assets/Scripts/`) |

## Project structure

```
docs/                     GitHub Pages root (the game)
  index.html, styles.css  shell + HUD/menus (UI by docs/js/ui/*)
  game.js                 run loop, gameplay, chase director, wiring
  js/gfx/                 renderer (tiers/post), atmosphere (sky/weather/lights),
                          textures (procedural), materials (PBR + batching), particles
  js/audio/               mixer, engine, music, ambience, spatial
  js/ui/                  HUD, pause, settings, loadout, credits, a11y
  js/nes.js               world builder (historical name): districts, roads, props
  js/vehicle.js           GLB cars → PBR, wheels, suspension, light FX
  js/settings.js, achievements.js, worldgen.js, constants.js, save.js, ...
  vendor/                 three r160 + addons, OFL fonts
scripts/vendor.mjs        re-vendor three/fonts from node_modules
tests/                    smoke, ui, audio, gas-station, cross-light, bench, shots
```

## Quick start

```bash
npm install
npm run vendor          # only if you bump three / fonts
npm run serve           # http://localhost:4173
```

## Testing

```bash
npm run serve                     # terminal 1
npm run test                      # smoke + ui + audio + gas + cross-light
npm run bench -- --tier=high      # frame time + draw calls (BENCH_JSON)
npm run shots                     # per-condition / per-tier / feature screenshots → shots/after
```

If Playwright can't download its browser, point the tests at any Chrome: `CHROME_PATH=/usr/bin/google-chrome npm run test`.
Headless runs use SwiftShader (CPU), so frame times there are far slower than a phone GPU — use them to compare runs, not as absolute numbers. See `PERF.md`.

## Controls

| Touch | Keyboard (default, rebindable) | Gamepad | Action |
|-------|------|------|--------|
| Swipe ← / → | A / D · ← / → | D-pad · LB/RB · stick | Change lanes / pick a fork |
| Swipe ↓ | S · ↓ | B · LT | Sticky brake |
| Swipe ↑ / tap NOS ring | W · ↑ · Space | A · RT | Go again / fire NOS when charged |
| Pause button | Esc · P | Start | Pause |
| Gas stations | — | — | Curb lane → swipe toward lot → hold to fill |

## Docs

`PLAN.md` (architecture/workstreams) · `DECISIONS.md` (calls made, extras) · `PERF.md` (benchmarks) · `RELEASE_CHECKLIST.md` · `ASSET_LICENSES.md`.

## License & disclaimer

- **Code:** All rights reserved unless otherwise noted (`UNLICENSED` in `package.json`).
- **Third-party:** see `ASSET_LICENSES.md` (Three.js MIT, Cosmo lowpoly cars CC0, OFL fonts). World textures and audio are generated in-game (CC0).
