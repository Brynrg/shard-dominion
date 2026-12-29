// ── View: the ground ──────────────────────────────────────────────────────────
// The whole field is painted once into one canvas and blitted each frame. Terrain
// types are blended through noise-warped masks, so a rock shelf reads as a rock shelf
// and not as the squares it is stored in. The warp stays under half a tile: what looks
// impassable is impassable.
//
// Battle damage goes into that same canvas. Craters, scorch and tyre tracks are drawn
// once and then cost nothing, however long the fight has been going on.
import type { SimState } from '../sim/state.js';
import type { Camera } from '../sim/coords.js';
import { TILE_SIZE_PX, TILE_SUBUNITS, worldToScreen } from '../sim/coords.js';
import { tileHash, valueNoise, wobble } from './noise.js';

const S = TILE_SIZE_PX;
/** Mask samples per tile. */
const MASK = 10;
/** A ground texture repeats every this many tiles. */
const REPEAT = 8;
const CHUNK = 512;
/** Pieces overlap by this much, or hairline seams show between them when zoomed. */
const LAP = 4;

type Layer = { type: string; texture: string; wash: string; warp: number; raised: number };
// Painted in this order, each over the last. `wash` is a multiply tint that keeps the
// palette in the dusk family; `raised` is the apparent height in px.
const LAYERS: readonly Layer[] = [
  { type: 'DEEP_SAND', texture: 'dune', wash: '#a79db0', warp: 0.5, raised: 0 },
  { type: 'DUNE', texture: 'dune', wash: '#e0cfd2', warp: 0.5, raised: 0 },
  { type: 'SHARD', texture: 'sand', wash: '#c4aef0', warp: 0.55, raised: 0 },
  { type: 'ROCK', texture: 'rock', wash: '#dfdcea', warp: 0.42, raised: 2 },
  { type: 'IMPASSABLE', texture: 'cliff', wash: '#dadcea', warp: 0.26, raised: 7 },
];
/** The paintings are moodier than a battlefield can afford: units must stand out. */
const LIFT = 0.34;
const BASE_WASH = '#dcd2d8';

const TEXTURES = ['sand', 'rock', 'dune', 'cliff', 'slab'] as const;
const ATLASES = ['crystals', 'props', 'decals', 'explosion'] as const;
type AtlasName = (typeof ATLASES)[number];
/** Cell size and columns of each atlas; see scripts/art-gen/cut_sheets.py. */
export const ATLAS: Record<AtlasName, { cell: number; cols: number }> = {
  crystals: { cell: 144, cols: 3 }, props: { cell: 112, cols: 4 },
  decals: { cell: 160, cols: 3 }, explosion: { cell: 128, cols: 4 },
};

export type ScarKind = 'crater' | 'scorch' | 'rubble' | 'scrap' | 'track';

export interface Ground {
  load(baseUrl?: string): Promise<void>;
  atlas(name: AtlasName): HTMLImageElement | null;
  draw(ctx: CanvasRenderingContext2D, camera: Camera, viewW: number, viewH: number, hidden: (tx0: number, ty0: number, tx1: number, ty1: number) => boolean): void;
  /** Living crystal fields: they shrink as they are mined. */
  drawCrystals(ctx: CanvasRenderingContext2D, camera: Camera, viewW: number, viewH: number, tick: number, still: boolean): void;
  /** Poured concrete under a slab tile. */
  drawSlab(ctx: CanvasRenderingContext2D, camera: Camera, tx: number, ty: number): void;
  /** The levelled pad a structure stands on. `tiles` is its footprint side. */
  drawApron(ctx: CanvasRenderingContext2D, sx: number, sy: number, tiles: number, zoom: number): void;
  /** Mark the ground for good. Applied in batches by `settle`. */
  scar(kind: ScarKind, wx: number, wy: number, sizePx: number, angle: number, alpha: number): void;
  settle(dtMs: number): void;
  rebake(): void;
}

export interface GroundConfig {
  simState: SimState;
  mapWidth: number;
  mapHeight: number;
  lowFidelity: () => boolean;
}

function canvas(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const cv = document.createElement('canvas');
  cv.width = Math.max(1, Math.round(w)); cv.height = Math.max(1, Math.round(h));
  return [cv, cv.getContext('2d') as CanvasRenderingContext2D];
}

export function makeGround(cfg: GroundConfig): Ground {
  const { simState, mapWidth, mapHeight } = cfg;
  const textures = new Map<string, HTMLImageElement>();
  const atlases = new Map<AtlasName, HTMLImageElement>();
  // The painted field, cut into pieces: only the pieces in view are drawn, and a crater
  // rewrites one of them instead of a canvas up to 4096 px square.
  let pieces: { cv: HTMLCanvasElement; x: number; y: number; w: number; h: number }[] | null = null;
  let density = 1;

  // Everything that never changes about a crystal tile, worked out once.
  const crystals = [...simState.shardDensity.entries()].map(([key, initial]) => {
    const cut = key.indexOf(',');
    const tx = Number(key.slice(0, cut)), ty = Number(key.slice(cut + 1));
    return {
      key, initial, wx: (tx + 0.5) * TILE_SUBUNITS, wy: (ty + 0.5) * TILE_SUBUNITS,
      jx: (tileHash(tx, ty, 3) - 0.5) * 17, jy: (tileHash(tx, ty, 4) - 0.5) * 14,
      variant: Math.floor(tileHash(tx, ty, 5) * 3), size: 0.78 + tileHash(tx, ty, 6) * 0.52,
      phase: tileHash(tx, ty, 7) * 600,
    };
  }).sort((a, b) => a.wy - b.wy || a.wx - b.wx);

  function maskFor(type: string, warp: number): HTMLCanvasElement | null {
    const w = mapWidth * MASK, h = mapHeight * MASK;
    const field = new Float32Array(w * h);
    let any = false;
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const px = (x + 0.5) / MASK, py = (y + 0.5) / MASK;
        const tx = Math.floor(px + wobble(px, py, 11) * warp), ty = Math.floor(py + wobble(px, py, 23) * warp);
        const cx = Math.max(0, Math.min(mapWidth - 1, tx)), cy = Math.max(0, Math.min(mapHeight - 1, ty));
        if (simState.grid.terrainAt({ tx: cx, ty: cy }) === type) { field[y * w + x] = 255; any = true; }
      }
    }
    if (!any) return null;
    const [cv, c] = canvas(w, h);
    const img = c.createImageData(w, h);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        let sum = 0;
        for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
          sum += field[Math.max(0, Math.min(h - 1, y + dy)) * w + Math.max(0, Math.min(w - 1, x + dx))] ?? 0;
        }
        img.data[(y * w + x) * 4 + 3] = sum / 9;
      }
    }
    c.putImageData(img, 0, 0);
    return cv;
  }

  function fallbackTexture(name: string): string {
    return { sand: '#4b4650', rock: '#3a3c44', dune: '#5a4c50', cliff: '#1d2029', slab: '#4a4b4f' }[name] ?? '#444';
  }

  function bake(): HTMLCanvasElement {
    density = cfg.lowFidelity() ? 1 : Math.min(2, 4096 / (Math.max(mapWidth, mapHeight, 1) * S));
    const W = Math.round(mapWidth * S * density), H = Math.round(mapHeight * S * density);
    const [cv, c] = canvas(W, H);
    const [tmp, t] = canvas(Math.min(CHUNK, W), Math.min(CHUNK, H));
    const masks = LAYERS.map(l => maskFor(l.type, l.warp));

    const texture = (g: CanvasRenderingContext2D, name: string, x: number, y: number, w: number, h: number): void => {
      const img = textures.get(name);
      if (!img) { g.fillStyle = fallbackTexture(name); g.fillRect(0, 0, w, h); return; }
      const side = REPEAT * S * density;
      for (let ty = Math.floor(y / side); ty * side < y + h; ty++) {
        for (let tx = Math.floor(x / side); tx * side < x + w; tx++) g.drawImage(img, tx * side - x, ty * side - y, side + 0.5, side + 0.5);
      }
    };
    const wash = (g: CanvasRenderingContext2D, color: string, w: number, h: number): void => {
      g.globalCompositeOperation = 'multiply'; g.fillStyle = color; g.fillRect(0, 0, w, h);
      g.globalCompositeOperation = 'source-over';
    };

    for (let y = 0; y < H; y += CHUNK) {
      for (let x = 0; x < W; x += CHUNK) {
        const w = Math.min(CHUNK, W - x), h = Math.min(CHUNK, H - y);
        const stamp = (mask: HTMLCanvasElement, mode: GlobalCompositeOperation, dx = 0, dy = 0): void => {
          t.globalCompositeOperation = mode;
          t.drawImage(mask, -x + dx * density, -y + dy * density, W, H);
          t.globalCompositeOperation = 'source-over';
        };
        const fresh = (): void => { t.globalCompositeOperation = 'source-over'; t.clearRect(0, 0, tmp.width, tmp.height); };
        const lay = (alpha: number, mode: GlobalCompositeOperation = 'source-over'): void => {
          c.globalAlpha = alpha; c.globalCompositeOperation = mode;
          c.drawImage(tmp, 0, 0, w, h, x, y, w, h);
          c.globalAlpha = 1; c.globalCompositeOperation = 'source-over';
        };
        fresh();
        texture(t, 'sand', x, y, w, h);
        wash(t, BASE_WASH, w, h);
        lay(1); lay(LIFT, 'lighter');

        LAYERS.forEach((layer, i) => {
          const mask = masks[i];
          if (!mask) return;
          if (layer.raised) {
            // Shade thrown on the ground to the lower right, longer for taller rock.
            for (const [reach, alpha] of [[1, 0.3], [0.55, 0.34]] as const) {
              fresh();
              t.fillStyle = '#07060c'; t.fillRect(0, 0, w, h);
              stamp(mask, 'destination-in', layer.raised * reach, layer.raised * 1.15 * reach);
              lay(alpha);
            }
          }
          fresh();
          texture(t, layer.texture, x, y, w, h);
          wash(t, layer.wash, w, h);
          stamp(mask, 'destination-in');
          lay(layer.raised ? 1 : 0.94); lay(layer.raised > 4 ? LIFT * 0.5 : LIFT, 'lighter');
          if (layer.raised) {
            // A lit upper-left lip and a shaded lower-right face give the shelf a top.
            const lip = layer.raised > 4 ? 2.6 : 1.5;
            fresh();
            t.fillStyle = '#aeb9d6'; t.fillRect(0, 0, w, h);
            stamp(mask, 'destination-in'); stamp(mask, 'destination-out', lip, lip);
            lay(layer.raised > 4 ? 0.5 : 0.3, 'screen');
            fresh();
            t.fillStyle = '#04040a'; t.fillRect(0, 0, w, h);
            stamp(mask, 'destination-in'); stamp(mask, 'destination-out', -lip * 1.7, -lip * 1.7);
            lay(layer.raised > 4 ? 0.62 : 0.34);
          }
        });
      }
    }

    // Slow light and colour drift across the whole map, which also hides the repeat.
    const [drift, d] = canvas(mapWidth * 2, mapHeight * 2);
    const img = d.createImageData(drift.width, drift.height);
    for (let y = 0; y < drift.height; y++) {
      for (let x = 0; x < drift.width; x++) {
        const n = valueNoise(x / 9, y / 9, 41) * 0.65 + valueNoise(x / 3.4, y / 3.4, 42) * 0.35;
        const warm = valueNoise(x / 14, y / 14, 43);
        const v = 172 + n * 83, i = (y * drift.width + x) * 4;
        img.data[i] = v * (0.9 + warm * 0.12); img.data[i + 1] = v * 0.94; img.data[i + 2] = v * (1.06 - warm * 0.12); img.data[i + 3] = 255;
      }
    }
    d.putImageData(img, 0, 0);
    c.globalCompositeOperation = 'multiply';
    c.imageSmoothingQuality = 'high';
    c.drawImage(drift, 0, 0, W, H);
    c.globalCompositeOperation = 'source-over';

    c.save();
    c.scale(density, density);
    paintProps(c);
    c.restore();
    return cv;
  }

  function cut(): NonNullable<typeof pieces> {
    const whole = bake();
    const out: NonNullable<typeof pieces> = [];
    for (let y = 0; y < whole.height; y += CHUNK) {
      for (let x = 0; x < whole.width; x += CHUNK) {
        const w = Math.min(CHUNK + LAP, whole.width - x), h = Math.min(CHUNK + LAP, whole.height - y);
        const [cv, c] = canvas(w, h);
        c.drawImage(whole, x, y, w, h, 0, 0, w, h);
        out.push({ cv, x: x / density, y: y / density, w: w / density, h: h / density });
      }
    }
    // Hand the big canvas back now, not whenever the collector gets to it.
    whole.width = whole.height = 0;
    return out;
  }

  /** Boulders over the high ground, scrub and stones on the flats. */
  function paintProps(c: CanvasRenderingContext2D): void {
    const props = atlases.get('props');
    if (!props) return;
    const { cell, cols } = ATLAS.props;
    const put = (index: number, x: number, y: number, size: number, alpha = 1): void => {
      c.globalAlpha = 0.38 * alpha;
      c.fillStyle = '#06050b';
      c.beginPath(); c.ellipse(x + size * 0.1, y + size * 0.22, size * 0.4, size * 0.2, 0, 0, Math.PI * 2); c.fill();
      c.globalAlpha = alpha;
      c.drawImage(props, (index % cols) * cell, Math.floor(index / cols) * cell, cell, cell, x - size / 2, y - size / 2, size, size);
      c.globalAlpha = 1;
    };
    for (let ty = 0; ty < mapHeight; ty++) {
      for (let tx = 0; tx < mapWidth; tx++) {
        const type = simState.grid.terrainAt({ tx, ty });
        const roll = tileHash(tx, ty, 90), pick = tileHash(tx, ty, 91);
        const x = (tx + 0.3 + tileHash(tx, ty, 92) * 0.4) * S, y = (ty + 0.3 + tileHash(tx, ty, 93) * 0.4) * S;
        if (type === 'IMPASSABLE') {
          if (roll < 0.62) put(Math.floor(pick * 4), x, y, S * (0.95 + tileHash(tx, ty, 94) * 0.75));
        } else if (type === 'ROCK') {
          if (roll < 0.05) put(pick < 0.5 ? 10 : 11, x, y, S * 0.7, 0.85);
        } else if (type !== 'SHARD' && roll < 0.05) {
          // Kept low and small: scenery must never look like something to walk around.
          const index = pick < 0.2 ? 4 : pick < 0.38 ? 5 : pick < 0.44 ? 6 : pick < 0.62 ? 7 : pick < 0.66 ? 8 : pick < 0.9 ? 10 : 11;
          put(index, x, y, S * (index === 6 || index === 8 ? 1.05 : 0.62), 0.9);
        }
      }
    }
  }

  // ── Marks left by the war ─────────────────────────────────────────────────────
  interface Scar { kind: ScarKind; x: number; y: number; size: number; angle: number; alpha: number }
  const pending: Scar[] = [];
  let sinceSettle = 0;
  // A canvas written every frame has to be copied every frame before it can be drawn, so
  // marks land in batches.
  const SETTLE_MS = 260;
  // Ground only takes so much: without a limit a busy road or a siege ends up solid black.
  const TRACKS_MAX = 11, CRATERS_MAX = 3;
  const worn = new Uint8Array(mapWidth * mapHeight * 4), pitted = new Uint8Array(mapWidth * mapHeight * 4);

  function paintScar(c: CanvasRenderingContext2D, s: Scar): void {
    c.save();
    c.translate(s.x, s.y);
    c.rotate(s.angle);
    c.globalAlpha = s.alpha;
    if (s.kind === 'track') {
      c.fillStyle = '#0c0a10';
      for (const side of [-1, 1]) for (let i = 0; i < 3; i++) c.fillRect(-4 + i * 3, side * s.size * 0.5 - 2, 1.7, 4);
    } else if (s.kind === 'scorch') {
      const g = c.createRadialGradient(0, 0, 0, 0, 0, s.size / 2);
      g.addColorStop(0, 'rgba(6,5,8,0.85)'); g.addColorStop(0.55, 'rgba(9,7,10,0.5)'); g.addColorStop(1, 'rgba(9,7,10,0)');
      c.fillStyle = g;
      c.fillRect(-s.size / 2, -s.size / 2, s.size, s.size);
    } else {
      const sheet = atlases.get('decals');
      if (sheet) {
        const index = s.kind === 'crater' ? Math.floor(tileHash(s.x | 0, s.y | 0, 1) * 3) : s.kind === 'rubble' ? 4 : 5;
        const { cell, cols } = ATLAS.decals;
        c.drawImage(sheet, (index % cols) * cell, Math.floor(index / cols) * cell, cell, cell, -s.size / 2, -s.size / 2, s.size, s.size);
      }
    }
    c.restore();
  }

  // The pad under a building: worn paving with a broken edge, one per footprint size.
  const aprons = new Map<number, HTMLCanvasElement>();
  function apronFor(tiles: number): HTMLCanvasElement {
    const hit = aprons.get(tiles);
    if (hit) return hit;
    const side = Math.round((tiles + 0.7) * S * 2);
    const [cv, c] = canvas(side, side);
    const slab = textures.get('slab');
    if (slab) c.drawImage(slab, 0, 0, slab.width * (tiles + 0.7) / 4, slab.height * (tiles + 0.7) / 4, 0, 0, side, side);
    else { c.fillStyle = fallbackTexture('slab'); c.fillRect(0, 0, side, side); }
    c.fillStyle = 'rgba(46,40,54,0.2)'; c.fillRect(0, 0, side, side);
    const mask = c.getImageData(0, 0, side, side);
    const half = side / 2;
    for (let y = 0; y < side; y++) {
      for (let x = 0; x < side; x++) {
        // Distance to a rounded square, roughened.
        const qx = Math.max(0, Math.abs(x - half) - half * 0.62), qy = Math.max(0, Math.abs(y - half) - half * 0.62);
        const edge = half * 0.3 - Math.hypot(qx, qy) + (valueNoise(x / 7, y / 7, 71) - 0.5) * 11;
        mask.data[(y * side + x) * 4 + 3] = Math.max(0, Math.min(1, edge / 6)) * 235;
      }
    }
    c.putImageData(mask, 0, 0);
    if (slab) aprons.set(tiles, cv);
    return cv;
  }

  let aura: HTMLCanvasElement | null = null;
  function crystalAura(): HTMLCanvasElement {
    if (aura) return aura;
    const [cv, c] = canvas(64, 64);
    const g = c.createRadialGradient(32, 32, 0, 32, 32, 32);
    g.addColorStop(0, 'rgba(150,96,255,0.5)'); g.addColorStop(0.5, 'rgba(110,60,220,0.2)'); g.addColorStop(1, 'rgba(90,40,200,0)');
    c.fillStyle = g; c.fillRect(0, 0, 64, 64);
    aura = cv;
    return cv;
  }

  return {
    async load(baseUrl = 'art') {
      const get = (file: string): Promise<HTMLImageElement | null> => new Promise(resolve => {
        const img = new Image();
        img.onload = () => { img.decode().then(() => resolve(img), () => resolve(img)); };
        img.onerror = () => resolve(null);
        img.src = `${baseUrl}/terrain/${file}.webp`;
      });
      await Promise.all([
        ...TEXTURES.map(async n => { const img = await get(`ground__${n}`); if (img) textures.set(n, img); }),
        ...ATLASES.map(async n => { const img = await get(`atlas__${n}`); if (img) atlases.set(n, img); }),
      ]);
      pieces = null;
      aprons.clear();
    },
    atlas: name => atlases.get(name) ?? null,
    draw(ctx, camera, viewW, viewH, hidden) {
      if (!pieces) pieces = cut();
      const k = S / TILE_SUBUNITS, z = camera.zoom;
      const left = camera.x * k, top = camera.y * k, right = left + viewW / z, bottom = top + viewH / z;
      ctx.save();
      // transform(), not setTransform(): this composes with the stage scale and any shake.
      ctx.transform(z, 0, 0, z, -left * z, -top * z);
      for (const p of pieces) {
        if (p.x > right + 8 || p.y > bottom + 8 || p.x + p.w < left - 8 || p.y + p.h < top - 8) continue;
        if (hidden(p.x / S, p.y / S, (p.x + p.w) / S, (p.y + p.h) / S)) continue;
        ctx.drawImage(p.cv, p.x, p.y, p.w, p.h);
      }
      ctx.restore();
    },
    drawCrystals(ctx, camera, viewW, viewH, tick, still) {
      const sheet = atlases.get('crystals');
      if (!sheet) return;
      const { cell } = ATLAS.crystals;
      const z = camera.zoom, glow = crystalAura();
      for (const n of crystals) {
        const p = worldToScreen(n, camera);
        if (p.sx < -60 * z || p.sy < -60 * z || p.sx > viewW + 60 * z || p.sy > viewH + 60 * z) continue;
        const left = simState.shardDensity.get(n.key) ?? 0;
        const share = n.initial > 0 ? left / n.initial : 0;
        const row = left >= 420 || (share > 0.66 && left > 160) ? 0 : left > 90 ? 1 : 2;
        const size = S * 1.42 * n.size * z * (row === 2 ? 0.95 : 1);
        const x = p.sx + n.jx * z, y = p.sy + n.jy * z;
        if (left > 0) {
          const breath = still ? 0.6 : 0.6 + 0.28 * Math.sin((tick + n.phase) * 0.026);
          ctx.globalAlpha = breath * (row === 0 ? 1 : row === 1 ? 0.7 : 0.35);
          ctx.globalCompositeOperation = 'lighter';
          ctx.drawImage(glow, x - size * 0.72, y - size * 0.55, size * 1.44, size * 1.2);
          ctx.globalCompositeOperation = 'source-over';
          ctx.globalAlpha = 1;
        } else ctx.globalAlpha = 0.55;
        ctx.drawImage(sheet, n.variant * cell, Math.min(row, Math.floor(sheet.height / cell) - 1) * cell, cell, cell, x - size / 2, y - size * 0.62, size, size);
        ctx.globalAlpha = 1;
        // A facet catching the light, now and then.
        const wink = (tick + n.phase * 3) % 260;
        if (!still && left > 0 && row < 2 && wink < 22) {
          const a = Math.sin((wink / 22) * Math.PI), r = (3 + 5 * a) * z;
          const gx = x + (n.variant - 1) * 5 * z, gy = y - size * 0.24;
          ctx.globalCompositeOperation = 'lighter';
          ctx.fillStyle = `rgba(236,224,255,${(a * 0.95).toFixed(3)})`;
          ctx.fillRect(gx - r, gy - 0.6 * z, r * 2, 1.2 * z);
          ctx.fillRect(gx - 0.6 * z, gy - r, 1.2 * z, r * 2);
          ctx.globalCompositeOperation = 'source-over';
        }
      }
    },
    drawSlab(ctx, camera, tx, ty) {
      const p = worldToScreen({ wx: tx * TILE_SUBUNITS, wy: ty * TILE_SUBUNITS }, camera);
      const side = S * camera.zoom;
      const slab = textures.get('slab');
      if (!slab) { ctx.fillStyle = fallbackTexture('slab'); ctx.fillRect(p.sx, p.sy, side + 0.5, side + 0.5); return; }
      const cell = slab.width / 4;
      ctx.drawImage(slab, (((tx % 4) + 4) % 4) * cell, (((ty % 4) + 4) % 4) * cell, cell, cell, p.sx, p.sy, side + 0.5, side + 0.5);
    },
    drawApron(ctx, sx, sy, tiles, zoom) {
      const side = (tiles + 0.7) * S * zoom;
      ctx.drawImage(apronFor(tiles), sx - side / 2, sy - side / 2, side, side);
    },
    scar(kind, wx, wy, size, angle, alpha) {
      const x = wx * (S / TILE_SUBUNITS), y = wy * (S / TILE_SUBUNITS);
      const cell = Math.floor(y / S * 2) * mapWidth * 2 + Math.floor(x / S * 2);
      const tally = kind === 'track' ? worn : pitted;
      const used = tally[cell];
      if (used === undefined || used >= (kind === 'track' ? TRACKS_MAX : CRATERS_MAX) || pending.length > 400) return;
      tally[cell] = used + 1;
      pending.push({ kind, x, y, size, angle, alpha });
    },
    settle(dtMs) {
      sinceSettle += dtMs;
      if (sinceSettle < SETTLE_MS || !pending.length || !pieces) return;
      sinceSettle = 0;
      for (const p of pieces) {
        let c: CanvasRenderingContext2D | null = null;
        for (const s of pending) {
          const r = s.size * 0.75;
          if (s.x + r < p.x || s.y + r < p.y || s.x - r > p.x + p.w || s.y - r > p.y + p.h) continue;
          if (!c) { c = p.cv.getContext('2d') as CanvasRenderingContext2D; c.save(); c.setTransform(density, 0, 0, density, -p.x * density, -p.y * density); }
          paintScar(c, s);
        }
        c?.restore();
      }
      pending.length = 0;
    },
    rebake() { pieces = null; },
  };
}
