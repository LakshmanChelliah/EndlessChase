# Release checklist — AAA pass (`feat/aaa-overhaul`)

Tick in order before merging to `main` (GitHub Pages deploys from `docs/`).

## Automated (headless, this branch)

- [x] `npm run test` — smoke (`SMOKE_OK`), ui (`UI_OK 52 checks`), audio (`AUDIO_OK`), gas-station (`GAS_STATION_OK`), cross-light (`CROSS_LIGHT_OK`)
- [x] Boot → loadout → boarding → run → game over → retry, no page/console errors (`.scratch` flow run; retry starts the run synchronously, ~1.4 s from impact incl. crash camera)
- [x] Screenshots per condition, per tier and per feature (`npm run shots` → `shots/after/`)
- [x] Bench per tier (`npm run bench`) recorded in `PERF.md`
- [x] Every shipped asset listed in `ASSET_LICENSES.md` and on the in-game Credits screen

## Needs a real device (not possible in the sandbox — SwiftShader is CPU-only)

- [ ] **iPhone 12 Pro**: Auto quality settles ≥ 55 fps after ~10 s of driving (Settings → Graphics → Show FPS). Expect High with dynamic resolution ~0.7–0.85, or Medium.
- [ ] **iPhone 15/16/17 Pro**: Auto stays on High at full resolution scale; no thermal throttling after 5 minutes.
- [ ] A mid-range Android (Adreno 7xx / Mali-G7x) on Auto ≥ 55 fps.
- [ ] Desktop Chrome / Safari / Firefox: Ultra on a discrete GPU, High on integrated.
- [ ] iOS Safari: first tap on Start Engine unlocks audio (engine, music, siren); ringer switch silences Web Audio (expected).
- [ ] Gamepad (Xbox / PS / Switch Pro over Bluetooth) steers, brakes, fires NOS, pauses.
- [ ] VoiceOver / TalkBack: menus and settings are navigable; reduce-motion removes shake/roll/blur/crash camera.
- [ ] Each weather × time of day at least once on a phone (rain/storm/snow particles read without hiding traffic).
- [ ] Landscape on phone and desktop: 9:16 stage letterboxed, UI inside the stage.

## Content / tuning sign-off

- [ ] Difficulty: first 500 m calm; chasers appear ~700–900 m; first roadblock ≥ 520 m only when heat > 40; feels fair.
- [ ] Ram telegraph (0.95 s wobble + chevron + sound) is readable on a small phone.
- [ ] Highway on-ramp appears after 250 m; exits back to city/suburbs work both ways.
- [ ] Gas station flow, missions, garage purchases unchanged from `main` (save key `EndlessChase.Save.v1` untouched).

## Ship

- [ ] Merge, then hard-refresh the live site; all module imports are `?v=200` so caches bust.
- [ ] `npm run smoke:live` against the deployed URL.
