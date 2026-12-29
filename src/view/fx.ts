// ── View: battle effects ──────────────────────────────────────────────────────
// Everything that flashes, smokes, flies or falls. Purely cosmetic: the sim has already
// decided every hit by the time anything here appears, and nothing here is read back.
//
// Positions are in game px (32 to a tile). `z` is height above the ground, so debris can
// be thrown up and fall. Particles live in one fixed pool: a big fight allocates nothing.
import type { Camera } from '../sim/coords.js';
import { TILE_SIZE_PX, TILE_SUBUNITS } from '../sim/coords.js';
import { dampedTravel } from './motion.js';
import { valueNoise } from './noise.js';

const PX = TILE_SIZE_PX / TILE_SUBUNITS;
const TAU = Math.PI * 2;

type Kind = 'glow' | 'puff' | 'spark' | 'chip' | 'ring' | 'boom' | 'tracer' | 'beam' | 'rocket' | 'wave';
export type Tone = 'soot' | 'ash' | 'dust' | 'steam' | 'violet';

interface Particle {
  kind: Kind; ground: boolean;
  x: number; y: number; z: number;
  vx: number; vy: number; vz: number;
  drag: number; gravity: number;
  life: number; max: number; delay: number;
  size: number; grow: number; alpha: number;
  angle: number; spin: number;
  hue: string; tone: Tone;
  /** Far end of a tracer, beam or rocket flight. */
  tx: number; ty: number;
  /** What happens where a rocket lands. */
  onHit: ImpactKind | null;
}

export type ImpactKind = 'bullet' | 'laser' | 'shell' | 'siege' | 'rocket' | 'plasma' | 'charge';
export type DeathKind = 'infantry' | 'vehicle' | 'aircraft' | 'building' | 'hero';

export interface ShotStyle {
  style: 'tracer' | 'laser' | 'rocket' | 'cannon' | 'flame' | 'sonic' | 'repair' | 'charge';
  hue: string;
  /** Rounds in one trigger pull, ticks between them, and how far apart the barrels sit. */
  count: number; gap: number; barrels: number;
  size: number;
}
const SHOTS: Record<string, ShotStyle> = {
  rifle:             { style: 'tracer', hue: '#ffd98a', count: 3, gap: 4, barrels: 0, size: 1 },
  scout_gun:         { style: 'tracer', hue: '#ffe0a0', count: 4, gap: 3, barrels: 2.5, size: 1.1 },
  raider_cannon:     { style: 'tracer', hue: '#ffc06a', count: 3, gap: 4, barrels: 1.5, size: 1.4 },
  defense_gun:       { style: 'tracer', hue: '#ffe7b0', count: 4, gap: 3, barrels: 3, size: 1.4 },
  laser_rifle:       { style: 'laser', hue: '#ff4d5e', count: 1, gap: 0, barrels: 0, size: 1.3 },
  twin_laser:        { style: 'laser', hue: '#5cf2c8', count: 2, gap: 5, barrels: 4, size: 1.6 },
  inf_rocket:        { style: 'rocket', hue: '#ffb45c', count: 1, gap: 0, barrels: 0, size: 1 },
  quad_missile:      { style: 'rocket', hue: '#ffb45c', count: 4, gap: 4, barrels: 7, size: 0.95 },
  aa_missile:        { style: 'rocket', hue: '#ffd08a', count: 2, gap: 5, barrels: 5, size: 1.1 },
  homing_missile:    { style: 'rocket', hue: '#ff9c4a', count: 2, gap: 6, barrels: 6, size: 1.35 },
  plasma_charge:     { style: 'rocket', hue: '#7dffcf', count: 1, gap: 0, barrels: 0, size: 1.3 },
  tank_shell_v:      { style: 'cannon', hue: '#ffc873', count: 1, gap: 0, barrels: 0, size: 1 },
  tank_shell_f:      { style: 'cannon', hue: '#ffb45c', count: 1, gap: 0, barrels: 0, size: 1.05 },
  tank_shell_p:      { style: 'cannon', hue: '#b7ffd8', count: 1, gap: 0, barrels: 0, size: 1 },
  behemoth_gun:      { style: 'cannon', hue: '#ffc873', count: 1, gap: 0, barrels: 6, size: 1.45 },
  siege_cannon:      { style: 'cannon', hue: '#ffcf8a', count: 1, gap: 0, barrels: 0, size: 1.4 },
  howitzer:          { style: 'cannon', hue: '#ffcf8a', count: 1, gap: 0, barrels: 0, size: 1.6 },
  resonance:         { style: 'sonic', hue: '#9fe9ff', count: 3, gap: 5, barrels: 0, size: 1 },
  repair_beam:       { style: 'repair', hue: '#7dffb0', count: 1, gap: 0, barrels: 0, size: 1 },
  flame:             { style: 'flame', hue: '#ff9a3c', count: 1, gap: 0, barrels: 0, size: 1 },
  demolition_charge: { style: 'charge', hue: '#ffb45c', count: 1, gap: 0, barrels: 0, size: 1 },
};
const BY_TYPE: Record<string, string> = {
  BULLET: 'rifle', ROCKET: 'inf_rocket', SHELL: 'tank_shell_v', SIEGE: 'siege_cannon',
  SONIC: 'resonance', FLAME: 'flame', EXPLOSIVE: 'demolition_charge',
};
export function shotStyle(weaponId: string | null | undefined, type: string | undefined): ShotStyle {
  return SHOTS[weaponId ?? ''] ?? SHOTS[BY_TYPE[type ?? ''] ?? 'rifle']!;
}

export interface Fx {
  /** A weapon going off: muzzle to target, in world units. `aloft` lifts both ends. */
  fire(shot: ShotStyle, wx: number, wy: number, angle: number, target: { wx: number; wy: number } | null, lift: number, targetLift: number): void;
  impact(kind: ImpactKind, wx: number, wy: number, lift?: number): void;
  /** `size` is the sprite's width in game px. */
  destroy(kind: DeathKind, wx: number, wy: number, size: number, lift: number): void;
  /** One breath of smoke, and flame when it is bad. */
  smoulder(wx: number, wy: number, spread: number, fire: boolean): void;
  /** Kicked up behind a moving vehicle. */
  dust(wx: number, wy: number, angle: number, size: number): void;
  exhaust(wx: number, wy: number, tone: Tone, size: number, alpha: number): void;
  weldSparks(wx: number, wy: number): void;
  shards(wx: number, wy: number): void;
  /** A building landing: a ring of dust pushed out from under it. */
  settle(wx: number, wy: number, size: number): void;
  /** Smoke trail for a shell in flight. */
  trail(wx: number, wy: number, z: number, hot: boolean): void;
  step(ticks: number): void;
  drawGround(ctx: CanvasRenderingContext2D, camera: Camera, w: number, h: number): void;
  drawAir(ctx: CanvasRenderingContext2D, camera: Camera, w: number, h: number): void;
  drawGlow(ctx: CanvasRenderingContext2D, hue: string, sx: number, sy: number, r: number): void;
  setExplosionSheet(sheet: HTMLImageElement | null): void;
  count(): number;
}

export interface FxConfig { lowFidelity: () => boolean; reducedMotion: () => boolean; onShake: (amount: number, wx: number, wy: number) => void }

const CAPACITY = 900, CAPACITY_LOW = 320;
const BOOM_FRAMES = 12, BOOM_CELL = 128, BOOM_COLS = 4;

function sprite(size: number, paint: (c: CanvasRenderingContext2D, s: number) => void): HTMLCanvasElement {
  const cv = document.createElement('canvas');
  cv.width = cv.height = size;
  paint(cv.getContext('2d') as CanvasRenderingContext2D, size);
  return cv;
}

const TONES: Record<Tone, readonly [number, number, number]> = {
  soot: [38, 34, 42], ash: [104, 98, 108], dust: [138, 118, 112], steam: [196, 200, 214], violet: [150, 104, 220],
};

export function makeFx(cfg: FxConfig): Fx {
  const pool: Particle[] = [];
  let live = 0;
  let boomSheet: HTMLImageElement | null = null;
  const rnd = Math.random;
  const spread = (n: number): number => (rnd() - 0.5) * 2 * n;

  function add(kind: Kind, x: number, y: number, life: number, size: number): Particle {
    const cap = cfg.lowFidelity() ? CAPACITY_LOW : CAPACITY;
    // Full: take over a slot at random, so an old puff goes and not the newest blast.
    const slot = live < cap ? live++ : Math.floor(rnd() * cap);
    let p = pool[slot];
    if (!p) {
      p = { kind, ground: false, x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, drag: 1, gravity: 0, life: 0, max: 0, delay: 0,
        size: 0, grow: 0, alpha: 1, angle: 0, spin: 0, hue: '#fff', tone: 'ash', tx: 0, ty: 0, onHit: null };
      pool[slot] = p;
    }
    p.kind = kind; p.ground = false;
    p.x = x; p.y = y; p.z = 0; p.vx = p.vy = p.vz = 0;
    p.drag = 1; p.gravity = 0; p.life = p.max = life; p.delay = 0;
    p.size = size; p.grow = 0; p.alpha = 1; p.angle = 0; p.spin = 0;
    p.hue = '#ffffff'; p.tone = 'ash'; p.tx = x; p.ty = y; p.onHit = null;
    return p;
  }

  // ── Baked sprites ───────────────────────────────────────────────────────────
  const glows = new Map<string, HTMLCanvasElement>();
  function glow(hue: string): HTMLCanvasElement {
    let cv = glows.get(hue);
    if (!cv) {
      cv = sprite(64, (c, s) => {
        const g = c.createRadialGradient(s / 2, s / 2, 0, s / 2, s / 2, s / 2);
        g.addColorStop(0, '#fffaf0'); g.addColorStop(0.18, hue); g.addColorStop(0.5, `${hue}55`); g.addColorStop(1, `${hue}00`);
        c.fillStyle = g; c.fillRect(0, 0, s, s);
      });
      glows.set(hue, cv);
    }
    return cv;
  }
  const puffs = new Map<string, HTMLCanvasElement>();
  function puff(tone: Tone, variant: number): HTMLCanvasElement {
    const key = `${tone}${variant}`;
    let cv = puffs.get(key);
    if (!cv) {
      const [r, g, b] = TONES[tone];
      cv = sprite(64, (c, s) => {
        const img = c.createImageData(s, s);
        for (let y = 0; y < s; y++) {
          for (let x = 0; x < s; x++) {
            const d = Math.hypot(x - s / 2 + 0.5, y - s / 2 + 0.5) / (s / 2);
            const n = valueNoise(x / 11, y / 11, 300 + variant * 7) * 0.65 + valueNoise(x / 5, y / 5, 301 + variant * 7) * 0.35;
            const a = Math.max(0, Math.min(1, (1 - d) * 1.9 - (1 - n) * 0.95));
            // Lit from the upper left like everything else.
            const light = 0.82 + (1 - (x + y) / (2 * s)) * 0.5 + (n - 0.5) * 0.3;
            const i = (y * s + x) * 4;
            img.data[i] = r * light; img.data[i + 1] = g * light; img.data[i + 2] = b * light; img.data[i + 3] = a * 235;
          }
        }
        c.putImageData(img, 0, 0);
      });
      puffs.set(key, cv);
    }
    return cv;
  }
  let ringSprite: HTMLCanvasElement | null = null;
  const ring = (): HTMLCanvasElement => ringSprite ??= sprite(128, (c, s) => {
    const g = c.createRadialGradient(s / 2, s / 2, s * 0.3, s / 2, s / 2, s / 2);
    g.addColorStop(0, 'rgba(255,214,150,0)'); g.addColorStop(0.72, 'rgba(255,214,150,0.28)');
    g.addColorStop(0.88, 'rgba(255,238,205,0.95)'); g.addColorStop(1, 'rgba(255,214,150,0)');
    c.fillStyle = g; c.fillRect(0, 0, s, s);
  });

  // ── Building blocks ─────────────────────────────────────────────────────────
  function smoke(x: number, y: number, z: number, tone: Tone, size: number, life: number, alpha: number, delay = 0): Particle {
    const p = add('puff', x, y, life * (0.8 + rnd() * 0.4), size);
    p.z = z; p.tone = tone; p.alpha = alpha; p.delay = delay;
    p.vx = 0.12 + spread(0.1); p.vz = 0.28 + rnd() * 0.22; p.drag = 0.985;
    p.grow = size * 1.5; p.angle = rnd() * TAU; p.spin = spread(0.012);
    return p;
  }
  function flash(x: number, y: number, z: number, hue: string, size: number, life: number, delay = 0): Particle {
    const p = add('glow', x, y, life, size);
    p.z = z; p.hue = hue; p.delay = delay; p.grow = -size * 0.45;
    return p;
  }
  /** Light thrown on the ground by a blast. */
  function lit(x: number, y: number, hue: string, size: number, life: number, alpha: number, delay = 0): void {
    if (cfg.lowFidelity()) return;
    const p = flash(x, y, 0, hue, size, life, delay);
    p.ground = true; p.alpha = alpha;
  }
  function boom(x: number, y: number, z: number, size: number, life: number, delay = 0): void {
    if (!boomSheet) { flash(x, y, z, '#ffb45c', size * 0.6, life * 0.6, delay); return; }
    const p = add('boom', x, y, life, size);
    p.z = z; p.delay = delay; p.angle = rnd() * TAU;
  }
  function sparks(n: number, x: number, y: number, z: number, hue: string, speed: number, angle?: number, fan = Math.PI): void {
    const count = cfg.lowFidelity() || cfg.reducedMotion() ? Math.ceil(n / 2) : n;
    for (let i = 0; i < count; i++) {
      const a = angle === undefined ? rnd() * TAU : angle + spread(fan), v = speed * (0.35 + rnd() * 0.9);
      const p = add('spark', x, y, 8 + rnd() * 12, 1 + rnd() * 0.8);
      p.z = z; p.vx = Math.cos(a) * v; p.vy = Math.sin(a) * v * 0.8; p.vz = 0.4 + rnd() * 1.5;
      p.gravity = 0.11; p.drag = 0.93; p.hue = hue;
    }
  }
  function chips(n: number, x: number, y: number, speed: number, big: number, delay = 0): void {
    const count = cfg.lowFidelity() || cfg.reducedMotion() ? Math.ceil(n / 3) : n;
    for (let i = 0; i < count; i++) {
      const a = rnd() * TAU, v = speed * (0.3 + rnd());
      const p = add('chip', x + spread(4), y + spread(4), 34 + rnd() * 34, big * (0.6 + rnd()));
      p.vx = Math.cos(a) * v; p.vy = Math.sin(a) * v * 0.7; p.vz = 1.4 + rnd() * 2.6;
      p.gravity = 0.13; p.drag = 0.97; p.delay = delay; p.angle = rnd() * TAU; p.spin = spread(0.3);
      p.hue = rnd() < 0.4 ? '#2a262e' : rnd() < 0.6 ? '#4a4450' : '#6d5d55';
    }
  }
  function dustRing(x: number, y: number, r: number, n: number, delay = 0, tone: Tone = 'dust', alpha = 0.5): void {
    const count = cfg.lowFidelity() ? Math.ceil(n / 2) : n;
    for (let i = 0; i < count; i++) {
      const a = (i / count) * TAU + rnd() * 0.5;
      const p = add('puff', x + Math.cos(a) * r * 0.35, y + Math.sin(a) * r * 0.25, 26 + rnd() * 18, r * 0.36);
      p.ground = true; p.tone = tone; p.alpha = alpha; p.delay = delay;
      p.vx = Math.cos(a) * r * 0.06; p.vy = Math.sin(a) * r * 0.042; p.drag = 0.92;
      p.grow = r * 0.42; p.angle = rnd() * TAU;
    }
  }
  function shock(x: number, y: number, r: number, life: number, alpha: number, delay = 0): void {
    if (cfg.reducedMotion()) return;
    const p = add('ring', x, y, life, r * 0.2);
    p.ground = true; p.grow = r; p.alpha = alpha; p.delay = delay;
  }

  function hit(kind: ImpactKind, x: number, y: number, z: number, delay = 0): void {
    const flying = z > 4;
    switch (kind) {
      case 'bullet': {
        for (let i = 0; i < 2; i++) sparks(1, x + spread(5), y + spread(5), z + 1, '#ffd98a', 1.5);
        const p = smoke(x + spread(5), y + spread(5), z, 'dust', 3.5, 14, 0.34, delay); p.vz = 0.1;
        break;
      }
      case 'laser':
        flash(x, y, z, '#ffd0c0', 9, 7, delay);
        sparks(3, x, y, z, '#ffc4a0', 1.7);
        break;
      case 'shell':
        lit(x, y, '#ff9a3c', 46, 12, 0.4, delay);
        boom(x, y, z + 2, 40, 22, delay);
        flash(x, y, z + 2, '#ffd98a', 17, 7, delay);
        sparks(7, x, y, z + 2, '#ffc06a', 2.6);
        chips(4, x, y, 1.3, 2, delay);
        if (!flying) dustRing(x, y, 18, 5, delay);
        smoke(x, y, 4, 'soot', 9, 44, 0.42, delay + 4);
        break;
      case 'siege':
        lit(x, y, '#ff9a3c', 96, 20, 0.55, delay);
        boom(x, y, z + 5, 84, 32, delay);
        boom(x + spread(14), y + spread(9), z + 3, 46, 24, delay + 4);
        flash(x, y, z + 4, '#ffe0a0', 34, 9, delay);
        shock(x, y, 58, 20, 0.6, delay);
        sparks(14, x, y, z + 3, '#ffc06a', 3.7);
        chips(12, x, y, 2, 2.8, delay);
        dustRing(x, y, 36, 9, delay);
        for (let i = 0; i < 4; i++) smoke(x + spread(12), y + spread(8), 5, 'soot', 15, 72, 0.46, delay + 5 + i * 3);
        break;
      case 'rocket':
        lit(x, y, '#ff9a3c', 38, 10, 0.36, delay);
        boom(x, y, z + 2, 34, 20, delay);
        flash(x, y, z + 2, '#ffd08a', 14, 6, delay);
        sparks(5, x, y, z + 2, '#ffb45c', 2.3);
        smoke(x, y, z + 3, 'soot', 8, 34, 0.4, delay + 3);
        break;
      case 'plasma':
        lit(x, y, '#4dffc0', 58, 16, 0.5, delay);
        flash(x, y, z + 2, '#7dffcf', 26, 12, delay);
        shock(x, y, 26, 14, 0.4, delay);
        sparks(8, x, y, z + 2, '#a8ffe0', 2.6);
        smoke(x, y, 3, 'steam', 8, 30, 0.3, delay + 3);
        break;
      case 'charge':
        lit(x, y, '#ff9a3c', 80, 18, 0.5, delay);
        boom(x, y, z + 4, 66, 28, delay);
        shock(x, y, 44, 18, 0.55, delay);
        sparks(10, x, y, z + 2, '#ffc06a', 3.1);
        chips(8, x, y, 1.8, 2.4, delay);
        dustRing(x, y, 28, 7, delay);
        smoke(x, y, 6, 'soot', 14, 60, 0.45, delay + 5);
        break;
    }
  }

  function muzzle(x: number, y: number, z: number, angle: number, hue: string, size: number, delay = 0): void {
    const cx = Math.cos(angle), cy = Math.sin(angle);
    flash(x, y, z, '#fff1c8', 6 * size, 4, delay);
    flash(x + cx * 5 * size, y + cy * 5 * size, z, hue, 5 * size, 5, delay);
  }

  const fx: Fx = {
    fire(shot, wx, wy, angle, target, lift, targetLift) {
      const x = wx * PX, y = wy * PX, z = lift + 2;
      const cx = Math.cos(angle), cy = Math.sin(angle);
      const tx = target ? target.wx * PX : x + cx * 90, ty = target ? target.wy * PX : y + cy * 90;
      const far = Math.hypot(tx - x, ty - y);
      const rounds = cfg.lowFidelity() ? Math.min(2, shot.count) : shot.count;
      const barrel = (i: number): number => (shot.barrels ? (i % 2 ? 1 : -1) * shot.barrels * 0.5 : 0);
      switch (shot.style) {
        case 'tracer':
          for (let i = 0; i < rounds; i++) {
            const side = barrel(i), ox = x - cy * side, oy = y + cx * side, delay = i * shot.gap;
            muzzle(ox, oy, z, angle, shot.hue, 0.9 * shot.size, delay);
            const p = add('tracer', ox, oy, Math.max(3, far / 17), 1.15 * shot.size);
            p.z = z; p.hue = shot.hue; p.delay = delay; p.tx = tx + spread(6); p.ty = ty + spread(6) - targetLift; p.onHit = 'bullet';
          }
          if (rnd() < 0.5) smoke(x, y, z, 'ash', 3, 18, 0.22);
          break;
        case 'laser':
          for (let i = 0; i < shot.count; i++) {
            const side = barrel(i), delay = i * shot.gap;
            const p = add('beam', x - cy * side, y + cx * side, 9, shot.size);
            p.z = z; p.hue = shot.hue; p.delay = delay; p.tx = tx + spread(3); p.ty = ty + spread(3) - targetLift;
            flash(x - cy * side, y + cx * side, z, shot.hue, 8 * shot.size, 8, delay);
            hit('laser', p.tx, ty, targetLift, delay);
          }
          break;
        case 'rocket': {
          const plasma = shot.hue === '#7dffcf';
          for (let i = 0; i < rounds; i++) {
            const side = barrel(i), ox = x - cy * side, oy = y + cx * side, delay = i * shot.gap;
            const p = add('rocket', ox, oy, Math.max(5, far / 13), shot.size);
            p.z = z; p.hue = shot.hue; p.delay = delay; p.tx = tx + spread(5); p.ty = ty + spread(5) - targetLift;
            // A little sideways drift, so a salvo fans out and closes on its target.
            p.spin = plasma ? 0 : spread(7) + side * 1.2; p.onHit = plasma ? 'plasma' : 'rocket';
            flash(ox, oy, z, shot.hue, 9 * shot.size, 6, delay);
            if (!plasma) { const b = smoke(ox - cx * 7, oy - cy * 7, z, 'ash', 5, 26, 0.45, delay); b.vx = -cx * 0.8; b.vy = -cy * 0.8; }
          }
          break;
        }
        case 'cannon':
          lit(x, y, '#ffb45c', 44 * shot.size, 9, 0.36);
          for (const side of shot.barrels ? [-shot.barrels / 2, shot.barrels / 2] : [0]) {
            const ox = x - cy * side, oy = y + cx * side;
            flash(ox, oy, z, '#fff1c8', 13 * shot.size, 5);
            flash(ox + cx * 9 * shot.size, oy + cy * 9 * shot.size, z, shot.hue, 11 * shot.size, 7);
            flash(ox + cx * 16 * shot.size, oy + cy * 16 * shot.size, z, shot.hue, 6 * shot.size, 6);
            for (let i = 0; i < 3; i++) {
              const p = smoke(ox + cx * i * 5, oy + cy * i * 5, z, 'ash', 6 * shot.size, 30, 0.42, 2 + i);
              p.vx = cx * (1.5 - i * 0.3); p.vy = cy * (1.5 - i * 0.3); p.drag = 0.9; p.vz = 0.12;
            }
          }
          sparks(4, x, y, z, '#ffd08a', 2.6, angle, 0.5);
          if (lift === 0) dustRing(x - cx * 12, y - cy * 12, 15 * shot.size, 5, 0, 'dust', 0.34);
          break;
        case 'flame':
          for (let i = 0; i < (cfg.lowFidelity() ? 7 : 16); i++) {
            const v = Math.max(2, far / 22) * (0.75 + rnd() * 0.5), a = angle + spread(0.2);
            const p = flash(x, y, z, i % 4 ? shot.hue : '#ffd36b', 6, 20 + rnd() * 8, i * 0.9);
            p.vx = Math.cos(a) * v; p.vy = Math.sin(a) * v; p.vz = 0.12; p.drag = 0.95; p.grow = 11;
          }
          for (let i = 0; i < 4; i++) smoke(tx + spread(9), ty + spread(7), 5, 'soot', 7, 40, 0.36, 12 + i * 3);
          lit((x + tx) / 2, (y + ty) / 2, '#ff8a3d', 62, 24, 0.4);
          break;
        case 'sonic':
          for (let i = 0; i < shot.count; i++) {
            const p = add('wave', x, y, Math.max(9, far / 8), 6);
            p.z = z; p.hue = shot.hue; p.delay = i * shot.gap; p.tx = tx; p.ty = ty - targetLift; p.angle = angle; p.grow = 15;
          }
          flash(x, y, z, shot.hue, 12, 9);
          dustRing(tx, ty, 14, 4, 12, 'dust', 0.35);
          break;
        case 'repair': {
          const p = add('beam', x, y, 34, 1.1);
          p.z = z; p.hue = shot.hue; p.tx = tx; p.ty = ty - targetLift;
          for (let i = 0; i < 6; i++) { const s = flash(tx + spread(9), ty + spread(8), 2, shot.hue, 3, 18, i * 4); s.vz = 0.5; }
          break;
        }
        case 'charge':
          hit('charge', tx, ty, targetLift);
          break;
      }
    },
    impact(kind, wx, wy, lift = 0) {
      hit(kind, wx * PX, wy * PX, lift);
      if (kind === 'siege') cfg.onShake(2.4, wx, wy);
    },
    destroy(kind, wx, wy, size, lift) {
      const x = wx * PX, y = wy * PX;
      switch (kind) {
        case 'infantry':
        case 'hero':
          flash(x, y, 3, '#ffc06a', kind === 'hero' ? 20 : 8, 6);
          dustRing(x, y, kind === 'hero' ? 26 : 13, kind === 'hero' ? 8 : 5, 0, 'dust', 0.55);
          chips(kind === 'hero' ? 7 : 3, x, y, 1, 1.7);
          smoke(x, y, 2, 'dust', 6, 26, 0.4);
          if (kind === 'hero') { boom(x, y, 4, 44, 26); shock(x, y, 40, 20, 0.5); }
          break;
        case 'vehicle':
        case 'aircraft': {
          const r = size * 0.5;
          lit(x, y, '#ff9a3c', r * 3.6, 22, 0.55);
          flash(x, y, lift + 3, '#ffe7b0', r * 1.15, 8);
          boom(x, y, lift + 4, r * 3, 30);
          boom(x + spread(r * 0.6), y + spread(r * 0.4), lift + 5, r * 1.9, 24, 7);
          shock(x, y, r * 2, 18, 0.5);
          sparks(12, x, y, lift + 4, '#ffc06a', 3.3);
          chips(9, x, y, 1.9, 2.7);
          dustRing(x, y, r * 1.3, 7);
          for (let i = 0; i < 4; i++) smoke(x + spread(r * 0.5), y + spread(r * 0.4), lift + 5, 'soot', r * 0.62, 62, 0.5, 5 + i * 4);
          cfg.onShake(size > 40 ? 2.4 : 1.4, wx, wy);
          break;
        }
        case 'building': {
          // It goes in stages: the hit, a chain through the rooms, then the roof.
          const r = size * 0.5;
          const blasts = cfg.lowFidelity() ? 3 : Math.round(4 + size / 22);
          lit(x, y, '#ff9a3c', r * 3.4, 46, 0.6);
          flash(x, y, 6, '#ffe7b0', r * 0.9, 10);
          boom(x, y, 6, r * 1.9, 32);
          for (let i = 0; i < blasts; i++) {
            const bx = x + spread(r * 0.72), by = y + spread(r * 0.6), d = 5 + i * 5 + rnd() * 4;
            boom(bx, by, 4 + rnd() * 10, r * (0.7 + rnd() * 0.7), 26, d);
            flash(bx, by, 6, '#ffc873', r * 0.42, 7, d);
          }
          const roof = 8 + blasts * 5;
          boom(x, y, 10, r * 2.7, 38, roof);
          flash(x, y, 8, '#fff1c8', r * 1.2, 10, roof);
          shock(x, y, r * 2.3, 26, 0.7, roof);
          sparks(22, x, y, 8, '#ffb45c', 4.2);
          chips(18, x, y, 2.4, 3.6);
          chips(14, x, y, 2.9, 3, roof);
          dustRing(x, y, r * 1.7, 14, roof, 'dust', 0.62);
          dustRing(x, y, r * 1.1, 8, 3, 'ash', 0.5);
          for (let i = 0; i < 9; i++) smoke(x + spread(r * 0.7), y + spread(r * 0.5), 8, i % 3 ? 'soot' : 'ash', r * 0.52, 108, 0.58, 4 + i * 6);
          cfg.onShake(3 + size / 22, wx, wy);
          break;
        }
      }
    },
    smoulder(wx, wy, spreadPx, fire) {
      const x = wx * PX + spread(spreadPx), y = wy * PX + spread(spreadPx * 0.7);
      smoke(x, y, 6, 'soot', fire ? 7 : 5, fire ? 66 : 52, fire ? 0.52 : 0.34);
      if (!fire) return;
      for (let i = 0; i < 2; i++) {
        const p = flash(x + spread(3), y + spread(2), 3, i ? '#ff8a3d' : '#ffc873', 6 + rnd() * 4, 15 + rnd() * 9);
        p.vz = 0.42 + rnd() * 0.3; p.alpha = 0.8;
      }
    },
    dust(wx, wy, angle, size) {
      const x = wx * PX - Math.cos(angle) * size * 0.42, y = wy * PX - Math.sin(angle) * size * 0.42;
      const p = add('puff', x + spread(size * 0.24), y + spread(size * 0.24), 22 + rnd() * 16, size * 0.15);
      p.ground = true; p.tone = 'dust'; p.alpha = 0.32; p.grow = size * 0.3; p.angle = rnd() * TAU;
      p.vx = -Math.cos(angle) * 0.25; p.vy = -Math.sin(angle) * 0.25; p.vz = 0.08;
    },
    exhaust(wx, wy, tone, size, alpha) {
      smoke(wx * PX, wy * PX, 0, tone, size, 66, alpha);
    },
    weldSparks(wx, wy) {
      const x = wx * PX, y = wy * PX;
      flash(x, y, 2, '#bfe8ff', 6 + rnd() * 4, 4);
      sparks(3, x, y, 2, '#d8f2ff', 1.5);
    },
    shards(wx, wy) {
      const p = flash(wx * PX, wy * PX, 2, '#c9a6ff', 2.4 + rnd() * 1.8, 20 + rnd() * 12);
      p.vx = spread(0.5); p.vz = 0.7 + rnd() * 0.7; p.gravity = 0.03; p.drag = 0.96;
    },
    settle(wx, wy, size) { dustRing(wx * PX, wy * PX, size * 0.72, 12, 0, 'dust', 0.55); },
    trail(wx, wy, z, hot) {
      const p = smoke(wx * PX, wy * PX, z, 'ash', hot ? 2.6 : 3.6, hot ? 12 : 26, hot ? 0.24 : 0.36);
      p.vz = 0.05; p.vx = 0;
    },

    step(ticks) {
      if (ticks <= 0) return;
      for (let i = live - 1; i >= 0; i--) {
        const p = pool[i]!;
        let t = ticks;
        if (p.delay > 0) {
          p.delay -= t;
          if (p.delay > 0) continue;
          t = -p.delay; p.delay = 0;
        }
        p.life -= t;
        if (p.life <= 0) {
          const { onHit, tx, ty } = p;
          pool[i] = pool[--live]!; pool[live] = p;
          if (onHit) hit(onHit, tx, ty, 0);
          continue;
        }
        if (p.kind === 'rocket') {
          const k = 1 - p.life / p.max, q = Math.sin(k * Math.PI) * p.spin;
          const len = Math.hypot(p.tx - p.x, p.ty - p.y) || 1;
          const px = p.x + (p.tx - p.x) * k - ((p.ty - p.y) / len) * q, py = p.y + (p.ty - p.y) * k + ((p.tx - p.x) / len) * q;
          p.angle = rnd();
          if (p.onHit === 'rocket') { const s = smoke(px, py, p.z, 'ash', 2.8 * p.size, 26, 0.42); s.vz = 0.05; s.vx = spread(0.08); }
          continue;
        }
        if (p.kind === 'tracer' || p.kind === 'beam' || p.kind === 'wave') continue;
        p.x += dampedTravel(p.vx, t, p.drag);
        p.y += dampedTravel(p.vy, t, p.drag);
        const damp = p.drag === 1 ? 1 : Math.pow(p.drag, t);
        p.vx *= damp; p.vy *= damp;
        p.z += p.vz * t;
        p.vz -= p.gravity * t;
        if (p.z < 0 && p.gravity > 0) {
          p.z = 0;
          if (p.kind === 'chip' && p.vz < -0.7) { p.vz *= -0.32; p.vx *= 0.5; p.vy *= 0.5; p.spin *= 0.4; }
          else { p.vz = 0; p.vx = p.vy = 0; p.spin = 0; }
        }
        p.angle += p.spin * t;
      }
    },

    drawGround(ctx, camera, w, h) { draw(ctx, camera, w, h, true); },
    drawAir(ctx, camera, w, h) { draw(ctx, camera, w, h, false); },
    drawGlow(ctx, hue, sx, sy, r) { ctx.drawImage(glow(hue), sx - r, sy - r, r * 2, r * 2); },
    setExplosionSheet(sheet) { boomSheet = sheet; },
    count: () => live,
  };

  function draw(ctx: CanvasRenderingContext2D, camera: Camera, w: number, h: number, ground: boolean): void {
    const z = camera.zoom, ox = camera.x * PX, oy = camera.y * PX;
    // What blocks light first, then what gives it off, so fire always burns through smoke.
    for (let i = 0; i < live; i++) {
      const p = pool[i]!;
      if (p.delay > 0 || p.ground !== ground || (p.kind !== 'puff' && p.kind !== 'chip')) continue;
      const x = (p.x - ox) * z, y = (p.y - oy - p.z) * z;
      const left = p.life / p.max;
      if (p.kind === 'puff') {
        const r = (p.size + p.grow * (1 - left)) * z;
        if (x < -r || y < -r || x > w + r || y > h + r) continue;
        ctx.globalAlpha = p.alpha * Math.min(1, left * 1.6) * Math.min(1, (1 - left) * 9 + 0.25);
        const img = puff(p.tone, Math.floor(p.angle * 7) & 1);
        ctx.drawImage(img, x - r, y - r, r * 2, r * 2);
      } else {
        if (x < -20 || y < -20 || x > w + 20 || y > h + 20) continue;
        const s = p.size * z;
        if (p.z > 1) { ctx.globalAlpha = 0.28; ctx.fillStyle = '#050408'; ctx.fillRect(x - s / 2 + 1.5 * z, (p.y - oy) * z, s, s * 0.6); }
        ctx.globalAlpha = Math.min(1, left * 3);
        ctx.fillStyle = p.hue;
        const c = Math.cos(p.angle) * s * 0.6, n = Math.sin(p.angle) * s * 0.6;
        ctx.beginPath(); ctx.moveTo(x + c, y + n); ctx.lineTo(x - n, y + c); ctx.lineTo(x - c, y - n); ctx.lineTo(x + n * 0.6, y - c * 0.6); ctx.fill();
      }
    }
    ctx.globalCompositeOperation = 'lighter';
    ctx.lineCap = 'round';
    for (let i = 0; i < live; i++) {
      const p = pool[i]!;
      if (p.delay > 0 || p.ground !== ground || p.kind === 'puff' || p.kind === 'chip') continue;
      const x = (p.x - ox) * z, y = (p.y - oy - p.z) * z;
      const left = p.life / p.max, k = 1 - left;
      const travelling = p.kind === 'tracer' || p.kind === 'beam' || p.kind === 'rocket' || p.kind === 'wave';
      if (!travelling && (x < -140 || y < -140 || x > w + 140 || y > h + 140)) continue;
      switch (p.kind) {
        case 'glow': {
          const r = Math.max(0.5, (p.size + p.grow * k)) * z;
          ctx.globalAlpha = p.alpha * Math.min(1, left * 1.5);
          ctx.drawImage(glow(p.hue), x - r, y - r, r * 2, r * 2);
          break;
        }
        case 'boom': {
          if (!boomSheet) break;
          const f = Math.min(BOOM_FRAMES - 1, Math.floor(k * BOOM_FRAMES)), r = p.size * 0.5 * (0.86 + k * 0.2) * z;
          ctx.globalAlpha = Math.min(1, left * 3);
          ctx.drawImage(boomSheet, (f % BOOM_COLS) * BOOM_CELL, Math.floor(f / BOOM_COLS) * BOOM_CELL, BOOM_CELL, BOOM_CELL, x - r, y - r, r * 2, r * 2);
          break;
        }
        case 'ring': {
          const r = (p.size + p.grow * (1 - left * left)) * z;
          ctx.globalAlpha = p.alpha * left;
          ctx.drawImage(ring(), x - r, y - r * 0.76, r * 2, r * 1.52);
          break;
        }
        case 'spark':
          ctx.globalAlpha = Math.min(1, left * 1.8);
          ctx.strokeStyle = p.hue; ctx.lineWidth = p.size * z;
          ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x - p.vx * 2.4 * z, y - (p.vy - p.vz) * 2.4 * z); ctx.stroke();
          break;
        case 'tracer': {
          const ex = (p.tx - ox) * z, ey = (p.ty - oy - p.z) * z;
          const len = Math.hypot(ex - x, ey - y) || 1, tail = Math.min(0.5, (20 * z) / len);
          const hx = x + (ex - x) * k, hy = y + (ey - y) * k, back = Math.max(0, k - tail);
          const bx = x + (ex - x) * back, by = y + (ey - y) * back;
          ctx.strokeStyle = p.hue;
          ctx.globalAlpha = 0.34; ctx.lineWidth = p.size * 3.2 * z;
          ctx.beginPath(); ctx.moveTo(bx, by); ctx.lineTo(hx, hy); ctx.stroke();
          ctx.globalAlpha = 1; ctx.lineWidth = p.size * z;
          ctx.beginPath(); ctx.moveTo((bx + hx) / 2, (by + hy) / 2); ctx.lineTo(hx, hy); ctx.stroke();
          break;
        }
        case 'beam': {
          const ex = (p.tx - ox) * z, ey = (p.ty - oy - p.z) * z;
          ctx.strokeStyle = p.hue;
          ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(ex, ey);
          ctx.globalAlpha = left * 0.26; ctx.lineWidth = p.size * 6 * z; ctx.stroke();
          ctx.globalAlpha = left * 0.7; ctx.lineWidth = p.size * 2.2 * z; ctx.stroke();
          ctx.strokeStyle = '#ffffff';
          ctx.globalAlpha = left; ctx.lineWidth = p.size * 0.8 * z; ctx.stroke();
          break;
        }
        case 'rocket': {
          const len = Math.hypot(p.tx - p.x, p.ty - p.y) || 1, q = Math.sin(k * Math.PI) * p.spin;
          const ux = (p.tx - p.x) / len, uy = (p.ty - p.y) / len;
          const rx = (p.x + (p.tx - p.x) * k - uy * q - ox) * z, ry = (p.y + (p.ty - p.y) * k + ux * q - oy - p.z) * z;
          const r = 7 * p.size * z * (0.85 + p.angle * 0.3);
          ctx.globalAlpha = 0.95;
          ctx.drawImage(glow(p.hue), rx - ux * 4 * z - r, ry - uy * 4 * z - r, r * 2, r * 2);
          if (p.onHit === 'rocket') {
            ctx.globalCompositeOperation = 'source-over';
            ctx.globalAlpha = 1; ctx.strokeStyle = '#e9e4dc'; ctx.lineWidth = 2 * p.size * z;
            ctx.beginPath(); ctx.moveTo(rx - ux * 3 * z, ry - uy * 3 * z); ctx.lineTo(rx + ux * 3.4 * z, ry + uy * 3.4 * z); ctx.stroke();
            ctx.globalCompositeOperation = 'lighter';
          }
          break;
        }
        case 'wave': {
          const wxp = (p.x + (p.tx - p.x) * k - ox) * z, wyp = (p.y + (p.ty - p.y) * k - oy - p.z) * z;
          const r = (p.size + p.grow * k) * z;
          ctx.strokeStyle = p.hue;
          ctx.globalAlpha = left * 0.9; ctx.lineWidth = 2 * z;
          ctx.beginPath(); ctx.arc(wxp, wyp, r, p.angle - 0.95, p.angle + 0.95); ctx.stroke();
          ctx.globalAlpha = left * 0.3; ctx.lineWidth = 6 * z; ctx.stroke();
          break;
        }
      }
    }
    ctx.globalAlpha = 1;
    ctx.lineCap = 'butt';
    ctx.globalCompositeOperation = 'source-over';
  }
  return fx;
}
