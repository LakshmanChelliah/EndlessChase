# Asset licenses

Everything shipped in `docs/` is listed here. Nothing unlicensed ships.

| Asset | Author | Source | License | Path |
|---|---|---|---|---|
| Three.js r160 (core + addons: GLTFLoader, EffectComposer, RenderPass, ShaderPass, UnrealBloomPass, OutputPass, FXAAShader, BufferGeometryUtils) | mrdoob & three.js contributors | https://github.com/mrdoob/three.js | MIT | `docs/vendor/three/` (license copied alongside) |
| Lowpoly cars (12 GLB models + palette texture + garage previews) | Cosmo | itch.io "Lowpoly Cars (free)" — see `Assets/ThirdParty/lowpoly_cars_free/License.txt` | CC0 | `docs/assets/cars/` |
| Orbitron (600, 800, 900) | Matt McInerney | Google Fonts via `@fontsource/orbitron` | SIL OFL 1.1 | `docs/vendor/fonts/orbitron-*` |
| Rajdhani (500, 600, 700) | Indian Type Foundry | Google Fonts via `@fontsource/rajdhani` | SIL OFL 1.1 | `docs/vendor/fonts/rajdhani-*` |
| Press Start 2P (400) | CodeMan38 | Google Fonts via `@fontsource/press-start-2p` | SIL OFL 1.1 | `docs/vendor/fonts/press-start-2p-*` |
| World textures (asphalt, concrete, facades + night-window emissive maps, storefronts, neon signs, grass, roofs, glow/pool/streak/beam/skid sprites) | Generated in-game at boot (`docs/js/gfx/textures.js`) | — | CC0 (original, procedural) | runtime only |
| Sky, weather, particles | Generated in-game (`docs/js/gfx/atmosphere.js`, `particles.js`) | — | CC0 | runtime only |
| All audio (engine, music, ambience, SFX, siren) | Synthesized in-game with Web Audio (`docs/js/audio/*`, `sfx.js`, `siren.js`) | — | CC0 | runtime only |
| Legacy NES texture atlas | Procedural (`scripts/gen-nes-textures.mjs`) | — | CC0 | `docs/assets/nes/` (no longer used by the renderer; kept for the Unity port) |

## Why there are no Poly Haven / Kenney / Quaternius downloads

The build sandbox's network allow-list blocks those hosts, so the world is procedural (see `DECISIONS.md` #4).
The pipeline is ready for licensed GLB/KTX2 drops: put each pack in its own folder under `docs/assets/`,
add a row here, and credit CC-BY authors in `docs/js/ui/credits.js` (`CREDITS.push(...)`), which the in-game
Credits screen renders.

The in-game Credits screen (menu → Credits) lists every row above.
