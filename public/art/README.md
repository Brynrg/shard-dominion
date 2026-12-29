# Delivered art assets go here

This folder is served at `/art/…` (dev) and `…/games/shard-dominion/art/…` (prod).
The engine loads sheets listed in **`manifest.json`** and slices them per each sheet's
JSON sidecar (see `../../docs/ART_ASSETS_SPEC.md`). Anything not listed keeps rendering
with the built-in procedural art — so you can add assets one at a time.

## To add an asset

1. Drop the sheet + sidecar into the matching subfolder, named `assetId__team__state.{png,json}`
   (e.g. `units/vehicle__player__move.png` + `units/vehicle__player__move.json`).
2. Add its path (no extension) to `manifest.json` → `sheets`.
3. Run `python3 scripts/art-gen/build_webp.py`. The PNG is the editable master; the game
   only loads the WebP it derives (chroma key baked to real alpha, resampled to at most
   256px per frame), and `sprites.json` carries the metadata. PNGs are left out of the
   build. `tests/unit/art_webp.test.ts` fails if a master has no derived file.
4. Reload — the engine swaps it in automatically. No code changes needed.

`manifest.json` currently registers 174 sprite sheets (97 unit and 77 building sheets),
plus 12 presentation images. The renderer also loads five ground textures and four
atlases from `terrain/`. Procedural rendering remains the fallback for unavailable sheets.

## To change a unit, building or terrain sheet

The painted sources are in `art-src/overhaul/`, one image per subject on a flat key colour.
Replace a source, then run both scripts from the repo root (they need numpy, scipy and Pillow):

    python3 scripts/art-gen/cut_sheets.py && python3 scripts/art-gen/build_webp.py

`cut_sheets.py` keys, slices and recolours every source into the PNG masters, so edits made
directly to a generated PNG are overwritten the next time it runs.

The presentation PNGs were replaced in the September 2026 art pass using original
generated illustrations. Their stable filenames preserve campaign and portrait
routing. `scripts/art-gen/presentation.mjs` is the older procedural fallback generator;
running it over this directory would replace the new paintings with that older style.
See `docs/ART_REVIEW_2026-09.md` for scope and validation.

Folders: `units/ buildings/ terrain/ fx/ projectiles/ ui/`
