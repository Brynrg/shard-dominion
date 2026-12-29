#!/usr/bin/env python3
"""Derive the shipped art from the PNG masters in public/art.

    python3 scripts/art-gen/build_webp.py [--force]

The PNGs stay the editable masters and are excluded from dist by vite.config.ts; the
browser only loads the WebP siblings written here. Re-run after the art changes (the
outputs are committed, so CI never needs Pillow).

Older sprite sheets are delivered on a magenta chroma key. The game used to knock that out
at boot, per pixel on the main thread, with a hard threshold that left pink fringes.
It is baked here instead: same background classification, plus a despill and a soft
alpha in a narrow band around each silhouette, so the sheets ship with real alpha.

Sheets are also resampled to at most MAX_FRAME_PX per frame. Masters run up to 1024px
for a sprite that draws at 44-64 logical px, and filtering that much detail down on
every draw was the single largest cost in the renderer (and ~600 MB of decoded RAM).

Also writes public/art/sprites.json: every sheet's metadata in one file, minus
`chromaKey` (already applied) and with sizes scaled to match, so booting costs one
metadata request, not 199.
"""
import json
import sys
from multiprocessing import Pool
from pathlib import Path

import numpy as np
from PIL import Image

ROOT = Path(__file__).resolve().parents[2]
ART = ROOT / "public" / "art"
BAND_PX = 3            # how far from the background the edge treatment reaches
FULL_SPILL = 170.0     # spill at which an edge pixel is treated as fully background
MAX_FRAME_PX = 256     # covers a 64px building at 2.6x zoom on a 1.5x stage


def dilate(mask: np.ndarray, steps: int) -> np.ndarray:
    out = mask.copy()
    for _ in range(steps):
        grown = out.copy()
        grown[1:, :] |= out[:-1, :]
        grown[:-1, :] |= out[1:, :]
        grown[:, 1:] |= out[:, :-1]
        grown[:, :-1] |= out[:, 1:]
        out = grown
    return out


def box_blur3(a: np.ndarray) -> np.ndarray:
    pad = np.pad(a, 1, mode="edge")
    kernel_sum = sum(
        pad[1 + dy : pad.shape[0] - 1 + dy, 1 + dx : pad.shape[1] - 1 + dx]
        for dy in (-1, 0, 1)
        for dx in (-1, 0, 1)
    )
    return kernel_sum / 9.0


def key_magenta(img: Image.Image) -> Image.Image:
    rgba = np.asarray(img.convert("RGBA"), dtype=np.float32).copy()
    r, g, b, original_alpha = rgba[..., 0], rgba[..., 1], rgba[..., 2], rgba[..., 3].copy()
    # Same test the runtime used, so the silhouettes do not change.
    background = (r > 120) & (g < 120) & (b > 120)
    band = dilate(background, BAND_PX) & ~background

    spill = np.clip(np.minimum(r, b) - g, 0, None)
    alpha = np.where(background, 0.0, 255.0)
    alpha = np.where(band, 255.0 * (1.0 - np.clip(spill / FULL_SPILL, 0, 1)), alpha)
    # Only soften right at the silhouette: interior opacity must stay exactly 255.
    soft = box_blur3(alpha)
    alpha = np.where(dilate(background, BAND_PX + 1), np.minimum(alpha, soft), alpha)

    # Pull the key colour out of what remains of the edge pixels.
    rgba[..., 0] = np.where(band, r - spill, r)
    rgba[..., 2] = np.where(band, b - spill, b)
    # Some recoloured sheets already carry real transparency: keying only ever removes.
    rgba[..., 3] = np.minimum(alpha, original_alpha)
    return Image.fromarray(np.clip(rgba, 0, 255).astype(np.uint8), "RGBA")


def sheet_layout(png: Path, size: tuple[int, int]) -> tuple[int, int, float]:
    """(frames across, facings down, scale) for a sprite sheet master."""
    sidecar = png.with_suffix(".json")
    meta = json.loads(sidecar.read_text()) if sidecar.exists() else {}
    frames = max(1, meta.get("frames", 1))
    facings = max(1, meta.get("facings", 1))
    frame_w = meta.get("frameWidth", size[0] // frames)
    frame_h = meta.get("frameHeight", size[1] // facings)
    return frames, facings, min(1.0, MAX_FRAME_PX / max(frame_w, frame_h))


def resample(img: Image.Image, png: Path) -> Image.Image:
    frames, facings, scale = sheet_layout(png, img.size)
    if scale >= 1.0:
        return img
    # Whole-pixel frames, so every frame still lands exactly on its grid cell.
    frame_w = max(1, round(img.size[0] / frames * scale))
    frame_h = max(1, round(img.size[1] / facings * scale))
    # Premultiply so the transparent background cannot bleed into the edges.
    small = img.convert("RGBa").resize((frame_w * frames, frame_h * facings), Image.Resampling.LANCZOS)
    return small.convert("RGBA")


def encode(png: Path) -> None:
    out = png.with_suffix(".webp")
    rel = png.relative_to(ART).parts[0]
    img = Image.open(png)
    if rel in ("units", "buildings"):
        # Sheets cut by cut_sheets.py already carry real alpha. Keying those again would
        # eat anything violet, which is every crystal in the game.
        sidecar = json.loads(png.with_suffix(".json").read_text())
        keyed = key_magenta(img) if sidecar.get("chromaKey") else img.convert("RGBA")
        resample(keyed, png).save(out, "WEBP", quality=90, alpha_quality=95, method=6)
    elif rel == "presentation":
        img.convert("RGB").save(out, "WEBP", quality=80, method=6)
    else:
        img.save(out, "WEBP", quality=90, method=6)


def main() -> None:
    force = "--force" in sys.argv
    masters = sorted(ART.rglob("*.png"))
    todo = [
        p for p in masters
        if force or not p.with_suffix(".webp").exists()
        or p.with_suffix(".webp").stat().st_mtime < p.stat().st_mtime
    ]
    if todo:
        with Pool() as pool:
            pool.map(encode, todo, chunksize=4)

    manifest = json.loads((ART / "manifest.json").read_text())
    sprites = {}
    for sheet in manifest.get("sheets", []):
        meta = json.loads((ART / f"{sheet}.json").read_text())
        meta.pop("chromaKey", None)
        # Explicit pixel sizes must follow the resample (absent ones derive from the image).
        with Image.open(ART / f"{sheet}.png") as master:
            _, _, scale = sheet_layout(ART / f"{sheet}.png", master.size)
        for field in ("frameWidth", "frameHeight", "pivotX", "pivotY", "mountX", "mountY"):
            if field in meta:
                meta[field] = meta[field] * scale
        if "rotors" in meta:
            meta["rotors"] = [[v * scale for v in rotor] for rotor in meta["rotors"]]
        sprites[sheet] = meta
    (ART / "sprites.json").write_text(json.dumps(sprites, separators=(",", ":")))

    png_mb = sum(p.stat().st_size for p in masters) / 1048576
    webp_mb = sum(p.stat().st_size for p in ART.rglob("*.webp")) / 1048576
    print(f"{len(todo)} encoded | PNG {png_mb:.1f} MB -> WebP {webp_mb:.1f} MB | {len(sprites)} sheets")


if __name__ == "__main__":
    main()
