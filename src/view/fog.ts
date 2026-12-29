// ── View: fog of war ──────────────────────────────────────────────────────────
// The sim answers "is this tile visible" per tile. Drawn literally that is a
// staircase, so the field here is finer than the map: every sample looks up the tile
// grid through a fixed noise warp, and the grid itself eases toward the sim's answer.
// Sight then opens like a clearing instead of snapping square by square.
import type { Camera } from '../sim/coords.js';
import { TILE_SIZE_PX, TILE_SUBUNITS } from '../sim/coords.js';
import { wobble } from './noise.js';

export interface FogSets { visible: ReadonlySet<string>; explored: ReadonlySet<string> }

const FINE = 4;
/** Drawn in squares of this many tiles, so open ground costs nothing. */
const BLOCK = 4;
const HIDDEN = 1, REMEMBERED = 0.6;
/** Fraction of the remaining gap closed per 60 Hz tick. */
const EASE = 0.11;

export interface Fog {
  /** Re-read the sim when its tick moved, then ease toward it. */
  update(fog: FogSets, simTick: number, ticks: number): void;
  draw(ctx: CanvasRenderingContext2D, camera: Camera): void;
  /** True when every tile in the range is still unexplored black. */
  solid(tx0: number, ty0: number, tx1: number, ty1: number): boolean;
  /** One pixel per tile, unsmoothed: the radar's version. */
  radar(): HTMLCanvasElement;
}

/** The darkness a tile settles at. Pure. */
export function fogTarget(visible: boolean, explored: boolean): number {
  return visible ? 0 : explored ? REMEMBERED : HIDDEN;
}

export function makeFog(mapWidth: number, mapHeight: number): Fog {
  const n = mapWidth * mapHeight;
  const keys: string[] = new Array<string>(n);
  for (let ty = 0; ty < mapHeight; ty++) for (let tx = 0; tx < mapWidth; tx++) keys[ty * mapWidth + tx] = `${tx},${ty}`;
  const target = new Float32Array(n).fill(1);
  const level = new Float32Array(n).fill(1);
  let readTick = -1;
  let settled = false;

  const make = (w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D, ImageData] => {
    const cv = document.createElement('canvas');
    cv.width = w; cv.height = h;
    const c = cv.getContext('2d') as CanvasRenderingContext2D;
    const img = c.createImageData(w, h);
    for (let i = 0; i < img.data.length; i += 4) { img.data[i] = 7; img.data[i + 1] = 8; img.data[i + 2] = 14; }
    return [cv, c, img];
  };
  const cols = Math.ceil(mapWidth / BLOCK), rows = Math.ceil(mapHeight / BLOCK);
  /** Per block: the least and most darkness in it, 0..255. */
  const least = new Uint8Array(cols * rows).fill(255), most = new Uint8Array(cols * rows).fill(255);
  const fw = mapWidth * FINE, fh = mapHeight * FINE;
  const [fine, fc, fineImg] = make(fw, fh);
  const [coarse, cc, coarseImg] = make(mapWidth, mapHeight);

  // Where each fine sample reads the tile grid. The warp never changes, so the four
  // neighbours and their weights are worked out once.
  const at = new Int32Array(fw * fh * 4);
  const weight = new Float32Array(fw * fh * 4);
  for (let y = 0; y < fh; y++) {
    for (let x = 0; x < fw; x++) {
      const px = (x + 0.5) / FINE, py = (y + 0.5) / FINE;
      const gx = px - 0.5 + wobble(px * 1.2, py * 1.2, 51) * 0.6, gy = py - 0.5 + wobble(px * 1.2, py * 1.2, 57) * 0.6;
      const x0 = Math.floor(gx), y0 = Math.floor(gy), u = gx - x0, v = gy - y0;
      const i = (y * fw + x) * 4;
      for (let k = 0; k < 4; k++) {
        const cx = Math.max(0, Math.min(mapWidth - 1, x0 + (k & 1))), cy = Math.max(0, Math.min(mapHeight - 1, y0 + (k >> 1)));
        at[i + k] = cy * mapWidth + cx;
        weight[i + k] = ((k & 1) ? u : 1 - u) * ((k >> 1) ? v : 1 - v);
      }
    }
  }

  function paint(): void {
    const d = fineImg.data;
    least.fill(255); most.fill(0);
    let i = 0;
    for (let y = 0; y < fh; y++) {
      const row = Math.floor(y / (FINE * BLOCK)) * cols;
      for (let x = 0; x < fw; x++, i += 4) {
        const a = (level[at[i]!]! * weight[i]! + level[at[i + 1]!]! * weight[i + 1]!
          + level[at[i + 2]!]! * weight[i + 2]! + level[at[i + 3]!]! * weight[i + 3]!) * 255 + 0.5 | 0;
        d[i + 3] = a;
        const b = row + Math.floor(x / (FINE * BLOCK));
        if (a < least[b]!) least[b] = a;
        if (a > most[b]!) most[b] = a;
      }
    }
    fc.putImageData(fineImg, 0, 0);
    for (let i = 0; i < n; i++) coarseImg.data[i * 4 + 3] = target[i]! * 255;
    cc.putImageData(coarseImg, 0, 0);
  }

  return {
    update(fog, simTick, ticks) {
      if (simTick !== readTick) {
        for (let i = 0; i < n; i++) {
          const key = keys[i]!;
          const next = fogTarget(fog.visible.has(key), fog.explored.has(key));
          if (target[i] !== next) { target[i] = next; settled = false; }
        }
        // The opening view is simply there; only changes during play ease in.
        if (readTick < 0) level.set(target);
        readTick = simTick;
      }
      if (settled) return;
      const step = 1 - Math.pow(1 - EASE, Math.max(0, ticks));
      let moving = false;
      for (let i = 0; i < n; i++) {
        const gap = target[i]! - level[i]!;
        if (gap === 0) continue;
        if (Math.abs(gap) < 0.01) level[i] = target[i]!;
        else { level[i] = level[i]! + gap * step; moving = true; }
      }
      paint();
      settled = !moving;
    },
    draw(ctx, camera) {
      const base = ctx.getTransform();
      const k = TILE_SIZE_PX * camera.zoom;
      const left = (camera.x * TILE_SIZE_PX / TILE_SUBUNITS) * camera.zoom, top = (camera.y * TILE_SIZE_PX / TILE_SUBUNITS) * camera.zoom;
      // Block edges snap to whole device pixels. Two half-covered edges side by side
      // would let a bright hairline through.
      const edgeX = (c: number): number => Math.round(base.a * (Math.min(mapWidth, c * BLOCK) * k - left) + base.e);
      const edgeY = (r: number): number => Math.round(base.d * (Math.min(mapHeight, r * BLOCK) * k - top) + base.f);
      const { width, height } = ctx.canvas;
      ctx.save();
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.fillStyle = 'rgb(7,8,14)';
      for (let r = 0; r < rows; r++) {
        const y0 = edgeY(r), y1 = edgeY(r + 1);
        if (y1 <= 0 || y0 >= height) continue;
        for (let c = 0; c < cols; c++) {
          const b = r * cols + c;
          if (most[b] === 0) continue;
          const x0 = edgeX(c);
          if (x0 >= width) break;
          if (least[b] === 255) {
            // Solid black in one go, however many blocks it spans.
            while (c + 1 < cols && least[r * cols + c + 1] === 255) c++;
            const x1 = edgeX(c + 1);
            if (x1 > 0) ctx.fillRect(x0, y0, x1 - x0, y1 - y0);
            continue;
          }
          const x1 = edgeX(c + 1);
          if (x1 <= 0) continue;
          const px = c * BLOCK * FINE, py = r * BLOCK * FINE;
          ctx.drawImage(fine, px, py, Math.min(BLOCK * FINE, fw - px), Math.min(BLOCK * FINE, fh - py), x0, y0, x1 - x0, y1 - y0);
        }
      }
      ctx.restore();
    },
    solid(tx0, ty0, tx1, ty1) {
      const c0 = Math.max(0, Math.floor(tx0 / BLOCK)), c1 = Math.min(cols - 1, Math.floor((tx1 - 0.01) / BLOCK));
      const r0 = Math.max(0, Math.floor(ty0 / BLOCK)), r1 = Math.min(rows - 1, Math.floor((ty1 - 0.01) / BLOCK));
      for (let r = r0; r <= r1; r++) for (let c = c0; c <= c1; c++) if (least[r * cols + c]! < 255) return false;
      return true;
    },
    radar: () => coarse,
  };
}
