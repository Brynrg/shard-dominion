// Deterministic value noise for baked view art. Same map, same picture, every time.
/** Per-tile hash in [0,1). */
export function tileHash(tx: number, ty: number, salt: number): number {
  let h = (tx * 374761393 + ty * 668265263 + salt * 2246822519) >>> 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h = (h ^ (h >>> 16)) >>> 0;
  return h / 4294967296;
}

/** Smooth noise in [0,1) over a unit lattice. */
export function valueNoise(x: number, y: number, salt: number): number {
  const x0 = Math.floor(x), y0 = Math.floor(y);
  const fx = x - x0, fy = y - y0;
  const u = fx * fx * (3 - 2 * fx), v = fy * fy * (3 - 2 * fy);
  const a = tileHash(x0, y0, salt), b = tileHash(x0 + 1, y0, salt);
  const c = tileHash(x0, y0 + 1, salt), d = tileHash(x0 + 1, y0 + 1, salt);
  return (a + (b - a) * u) * (1 - v) + (c + (d - c) * u) * v;
}

/** Two octaves, centred on 0: enough to break up a straight tile edge. */
export function wobble(x: number, y: number, salt: number): number {
  return (valueNoise(x * 0.9, y * 0.9, salt) - 0.5) * 1.3 + (valueNoise(x * 2.7, y * 2.7, salt + 1) - 0.5) * 0.6;
}
