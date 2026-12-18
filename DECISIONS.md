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
7. **World builder kept in `docs/js/nes.js`** (historical file name) with the exact `userData` contract the
   gameplay code relies on, so taper/transition/gas/signal logic didn't need a rewrite.
8. **Highway = 4 one-way lanes on the same lane centres as the city** (x = −6, −2, 2, 6). City→highway needs no
   lane closures and never teleports the player sideways; highway→suburbs closes the outer lanes with cones.
   Highway unlocks after 250 m so new players learn the city first.
9. **Heat is the single pressure value** — it sets chaser count (0–3), their gap (30 m → 7.5 m), ram attempts
   (>68), roadblock eligibility (>40) and the helicopter (≥80 for 4 s). A rising **heat floor** (0 → 62 over the
   difficulty ramp) is the difficulty curve, so fast driving buys relief but never total safety mid-run.
10. **Rams are telegraphed, never instant**: a flanker wobbles toward you for 0.95 s (HUD chevron + warning SFX)
    before striking for 0.42 s; dodging pays heat relief.
11. **Forgiving collisions**: if you're already steering away with most of the car clear, a side contact is a
    scrape (sparks, −18 % speed, +6 heat) instead of a wreck. NPCs never start a lane change into your lane
    beside or just ahead of you.
12. **Traffic spawns 80–130 m ahead** (was 40–70 m) so cars never pop in at full resolution.
13. **Start Engine now opens a pre-run loadout** (car + run conditions + Daily toggle) — one extra tap, but it's
    the brief's "pre-run loadout/vehicle select" and it previews the seed's weather.
14. **Default keys:** Space/W/↑ = go & fire NOS, S/↓ = brake (Space used to be "go"; kept that meaning).
15. **Draw-call diet**: per-tile static merging + vertex-coloured material families (flat dielectric / flat metal
    / glow / decal) + NPC wheel LOD. Flat-colour props share two quantised roughness/metal values — a small
    fidelity trade for ~30 % fewer draws.
16. **Crash camera** (≈0.9 s slow-mo orbit) before the game-over card; skipped with reduce-motion. Retry still
    lands in under 2 s.
17. **Module cache-busting unified to `?v=200`**; mismatched query strings had been loading duplicate module
    instances (e.g. two copies of worldgen/constants).

18. **Animation pass (owner: "do all")**: crashes are now a rigid-body tumble with the struck car knocked away;
    scrapes dent the body and heavy damage smokes. The crew are human-scale (≈1.75 m) jointed figures, so they
    visibly "dive" into the car rather than fit inside it. Pedestrians stay on sidewalks and are never
    hittable (the road is the game space). The helicopter hovers ~27 m ahead, facing you, so it stays in frame
    at the high chase-cam angle. Traffic wheels spin via axle-merged LOD; NPC front wheels don't steer.

## Extras I added (self-initiated)

- **Daily Run** — added because the owner wanted seed-driven weather; a shared daily seed makes that social.
- **NOS charge** — added because the brief's "boost/power-up availability" needed a player-controlled power-up;
  charged by near-misses / cash / roadblocks so it rewards the core skill.
- **Near-miss combos** with payouts and heat relief — amplifies the existing weave mechanic.
- **Helicopter searchlight** — a readable late-game escalation that you beat by juking, not by luck.
- **14 achievements** (own save key) — goals that teach advanced play (dodge a ram, thread a roadblock…).
- **Gamepad support + haptics** — free reach on desktop/Android.
- **Crash camera + scrape grace** — juice and fairness.
- **Vendored three.js + fonts** — no CDN dependency; offline-capable and testable.
- **Bench + screenshot harnesses** (`tests/bench.mjs`, `tests/shots.mjs`) — repeatable perf / visual checks.
19. **Road-clear rule (owner: mid-run popups hid the road and caused crashes).** Nothing may cover the road
    during a run. In-run toasts are a single one-line pill under the cash readout (1.5 s, replaces the previous
    one); the fork/roadblock sign is a slim board under the cops meter; achievements unlock silently and are
    announced on the game-over screen; "ROADBLOCK AHEAD" and "NOS READY" popups were dropped (the sign and the
    glowing NOS ring already say it); first-run coach cards no longer appear mid-run (the how-to covers them);
    storm lightning is a brief glint instead of a near white-out.
