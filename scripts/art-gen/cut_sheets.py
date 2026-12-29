#!/usr/bin/env python3
"""Cut the painted source art in art-src/overhaul into game-ready masters.

    python3 scripts/art-gen/cut_sheets.py && python3 scripts/art-gen/build_webp.py

Every source is one generated image holding one or more parts on a flat key colour
(magenta, or green where the subject itself is violet). This script turns them into
the per-sheet PNG masters + JSON sidecars under public/art:

  * real alpha with the key colour pulled out of the edges;
  * three paints from one blue master, so every faction has the complete roster:
      player = Concord blue, enemy = Emberhand red, shardborn = teal;
  * vehicles as a hull and a separate turret, each with its rotation point;
  * a rolling-tread strip for anything on tracks or wheels;
  * a second "lights" frame for buildings, which the game pulses additively.

Coordinates in the tables below are fractions of the source image.
"""
import json
from pathlib import Path

import numpy as np
from PIL import Image, ImageFilter
from scipy import ndimage

ROOT = Path(__file__).resolve().parents[2]
SRC = ROOT / "art-src" / "overhaul"
ART = ROOT / "public" / "art"
PAINTS = ("player", "enemy", "shardborn")


# ── keying ────────────────────────────────────────────────────────────────────
def load_keyed(name: str) -> np.ndarray:
    """RGBA float array (0-255) with the flat background removed."""
    rgb = np.asarray(Image.open(SRC / f"{name}.jpg").convert("RGB"), dtype=np.float32)
    key = np.median(np.concatenate([rgb[:12].reshape(-1, 3), rgb[-12:].reshape(-1, 3)]), axis=0)
    green = key[1] > 128
    r, g, b = rgb[..., 0], rgb[..., 1], rgb[..., 2]
    # How much of the key colour a pixel carries: 0 for the subject, 1 for pure backdrop.
    spill = g - np.maximum(r, b) if green else np.minimum(r, b) - g
    full = key[1] - max(key[0], key[2]) if green else min(key[0], key[2]) - key[1]
    amount = np.clip(spill / full, 0, 1)
    core = amount > 0.72
    band = ndimage.binary_dilation(core, iterations=4)
    alpha = np.where(band, np.clip(1 - (amount - 0.08) / 0.62, 0, 1), 1.0)
    alpha = np.where(core, 0, alpha)
    # Drop specks left by JPEG noise, keep every real island.
    labels, n = ndimage.label(alpha > 0.4)
    if n:
        sizes = ndimage.sum(alpha > 0.4, labels, range(1, n + 1))
        for i, size in enumerate(sizes, 1):
            if size < 60:
                alpha[labels == i] = 0
    out = np.dstack([rgb, alpha * 255])
    pull = np.where(band, np.clip(spill, 0, None), 0)
    if green:
        out[..., 1] -= pull
    else:
        out[..., 0] -= pull
        out[..., 2] -= pull
    return np.clip(out, 0, 255)


def part(img: np.ndarray, x0: float, y0: float, x1: float, y1: float) -> tuple[np.ndarray, int, int]:
    """The tight crop of whatever stands inside a fractional box, and its pixel origin."""
    h, w = img.shape[:2]
    ax, ay, bx, by = int(x0 * w), int(y0 * h), int(x1 * w), int(y1 * h)
    box = img[ay:by, ax:bx]
    ys, xs = np.where(box[..., 3] > 60)
    top, left = ys.min(), xs.min()
    return box[top:ys.max() + 1, left:xs.max() + 1].copy(), ax + left, ay + top


# ── paint ─────────────────────────────────────────────────────────────────────
def repaint(rgba: np.ndarray, paint: str) -> np.ndarray:
    """Swap the blue armour and cyan lights for another faction's colours."""
    if paint == "player":
        return rgba
    rgb = rgba[..., :3] / 255.0
    hi, lo = rgb.max(-1), rgb.min(-1)
    c = hi - lo
    r, g, b = rgb[..., 0], rgb[..., 1], rgb[..., 2]
    safe = np.where(c > 1e-5, c, 1)
    hue = np.where(hi == r, ((g - b) / safe) % 6, np.where(hi == g, (b - r) / safe + 2, (r - g) / safe + 4)) / 6
    sat = np.where(hi > 1e-5, c / np.where(hi > 1e-5, hi, 1), 0)
    # Fully inside blue/cyan, fading out toward green and violet so crystals keep their hue.
    weight = np.clip((hue - 0.44) / 0.04, 0, 1) * np.clip((0.70 - hue) / 0.025, 0, 1) * np.clip((sat - 0.08) / 0.14, 0, 1)
    light = np.clip((0.565 - hue) / 0.03, 0, 1) * np.clip((hi - 0.45) / 0.2, 0, 1)
    if paint == "enemy":
        new_hue, new_sat, new_val = 0.018 + 0.075 * light, np.clip(sat * (1.02 - 0.1 * light), 0, 1), np.clip(hi * (1.12 + 0.1 * light), 0, 1)
    else:
        new_hue, new_sat, new_val = 0.445 - 0.02 * light, np.clip(sat * 0.86, 0, 1), np.clip(hi * 0.98, 0, 1)
    h6 = new_hue * 6
    i = np.floor(h6).astype(int) % 6
    f = h6 - np.floor(h6)
    p, q, t = new_val * (1 - new_sat), new_val * (1 - f * new_sat), new_val * (1 - (1 - f) * new_sat)
    table = [(new_val, t, p), (q, new_val, p), (p, new_val, t), (p, q, new_val), (t, p, new_val), (new_val, p, q)]
    out = np.zeros_like(rgb)
    for k, chans in enumerate(table):
        for ch in range(3):
            out[..., ch] = np.where(i == k, chans[ch], out[..., ch])
    mixed = rgb + (out - rgb) * weight[..., None]
    return np.dstack([mixed * 255, rgba[..., 3]])


# ── assembling frames ─────────────────────────────────────────────────────────
def to_image(a: np.ndarray) -> Image.Image:
    return Image.fromarray(np.clip(a, 0, 255).astype(np.uint8), "RGBA")


def framed(crop: np.ndarray, side: int, frame: int) -> Image.Image:
    """Centre a crop on a square of `side` source px, resampled to `frame` px."""
    h, w = crop.shape[:2]
    canvas = Image.new("RGBA", (side, side))
    canvas.paste(to_image(crop), ((side - w) // 2, (side - h) // 2))
    small = canvas.convert("RGBa").resize((frame, frame), Image.Resampling.LANCZOS).convert("RGBA")
    # Counter the softness of a large reduction so rivets and panel lines survive.
    rgb = small.convert("RGB").filter(ImageFilter.UnsharpMask(0.9, 70, 2))
    rgb.putalpha(small.getchannel("A"))
    return rgb


def strip(frames: list[Image.Image]) -> Image.Image:
    out = Image.new("RGBA", (sum(f.width for f in frames), frames[0].height))
    x = 0
    for f in frames:
        out.paste(f, (x, 0))
        x += f.width
    return out


def rolled_treads(crop: np.ndarray, frames: int) -> list[np.ndarray]:
    """Scroll the dark running gear at the sides of a hull; everything else stays put."""
    h, w = crop.shape[:2]
    rgb = crop[..., :3]
    dull = (rgb.max(-1) - rgb.min(-1) < 46) & (rgb.max(-1) < 175) & (crop[..., 3] > 200)
    side = np.zeros((h, w), bool)
    side[:, : int(w * 0.2)] = True
    side[:, int(w * 0.8):] = True
    gear = ndimage.binary_opening(dull & side, iterations=1)
    profile = np.where(gear, rgb.mean(-1), np.nan)
    counts = gear.sum(1)
    line = np.where(counts > 0, np.nansum(profile, axis=1) / np.maximum(counts, 1), 40.0)
    line = line - ndimage.gaussian_filter1d(line, 14)
    scores = {lag: float(np.sum(line[lag:] * line[:-lag])) / (h - lag) for lag in range(10, 40)}
    pitch = max(scores, key=lambda k: scores[k])
    out = [crop]
    for i in range(1, frames):
        shift = round(pitch * i / frames)
        moved = np.roll(crop, shift, axis=0)
        both = gear & np.roll(gear, shift, axis=0)
        soft = ndimage.gaussian_filter(both.astype(np.float32), 0.8)[..., None]
        out.append(crop * (1 - soft) + moved * soft)
    return out


def lights_only(crop: np.ndarray) -> np.ndarray:
    """Just the glowing lamps and crystals of a building, with a soft bloom."""
    rgb = crop[..., :3] / 255
    hi, lo = rgb.max(-1), rgb.min(-1)
    r, g, b = rgb[..., 0], rgb[..., 1], rgb[..., 2]
    cyan = (b > 0.55) & (g > 0.5) & (r < 0.62) & (hi - lo > 0.32)
    violet = (b > 0.62) & (b - g > 0.3) & (r - g > 0.08)
    warm = (r > 0.8) & (g > 0.38) & (b < 0.42)
    mask = ndimage.binary_opening(cyan | violet | warm, iterations=1).astype(np.float32) * (crop[..., 3] / 255)
    bloom = ndimage.gaussian_filter(mask, 9) * 1.1
    alpha = np.clip(np.maximum(mask * 0.75, bloom), 0, 1)
    weight = ndimage.gaussian_filter(mask, 9)[..., None] + 1e-4
    spread = np.dstack([ndimage.gaussian_filter(rgb[..., c] * mask, 9) for c in range(3)]) / weight
    colour = rgb * mask[..., None] + spread * (1 - mask[..., None])
    return np.dstack([colour * 255, alpha * 255])


sheets: list[str] = []


def write(folder: str, name: str, image: Image.Image, meta: dict) -> None:
    out = ART / folder / f"{name}.png"
    out.parent.mkdir(parents=True, exist_ok=True)
    image.save(out, optimize=True)
    base = {"facings": 1, "frames": 1, "fps": 0}
    out.with_suffix(".json").write_text(json.dumps({**base, **meta, "image": out.name}, indent=2) + "\n")
    sheets.append(f"{folder}/{name}")


# ── the roster ────────────────────────────────────────────────────────────────
# name: source, hull box, hull centre-line mount, turret box, turret pivot,
#       hull length in game px, treads?
TURRETED = {
    "medium_tank": ("medium_tank_parts", (0, 0, .56, 1), (.330, .453), (.56, 0, 1, 1), (.737, .520), 42, True),
    "assault_tank": ("assault_tank_parts", (0, 0, .55, 1), (.320, .433), (.55, 0, 1, 1), (.726, .510), 50, True),
    "super_heavy_tank": ("super_heavy_tank_parts", (0, 0, .50, 1), (.275, .410), (.51, 0, 1, 1), (.746, .512), 58, True),
    "scout_vehicle": ("scout_vehicle_parts", (0, 0, .55, 1), (.320, .530), (.55, 0, 1, 1), (.717, .560), 42, True),
    "vehicle": ("vehicle_parts", (0, 0, .58, 1), (.345, .476), (.58, 0, 1, 1), (.720, .550), 42, True),
    "longbow": ("longbow_parts", (0, 0, .50, 1), (.283, .710), (.50, 0, 1, 1), (.711, .710), 50, True),
    "howitzer": ("howitzer_parts", (0, 0, .52, 1), (.300, .618), (.52, 0, 1, 1), (.711, .650), 50, True),
    "transport_apc": ("transport_apc_parts", (0, 0, .58, 1), (.357, .570), (.58, 0, 1, 1), (.700, .516), 50, True),
    "tempest": ("tempest_parts", (0, 0, .52, 1), (.289, .480), (.52, 0, 1, 1), (.717, .540), 52, False),
}
# name: source, box, length in game px, treads?, rotors as (x, y, radius) fractions
SINGLE = {
    "gunship": ("gunship", (0, 0, 1, 1), 58, False, [(.206, .553, .058), (.785, .553, .058)]),
    "defense_drone": ("defense_drone", (0, 0, 1, 1), 34, False, [(.326, .380, .052), (.670, .380, .052), (.326, .656, .052), (.670, .656, .052)]),
    "repair_truck": ("repair_truck", (0, 0, 1, 1), 46, True, []),
    "skimmer_apc": ("skimmer_apc", (0, 0, 1, 1), 48, False, []),
    "mcv": ("mcv", (0, 0, 1, 1), 60, True, []),
    "razor": ("razor", (0, 0, 1, 1), 38, False, []),
    "infantry": ("infantry_walk", (0, 0, .27, 1), 24, False, []),
    "rocket_trooper": ("infantry_set", (0, 0, .25, 1), 24, False, []),
    "laser_trooper": ("infantry_set", (.25, 0, .5, 1), 24, False, []),
    "engineer": ("infantry_set", (.5, 0, .75, 1), 21, False, []),
    "commando": ("infantry_set", (.75, 0, 1, 1), 25, False, []),
    "warden": ("warden", (0, 0, 1, 1), 34, False, []),
}
# One paint only: named characters and wildlife.
UNIQUE = {
    ("vane", "enemy"): ("vane", 36),
    ("ghostwalker", "enemy"): ("ghostwalker", 33),
    ("riftmaw", "neutral"): ("riftmaw", 78),
}
# name: source, box, width in game px, where the ground contact centre sits (fraction of height)
BUILDINGS = {
    "refinery": ("refinery", (0, 0, 1, 1), 88, .60),
    "barracks_elite": ("barracks_elite", (0, 0, 1, 1), 82, .58),
    "armor_upgrade_center": ("armor_upgrade_center", (0, 0, 1, 1), 46, .62),
    "processing_plant": ("processing_plant", (0, 0, 1, 1), 50, .62),
    "bunker": ("bunker", (0, 0, 1, 1), 46, .56),
    "infirmary": ("infirmary", (0, 0, 1, 1), 46, .56),
    "machine_shop": ("machine_shop", (0, 0, 1, 1), 48, .60),
    "radar": ("radar", (0, 0, 1, 1), 44, .66),
    "skypad": ("skypad", (0, 0, 1, 1), 54, .60),
    "resonance_device": ("resonance_device", (0, 0, 1, 1), 70, .66),
    "gate": ("walls", (.60, 0, 1, 1), 44, .55),
    "heavy_gate": ("walls", (.60, 0, 1, 1), 50, .55),
    "wall": ("walls", (0, 0, .2, 1), 21, .55),
}
NEUTRAL_BUILDINGS = {
    "derrick": ("neutrals", (0, 0, .5, .5), 44, .72),
    "relay": ("neutrals", (.5, 0, 1, .5), 40, .72),
    "wreck": ("neutrals", (0, .5, .5, 1), 58, .55),
    "generic_structure": ("neutrals", (.5, .5, 1, 1), 40, .58),
}
# Gun emplacements: a base that stays put and a head that tracks targets.
EMPLACEMENTS = {
    "defense_turret": ((0, 0, .5, .5), (.320, .238), (.5, 0, 1, .5), (.720, .345), 42),
    "aa_turret": ((0, .5, .5, 1), (.320, .655), (.5, .5, 1, 1), (.7235, .70), 40),
}


def square_side(*crops: np.ndarray) -> int:
    return int(max(max(c.shape[:2]) for c in crops) * 1.06) // 2 * 2 + 2


def moving_parts(folder: str, name: str, state: str, img, box, pivot, side, per_px, frame, extra, paints=PAINTS, treads=False, as_drawn=False):
    """Write one rotating part. `pivot` is in source fractions; None = centre of the crop.
    `as_drawn` keeps the source colours instead of repainting them for the faction."""
    crop, ox, oy = part(img, *box)
    h, w = img.shape[:2]
    ch, cw = crop.shape[:2]
    side = side or square_side(crop)
    left, top = ox - (side - cw) // 2, oy - (side - ch) // 2
    scale = frame / side
    px, py = (pivot[0] * w - left, pivot[1] * h - top) if pivot else (side / 2, side / 2)
    frames = rolled_treads(crop, 3) if treads else [crop]
    meta = {"frames": len(frames), "fps": 14 if treads else 0, "rotateFrom": "north",
            "inGameWidthPx": round(side * per_px, 2), "pivotX": round(px * scale, 1), "pivotY": round(py * scale, 1),
            **extra(left, top, scale, w, h, side)}
    for paint in paints:
        write(folder, f"{name}__{paint}__{state}", strip([framed(f if as_drawn else repaint(f, paint), side, frame) for f in frames]), meta)
    return crop


def cut_units() -> None:
    for name, (src, hull_box, mount, gun_box, gun_pivot, length, treads) in TURRETED.items():
        img = load_keyed(src)
        hull, *_ = part(img, *hull_box)
        per_px = length / hull.shape[0]
        def mounts(left, top, scale, w, h, _side, mount=mount):
            return {"mountX": round((mount[0] * w - left) * scale, 1), "mountY": round((mount[1] * h - top) * scale, 1)}
        moving_parts("units", name, "move", img, hull_box, None, None, per_px, 176, mounts, treads=treads)
        moving_parts("units", name, "turret", img, gun_box, gun_pivot, None, per_px, 160, lambda *_: {})
    for name, (src, box, length, treads, rotors) in SINGLE.items():
        img = load_keyed(src)
        crop, *_ = part(img, *box)
        def spin(left, top, scale, w, h, _side, rotors=rotors):
            if not rotors:
                return {}
            return {"rotors": [[round((x * w - left) * scale, 1), round((y * h - top) * scale, 1), round(r * w * scale, 1)] for x, y, r in rotors]}
        frame = 112 if length < 30 else 176
        paints = ("player",) if name == "warden" else PAINTS
        moving_parts("units", name, "move", img, box, None, None, length / crop.shape[0], frame, spin, paints, treads)
    for (name, paint), (src, length) in UNIQUE.items():
        img = load_keyed(src)
        crop, *_ = part(img, 0, 0, 1, 1)
        moving_parts("units", name, "move", img, (0, 0, 1, 1), None, None, length / crop.shape[0], 224 if length > 60 else 144,
                     lambda *_: {}, (paint,), as_drawn=True)


def cut_buildings() -> None:
    jobs = [(n, *spec, PAINTS) for n, spec in BUILDINGS.items()] + [(n, *spec, ("neutral",)) for n, spec in NEUTRAL_BUILDINGS.items()]
    for name, src, box, width, contact, paints in jobs:
        img = load_keyed(src)
        crop, *_ = part(img, *box)
        ch, cw = crop.shape[:2]
        side = square_side(crop)
        frame = 256 if width > 60 else 176 if width > 24 else 112
        # Neutral hulks have no power, and their rust would read as lamplight.
        lit = "neutral" not in paints and name != "wall"
        meta = {"frames": 2 if lit else 1, "glow": lit, "inGameWidthPx": round(side * width / cw, 2),
                "pivotX": frame / 2, "pivotY": round(((side - ch) / 2 + ch * contact) / side * frame, 1)}
        if not lit:
            del meta["glow"]
        for paint in paints:
            painted = repaint(crop, "player" if paint == "neutral" else paint)
            frames = [framed(painted, side, frame)]
            if lit:
                # Find the lamps on the blue master, where they are unambiguous.
                glow = lights_only(crop)
                frames.append(framed(np.dstack([repaint(glow, paint)[..., :3], glow[..., 3]]), side, frame))
            write("buildings", f"{name}__{paint}__idle", strip(frames), meta)
    img = load_keyed("walls")
    crop, *_ = part(img, .22, 0, .60, 1)
    # The span between two wall posts, centre to centre: exactly one tile wide.
    crop = crop[:, int(crop.shape[1] * .06):int(crop.shape[1] * .94)]
    for paint in PAINTS:
        span = to_image(repaint(crop, paint))
        span = span.resize((128, round(128 * span.height / span.width * 1.45)), Image.Resampling.LANCZOS)
        write("buildings", f"wall__{paint}__link", span, {"inGameWidthPx": 32, "pivotX": 0, "pivotY": round(span.height * .55, 1)})
    img = load_keyed("defenses_parts")
    for name, (base_box, mount, gun_box, gun_pivot, width) in EMPLACEMENTS.items():
        base, *_ = part(img, *base_box)
        per_px = width / base.shape[1]
        def mounts(left, top, scale, w, h, _side, mount=mount):
            return {"mountX": round((mount[0] * w - left) * scale, 1), "mountY": round((mount[1] * h - top) * scale, 1)}
        moving_parts("buildings", name, "idle", img, base_box, None, None, per_px, 176, mounts)
        moving_parts("buildings", name, "turret", img, gun_box, gun_pivot, None, per_px * 1.1, 160, lambda *_: {})
        for paint in PAINTS:
            sidecar = ART / "buildings" / f"{name}__{paint}__idle.json"
            meta = json.loads(sidecar.read_text())
            del meta["rotateFrom"]
            sidecar.write_text(json.dumps(meta, indent=2) + "\n")


def repaint_kept() -> None:
    """Older painted strips that already match: give Shardborn the ones it was missing."""
    for folder, name, state in [("buildings", n, "idle") for n in ("construction_yard", "war_factory", "power_node", "tech_lab", "ion_cannon", "barracks")]:
        src = ART / folder / f"{name}__player__{state}.png"
        a = np.asarray(Image.open(src).convert("RGBA"), dtype=np.float32)
        out = np.asarray(Image.fromarray(np.clip(repaint(a, "shardborn"), 0, 255).astype(np.uint8), "RGBA"))
        Image.fromarray(out, "RGBA").save(ART / folder / f"{name}__shardborn__{state}.png", optimize=True)
        meta = json.loads(src.with_suffix(".json").read_text())
        meta["image"] = f"{name}__shardborn__{state}.png"
        (ART / folder / f"{name}__shardborn__{state}.json").write_text(json.dumps(meta, indent=2) + "\n")


# ── ground, props, crystals, effects ──────────────────────────────────────────
def seamless(name: str, size: int) -> Image.Image:
    """Cross-fade a texture over its own wrap so the repeat has no seam."""
    a = np.asarray(Image.open(SRC / f"{name}.jpg").convert("RGB"), dtype=np.float32)
    # Flatten slow brightness drift first: that is what makes a repeat visible.
    low = np.dstack([ndimage.gaussian_filter(a[..., c], 90, mode="wrap") for c in range(3)])
    a = a - (low - low.mean((0, 1))) * 0.85
    n = a.shape[0]
    m = n // 6
    keep = n - m
    out = a[:keep, :keep].copy()
    ramp = np.linspace(0, 1, m)
    ramp = (ramp * ramp * (3 - 2 * ramp))[:, None, None]
    out[:m] = a[:m, :keep] * ramp + a[keep:, :keep] * (1 - ramp)
    left = a[:, keep:][:keep].copy()
    left[:m] = a[:m, keep:] * ramp + a[keep:, keep:] * (1 - ramp)
    across = ramp.transpose(1, 0, 2)
    out[:, :m] = out[:, :m] * across + left * (1 - across)
    return Image.fromarray(np.clip(out, 0, 255).astype(np.uint8)).resize((size, size), Image.Resampling.LANCZOS)


def cut_ground() -> None:
    out = ART / "terrain"
    for old in out.glob("*"):
        old.unlink()
    for name in ("sand", "rock", "dune", "cliff"):
        seamless(f"tex_{name}", 512).save(out / f"ground__{name}.png", optimize=True)
    # The paving source is already a 4x4 plate grid; one plate covers one tile.
    Image.open(SRC / "tex_slab.jpg").convert("RGB").resize((512, 512), Image.Resampling.LANCZOS).save(out / "ground__slab.png", optimize=True)

    def atlas(src: str, cols: int, rows: int, cell: int, name: str, keep=None) -> None:
        img = load_keyed(src)
        cells = [(c, r) for r in range(rows) for c in range(cols)]
        cells = [x for i, x in enumerate(cells) if keep is None or i in keep]
        crops = [part(img, c / cols, r / rows, (c + 1) / cols, (r + 1) / rows)[0] for c, r in cells]
        per_row = min(4, len(crops)) if cols != 3 else 3
        sheet = Image.new("RGBA", (cell * per_row, cell * -(-len(crops) // per_row)))
        biggest = square_side(*crops)
        for i, crop in enumerate(crops):
            sheet.paste(framed(crop, biggest, cell), ((i % per_row) * cell, (i // per_row) * cell))
        sheet.save(out / f"{name}.png", optimize=True)

    atlas("crystals", 3, 3, 144, "atlas__crystals")
    atlas("props", 4, 3, 112, "atlas__props")
    atlas("decals", 3, 2, 160, "atlas__decals")

    # Fire on black becomes fire on alpha, so it can be drawn additively without a box.
    a = np.asarray(Image.open(SRC / "fx_explosion.jpg").convert("RGB"), dtype=np.float32)
    n = a.shape[0] // 4
    sheet = Image.new("RGBA", (4 * 128, 3 * 128))
    for i in range(12):
        cell = a[(i // 4) * n:(i // 4 + 1) * n, (i % 4) * n:(i % 4 + 1) * n]
        peak = np.clip(cell.max(-1) - 14, 0, None) / 241
        colour = np.clip(cell / np.maximum(cell.max(-1), 1)[..., None], 0, 1) * 255
        frame = Image.fromarray(np.dstack([colour, np.clip(peak * 1.15, 0, 1) * 255]).astype(np.uint8), "RGBA")
        sheet.paste(frame.convert("RGBa").resize((128, 128), Image.Resampling.LANCZOS).convert("RGBA"), ((i % 4) * 128, (i // 4) * 128))
    sheet.save(out / "atlas__explosion.png", optimize=True)


# Older painted sheets that stay: they already match the new style.
KEPT = [f"buildings/{n}__{p}__idle" for n in ("construction_yard", "war_factory", "power_node", "tech_lab", "ion_cannon", "barracks") for p in PAINTS] \
    + ["buildings/construction_yard__neutral__idle"] \
    + [f"units/harvester__{p}__{s}" for p in PAINTS for s in ("move", "drive")]


def main() -> None:
    cut_units()
    cut_buildings()
    repaint_kept()
    cut_ground()
    wanted = sorted(set(sheets) | set(KEPT))
    for folder in ("units", "buildings"):
        for f in (ART / folder).iterdir():
            if f"{folder}/{f.name.split('.')[0]}" not in wanted:
                f.unlink()
    manifest = json.loads((ART / "manifest.json").read_text())
    manifest["sheets"] = wanted
    (ART / "manifest.json").write_text(json.dumps(manifest, indent=2) + "\n")
    print(f"{len(wanted)} sheets")


if __name__ == "__main__":
    main()
