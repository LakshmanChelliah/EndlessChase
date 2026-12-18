# Endless Chase

Cinematic getaway endless runner (Three.js PBR city, seeded weather, highway, chase AI). See `README.md` for gameplay/controls and repo layout.

## Cursor Cloud specific instructions

The runnable, testable product is the **static WebGL/JS client in `docs/`** (plain ES modules, no build step). GitHub Pages serves that folder. The `Assets/` tree is Unity C# for a future iOS port and is **not** built or run here (no Unity Editor installed). Design notes live under `design/` (not deployed).

### Services / commands
- Dev server: `npm run serve` (runs `npx serve docs -p 4173`). Static file server; edits under `docs/` are picked up on browser reload (no hot-reload/watch).
- Full suite: `npm run test` (smoke, ui, audio, gas-station, cross-light). Bench: `npm run bench -- --tier=high`. Screenshots: `npm run shots`.
- Smoke test: `npm run smoke` (runs `node tests/smoke.mjs http://localhost:4173`). The dev server must already be running on port 4173. Prints `SMOKE_OK ...` on success. `npm run smoke:live` targets the deployed GitHub Pages URL instead.
- There is no linter and no build step for the JS client.

### Non-obvious notes
- The tests use Playwright's Chromium (`npx playwright install chromium`). If that download is blocked, set `CHROME_PATH` to any Chrome/Chromium binary. Tests force a low-quality settings profile because headless WebGL is CPU-rendered.
- three.js and fonts are vendored into `docs/vendor/` (`npm run vendor` regenerates them from node_modules). Bump the `?v=` query on every changed module import (all are currently `?v=200`); `settings.js` is always imported without a query so there is exactly one settings store.
- Player settings: `EndlessChase.Settings.v1`; achievements: `EndlessChase.Achievements.v1`.
- `package-lock.json` is git-ignored, so `npm install` (not `npm ci`) is the correct install command.
- The game exposes a debug handle on `window.__endlessChase` and persists progress to `localStorage` under `EndlessChase.Save.v1`.
- Texture regeneration (`npm run textures` / `node scripts/gen-nes-textures.mjs`) needs `pngjs` (`npm i pngjs`) and only regenerates the procedural NES PNG atlas under `docs/assets/nes/`.
- Asset path constants: `ASSET` / `CARS_ASSET` in `docs/js/constants.js` and `docs/js/cars.js`.
