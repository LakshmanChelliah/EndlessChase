# Decisions log

Calls made on the owner's behalf during the autonomous pass. Newest at the bottom.

## Phase 0 answers (owner)

- Visual leap: full-res 3D with PBR + bloom.
- Platforms: modern phones, iPhone 12 Pro floor → iPhone 17 Pro Max ceiling; scale resolution down on older phones.
- Art direction: a city with changing weather depending on seed.
- Engine: stay on Three.js / WebGL2.
- Perf: auto-scaling tiers, 60 fps.
- Assets: CC0 + CC-BY with a credits screen.
- Scope: go big.
- Camera: keep the current chase-cam height — the old low camera let the player's car block the view.

## Decisions

1. **Vendored three r160 + fonts into `docs/vendor/`** because the sandbox (and some school/corporate
   networks) block jsdelivr/Google Fonts; first-party hosting also removes a runtime point of failure.
   Kept r160 (no upgrade) to avoid API churn while everything else changes.
2. **Time of day is rolled per run, not a live day-night cycle** — follows the owner's "weather depends on
   seed" answer; each seed gets one consistent mood, which also keeps lighting tuning tractable.
3. **Camera height unchanged**; "feel" comes from roll/FOV/shake/motion only.
4. **Asset downloads**: the sandbox network blocks Poly Haven / Kenney / Sketchfab, so world textures
   are generated procedurally at load time (CC0 by construction). The existing CC0 lowpoly car GLBs
   (Cosmo) are kept and re-lit with PBR. The credits screen still lists every third-party asset/font.
5. **Settings live in their own localStorage key** (`EndlessChase.Settings.v1`) so a corrupt settings blob
   can never touch the progress save (`EndlessChase.Save.v1`, unchanged — no migration needed).
6. **Tests accept `CHROME_PATH`** so they can run against a system Chrome when Playwright's own browser
   download is blocked.
