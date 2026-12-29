# ASSETS.md — provenance and licensing of every non-code asset

Required by the speedrungames portal contract (`docs/browser-game-template-contract.md`):
one row per asset bucket with source, license, and attribution. Everything shipped under
`public/art/` is generated for this project from original prompts/code; no third-party artwork or sound files are included. The one third-party file is the interface font (`public/fonts/`, below).

| Bucket (path) | What | How it was made | License / attribution |
|---|---|---|---|
| `public/art/units/*.png` + `.json` | Unit sheets: hulls, separate turrets, rolling treads, walk and fire frames, in three paints (Concord blue, Emberhand red, Shardborn teal) | Source paintings in `art-src/overhaul/*.jpg` were generated with Cursor's built-in image generation tool from prompts written for this game; the only reference images were this game's own earlier sprites and earlier results from the same set. Cut, recoloured and sliced by `scripts/art-gen/cut_sheets.py`. | Project-owned. AI-generated from original prompts; no third-party images were supplied. Used under the tool's terms for generated output. |
| `public/art/buildings/*.png` + `.json` | Structure sheets with a second "lights" frame, separate defense turrets, joining walls and gates, in the same three paints | Same sources and script as units. | Same as units. |
| `public/art/terrain/*.png` | Ground textures (sand, dune, rock, cliff, slab) and atlases (crystals, props, decals, explosion) | Same sources and script as units. Tile blending, edges and shading are computed in `src/view/ground.ts`. | Same as units. |
| `public/art/presentation/*.png` | Title backdrop, Act I–IV cards, credits backdrop, six character portraits | Replaced 2026-09-22 using OpenAI image generation: title and credits backdrops, four act illustrations, and six character portraits. The older code-drawn generator remains historical tooling. | AI-generated for this project from original game art direction; used under the applicable OpenAI output terms. |
| `public/art/**/*.webp`, `public/art/sprites.json` | The files the game actually ships and loads | Derived from the PNG masters above by `scripts/art-gen/build_webp.py` (chroma key baked to alpha, resampled, encoded). Same art, so same provenance. PNG masters stay in the repo and are excluded from the build. | Same as the master each file derives from. |
| `public/art/manifest.json`, `manifest.example.json`, `README.md` | Sheet registry + docs | Written by `scripts/art-gen/cut_sheets.py` / by hand. | Project-owned. |
| Audio | All SFX, EVA voice lines and music | **No audio files.** Procedural Web Audio synthesis in `src/view/audio.ts` and `speechSynthesis` for EVA (`src/view/eva.ts`). | n/a (code). |
| `public/fonts/rajdhani-latin-*.woff2` | Interface typeface, Rajdhani 500/600/700 (Latin subset) | Third-party font by Indian Type Foundry, bundled unmodified. | SIL Open Font License 1.1; full text in `public/fonts/OFL-Rajdhani.txt`. |
| In-engine fallback art | Procedural unit/building/terrain drawing when a sheet is missing | `src/view/spritebank.ts`, `src/view/renderer.ts`. | Code (repo license). |

## Historical note (so the docs don't mislead)
`HANDOFF.md`'s art section (2026-07-11) describes an all-code-drawn 89-asset set; that set
was superseded on 2026-07-19 (`7134003`) for **units and buildings only**, which became
Grok-generated painted sprites. The visual overhaul of 2026-12 replaced
those sprites and the code-drawn terrain with the set described above. Presentation art was replaced with OpenAI-generated illustrations on 2026-09-22. Earlier
experimental drops (`art-drop*/`) are working folders, not shipped assets.

## Not shipped
Nothing under `art-src/`, `art-drop*/`, `screenshots/`, or `docs/` is served by the game.
