// ── View: pre-baked sprite bank (S7-2 "real sprites") ───────────────────────────
// Renders each unit/building ONCE into an offscreen canvas at 2× supersampling with
// a FIXED (top-left) light source, then blits. Units bake DIRS directional frames so
// a turning tank shows a properly-lit sprite for its heading — the classic Westwood
// look — instead of a vector shape whose shading spins with it. IP-clean: every pixel
// is generated procedurally here; no external art assets. View-only (DOM allowed).
import type { WeaponsFile } from '../loaders/schemas.js';
import { clipFrame, unitMotion } from './motion.js';
import { mulberry32 } from './facet.js';

export interface TeamStyle { hull: string; hullDark: string; accent: string; stripe: string; }

const SS = 2;      // supersample factor (bake at 2×, blit down → crisp edges)
const DIRS = 16;   // baked facings per mobile unit
const U = 44;      // unit sprite cell (logical px)
const BLDG = 64;   // building sprite cell (logical px)

// ── tiny colour helpers (local; keep this module self-contained) ────────────────
function rgb(hex: string): [number, number, number] {
  let h = hex.replace('#', '');
  if (h.length === 3) h = h.split('').map((c) => c + c).join('');
  return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
}
function toHex(n: number): string { return Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, '0'); }
function mix(a: string, b: string, t: number): string {
  const [ar, ag, ab] = rgb(a), [br, bg, bb] = rgb(b);
  return `#${toHex(ar + (br - ar) * t)}${toHex(ag + (bg - ag) * t)}${toHex(ab + (bb - ab) * t)}`;
}

function makeCanvas(px: number): { cv: HTMLCanvasElement; c: CanvasRenderingContext2D } {
  const cv = document.createElement('canvas');
  cv.width = px * SS; cv.height = px * SS;
  const c = cv.getContext('2d') as CanvasRenderingContext2D;
  c.scale(SS, SS);
  return { cv, c };
}

// Overlay a FIXED top-left→bottom-right light on whatever silhouette is already
// painted (source-atop tints only drawn pixels). This is what makes facing frames
// share one sun instead of rotating their own highlight.
function bakeLight(c: CanvasRenderingContext2D, size: number): void {
  c.save();
  c.setTransform(SS, 0, 0, SS, 0, 0);
  c.globalCompositeOperation = 'source-atop';
  const g = c.createLinearGradient(0, 0, size, size);
  g.addColorStop(0, 'rgba(255,255,255,0.34)');
  g.addColorStop(0.42, 'rgba(255,255,255,0.0)');
  g.addColorStop(0.62, 'rgba(0,0,0,0.0)');
  g.addColorStop(1, 'rgba(0,0,0,0.4)');
  c.fillStyle = g;
  c.fillRect(0, 0, size, size);
  // crisp top-left rim highlight
  c.globalCompositeOperation = 'source-atop';
  const r = c.createLinearGradient(0, 0, size * 0.22, size * 0.22);
  r.addColorStop(0, 'rgba(255,255,255,0.22)');
  r.addColorStop(1, 'rgba(255,255,255,0)');
  c.fillStyle = r; c.fillRect(0, 0, size, size);
  c.restore();
}

// ── unit albedo painters (FLAT colours; the light bake adds all the dimension) ──
// Local frame: origin at cell centre, +x = forward (unit heading before rotation).
function paintUnit(c: CanvasRenderingContext2D, kind: string, style: TeamStyle, weaponType: string | undefined): void {
  const cx = U / 2, cy = U / 2, S = U * 0.8;
  c.save();
  c.translate(cx, cy);
  const outline = 'rgba(0,0,0,0.65)';
  const steel = '#5b5f66', steelDark = '#33363b';

  if (kind === 'infantry' || kind === 'rocket_trooper') {
    const r = S * 0.2;
    // backpack behind the torso
    c.fillStyle = mix(style.hullDark, '#000', 0.2);
    rr(c, -r * 1.15, -r * 0.6, r * 0.6, r * 1.2, r * 0.3); c.fill();
    // torso + legs
    c.fillStyle = style.hullDark;
    rr(c, -r * 0.9, -r * 0.8, r * 1.8, r * 1.6, r * 0.55); c.fill();
    c.fillStyle = mix(style.hull, '#000', 0.1);                     // shoulders
    rr(c, -r * 0.55, -r * 0.85, r * 1.1, r * 0.5, r * 0.25); c.fill();
    // helmet
    c.fillStyle = mix(style.hull, '#2f2f2f', 0.2);
    c.beginPath(); c.arc(r * 0.15, 0, r * 0.6, 0, Math.PI * 2); c.fill();
    c.strokeStyle = outline; c.lineWidth = 1; c.stroke();
    if (weaponType === 'ROCKET') {
      c.fillStyle = '#2b2620'; rr(c, -r * 0.2, -r * 1.15, r * 2.0, r * 0.5, 1); c.fill(); // launcher
      c.fillStyle = '#ffce54'; c.fillRect(r * 1.6, -r * 1.15, r * 0.28, r * 0.5);         // warhead
      c.fillStyle = steelDark; c.fillRect(r * 0.2, -r * 1.3, r * 0.5, r * 0.2);           // sight
    } else {
      c.fillStyle = '#15120d'; c.fillRect(0, -r * 0.16, r * 1.9, r * 0.3);                // rifle
      c.fillStyle = steel; c.fillRect(r * 0.5, -r * 0.1, r * 0.4, r * 0.2);               // receiver
    }
  } else if (kind === 'vehicle') {
    const l = S * 0.38, w = S * 0.2;
    treads(c, l * 0.98, w * 1.15, S * 0.15);
    // side skirts over treads
    c.fillStyle = steelDark;
    c.fillRect(-l * 0.8, -w * 1.15, l * 1.5, S * 0.05);
    c.fillRect(-l * 0.8, w * 1.1, l * 1.5, S * 0.05);
    // glacis + hull
    c.fillStyle = style.hull;
    c.beginPath();
    c.moveTo(l, 0); c.lineTo(l * 0.6, -w); c.lineTo(-l * 0.9, -w);
    c.lineTo(-l, 0); c.lineTo(-l * 0.9, w); c.lineTo(l * 0.6, w);
    c.closePath(); c.fill();
    c.strokeStyle = outline; c.lineWidth = 1.2; c.stroke();
    c.fillStyle = mix(style.hull, '#000', 0.22);                    // rear engine deck + louvres
    c.fillRect(-l * 0.9, -w * 0.7, l * 0.35, w * 1.4);
    c.fillStyle = steelDark;
    for (let y = -w * 0.6; y < w * 0.6; y += 3) c.fillRect(-l * 0.85, y, l * 0.25, 1.4);
    // turret + hatch + barrel
    c.fillStyle = style.hullDark; c.beginPath(); c.arc(-l * 0.05, 0, w * 0.92, 0, Math.PI * 2); c.fill();
    c.strokeStyle = outline; c.stroke();
    c.fillStyle = mix(style.hullDark, '#000', 0.25); c.beginPath(); c.arc(-l * 0.25, -w * 0.15, w * 0.32, 0, Math.PI * 2); c.fill();
    c.fillStyle = '#15120d'; c.fillRect(-l * 0.05, -2.4, l * 1.25, 4.8);
    c.fillStyle = steel; c.fillRect(l * 0.5, -2.4, l * 0.2, 4.8);   // barrel collar
    c.fillStyle = style.stripe; c.fillRect(l * 1.12, -2.4, 3, 4.8); // muzzle band
  } else if (kind === 'harvester') {
    const l = S * 0.46, w = S * 0.28;
    treads(c, l * 0.98, w * 1.1, S * 0.18);
    c.fillStyle = mix(style.hull, '#8a7a53', 0.5);                  // dusty ore-hauler body
    c.beginPath();
    c.moveTo(l, -w * 0.75); c.lineTo(l, w * 0.75); c.lineTo(-l, w); c.lineTo(-l, -w);
    c.closePath(); c.fill();
    c.strokeStyle = outline; c.lineWidth = 1.2; c.stroke();
    // hazard stripes on the hopper lip
    for (let x = -l * 0.7; x < l * 0.7; x += 6) { c.fillStyle = ((x / 6) | 0) % 2 ? '#e8b100' : '#171310'; c.fillRect(x, -w, 6, w * 0.28); }
    c.fillStyle = '#2c2418';                                        // hopper ribs
    for (let x = -l * 0.55; x < l * 0.7; x += 5) c.fillRect(x, -w * 0.45, 2, w * 0.9);
    c.fillStyle = steelDark; c.fillRect(l * 0.55, -w * 0.6, l * 0.5, w * 1.2); // intake scoop
    c.fillStyle = steel; c.fillRect(l * 0.98, -w * 0.5, l * 0.12, w);          // scoop blade
    c.fillStyle = '#241d12'; c.fillRect(-l * 0.95, -w * 0.25, l * 0.18, w * 0.5); // exhaust stack
  } else if (kind === 'mcv') {
    const l = S * 0.48, w = S * 0.3;
    treads(c, l * 0.98, w * 1.05, S * 0.19);
    c.fillStyle = style.hull;
    c.beginPath();
    c.moveTo(l, 0); c.lineTo(l * 0.6, -w); c.lineTo(-l * 0.65, -w);
    c.lineTo(-l, 0); c.lineTo(-l * 0.65, w); c.lineTo(l * 0.6, w);
    c.closePath(); c.fill();
    c.strokeStyle = outline; c.lineWidth = 1.3; c.stroke();
    c.fillStyle = steelDark;                                        // fold-out panel seams
    c.fillRect(-l * 0.5, -w, l, 1.6); c.fillRect(-l * 0.5, w - 1.6, l, 1.6);
    c.fillStyle = style.accent; rr(c, -l * 0.36, -w * 0.48, l * 0.72, w * 0.96, 2); c.fill();
    c.fillStyle = mix(style.accent, '#000', 0.15);
    for (let x = -l * 0.28; x < l * 0.3; x += 4) c.fillRect(x, -w * 0.4, 1.6, w * 0.8); // core vents
    c.fillStyle = style.hullDark; rr(c, -l * 0.18, -w * 0.24, l * 0.36, w * 0.48, 2); c.fill();
    c.fillStyle = '#ffd36b'; c.beginPath(); c.arc(l * 0.4, 0, 2.6, 0, Math.PI * 2); c.fill();
  } else {
    const h = S * 0.26;
    c.fillStyle = style.hull; rr(c, -h, -h, h * 2, h * 2, 3); c.fill();
    c.strokeStyle = outline; c.lineWidth = 1.3; c.stroke();
  }
  c.restore();
}

function treads(c: CanvasRenderingContext2D, l: number, w: number, tw: number): void {
  for (const sign of [-1, 1]) {
    const ty = sign * w - (sign < 0 ? tw : 0);
    c.fillStyle = '#221f18'; c.fillRect(-l, ty, l * 2, tw);
    c.fillStyle = '#14110c';
    for (let x = -l + 2; x < l - 1; x += 4) c.fillRect(x, ty + tw * 0.35, 2, tw * 0.5);
  }
}
function rr(c: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
  c.beginPath();
  c.moveTo(x + r, y);
  c.arcTo(x + w, y, x + w, y + h, r); c.arcTo(x + w, y + h, x, y + h, r);
  c.arcTo(x, y + h, x, y, r); c.arcTo(x, y, x + w, y, r);
  c.closePath();
}

// ── building body painter (baked static; animated accents drawn live by renderer) ─
function paintBuildingBody(c: CanvasRenderingContext2D, kind: string, style: TeamStyle): void {
  const big = kind === 'construction_yard' || kind === 'refinery';
  const w = big ? BLDG * 0.82 : BLDG * 0.6;
  const h = big ? BLDG * 0.66 : BLDG * 0.52;
  const depth = big ? 9 : 7;
  const x = (BLDG - w) / 2, y = (BLDG - h) / 2 - depth * 0.3;

  c.fillStyle = mix(style.hullDark, '#000000', 0.45);            // extruded front face
  c.fillRect(x, y + h - 2, w, depth + 2);
  c.fillStyle = style.hull;                                      // roof (flat; light bakes gradient)
  c.fillRect(x, y, w, h);
  c.strokeStyle = 'rgba(0,0,0,0.28)'; c.lineWidth = 1;           // panel seam
  c.beginPath(); c.moveTo(x, y + h * 0.5); c.lineTo(x + w, y + h * 0.5); c.stroke();
  c.fillStyle = 'rgba(0,0,0,0.35)';                              // corner rivets
  for (const rx of [x + 3, x + w - 5]) for (const ry of [y + 3, y + h - 6]) c.fillRect(rx, ry, 2, 2);
  c.strokeStyle = style.stripe; c.lineWidth = 2;                 // team trim
  c.strokeRect(x + 1, y + 1, w - 2, h - 2);

  if (kind === 'refinery') {
    for (const sx of [x + w * 0.24, x + w * 0.44]) {
      c.fillStyle = style.accent; rr(c, sx - w * 0.1, y + h * 0.2, w * 0.2, h * 0.55, 3); c.fill();
      c.strokeStyle = 'rgba(0,0,0,0.35)'; c.lineWidth = 1; c.stroke();
    }
    c.fillStyle = mix(style.hull, '#000', 0.28); rr(c, x + w * 0.58, y + h * 0.45, w * 0.36, h * 0.48, 2); c.fill();
  } else if (kind === 'barracks') {
    c.fillStyle = mix(style.hull, '#ffffff', 0.12); c.fillRect(x + 4, y + 4, w - 8, 4);
    c.fillStyle = '#140e09'; rr(c, BLDG / 2 - w * 0.13, y + h * 0.44, w * 0.26, h * 0.56, 2); c.fill();
  } else if (kind === 'construction_yard') {
    c.fillStyle = mix(style.hull, '#000', 0.12); c.fillRect(x + w * 0.2, y + h * 0.25, w * 0.6, h * 0.5);
  } else if (kind === 'power_node') {
    c.fillStyle = mix(style.hull, '#000', 0.1); c.fillRect(x + w * 0.35, y + h * 0.2, w * 0.3, h * 0.6);
  } else {
    c.fillStyle = style.accent;
    for (const dx of [0.18, 0.5]) for (const dy of [0.3, 0.58])
      c.fillRect(x + w * dx, y + h * dy, w * 0.18, h * 0.16);
  }
}

// ── Real-asset support (drop-in sprite sheets per docs/ART_ASSETS_SPEC.md) ──────
// A delivered sheet is a grid: rows = facings, cols = animation frames. Its JSON
// sidecar carries the layout + pivot. Loaded sheets OVERRIDE the procedural bake
// per (assetId, team); anything not delivered keeps rendering procedurally.
export interface SpriteMeta {
  frameWidth?: number; frameHeight?: number;   // omit → derived from the image size
  facings?: number; frames?: number;
  facing0?: 'north' | 'east'; facingOrder?: 'cw' | 'ccw';
  fps?: number; pivotX?: number; pivotY?: number; inGameWidthPx?: number;
  /** Hex bg colour to knock out to transparent at load (e.g. "#ff00ff" chroma key)
   *  — needed because image generators output opaque PNG/JPG, not real alpha. */
  chromaKey?: string;
  /** Present ⇒ this is a SINGLE top-down sprite (not a facing atlas); the engine
   *  rotates it to the unit heading. Value = the direction the art faces. */
  rotateFrom?: 'north' | 'east';
  /** Where a separate `turret` sheet sits on this one, in frame px. */
  mountX?: number; mountY?: number;
  /** Lift fans to spin, as [x, y, radius] in frame px. */
  rotors?: [number, number, number][];
  /** The last frame is lamplight only, drawn additively over the first. */
  glow?: boolean;
}
interface ResolvedMeta {
  frameWidth: number; frameHeight: number; facings: number; frames: number;
  facing0: 'north' | 'east'; facingOrder: 'cw' | 'ccw'; fps: number;
  pivotX: number; pivotY: number; inGameWidthPx: number; rotateFrom?: 'north' | 'east';
  mountX?: number; mountY?: number; rotors?: [number, number, number][]; glow: boolean;
}
interface RealSprite {
  img: CanvasImageSource; meta: ResolvedMeta;
  /** The sheet at half size: what gets drawn when the sprite is small on screen. */
  half: CanvasImageSource | null;
  /** Frame 0 as a soft black silhouette, for cast shadows. */
  shadow: CanvasImageSource;
  /** Lazily baked looks of the same sheet, keyed by variant name. */
  variants: Map<string, { img: HTMLCanvasElement; half: HTMLCanvasElement | null }>;
}

export interface BuildingLook {
  /** 0 intact, 1 battered, 2 about to fall. */
  damage: 0 | 1 | 2;
  /** Lamps on (powered and finished). */
  lit: boolean;
  /** Where a turret head points, radians. */
  aim: number;
  /** Backward kick of a turret head, game px. */
  recoil: number;
  /** How much of the structure is up, 0..1. */
  built: number;
}
const INTACT: BuildingLook = { damage: 0, lit: true, aim: -Math.PI / 2, recoil: 0, built: 1 };

// Fallback classification for sheets installed without a `units/`|`buildings/` path
// prefix (tests, direct installs). Kept in sync with data/units.json ids.
const UNIT_IDS = new Set([
  'infantry', 'rocket_trooper', 'vehicle', 'harvester', 'mcv', 'generic',
  'scout_vehicle', 'assault_tank', 'longbow', 'skimmer_apc', 'gunship',
  'riftmaw', 'warden', 'ghostwalker', 'vane',
]);

/** What a unit is doing, for animation-strip selection (§0.6). */
export type UnitAnim = 'idle' | 'moving' | 'firing';

/** Preference order for a delivered sheet: faction skin beats team paint beats
 *  neutral; within each, the anim-specific strip beats the base sprite. Pure —
 *  unit-tested. `state` here is the sheet-key state ('base' = move/idle art). */
export function sheetCandidates(team: string, anim: UnitAnim, factionId?: string): { team: string; state: string }[] {
  const teams = factionId && factionId !== team ? [factionId, team, 'neutral'] : [team, 'neutral'];
  const states = anim === 'firing' ? ['fire', 'base'] : anim === 'moving' ? ['walk', 'drive', 'base'] : ['base'];
  const out: { team: string; state: string }[] = [];
  for (const t of teams) for (const s of states) out.push({ team: t, state: s });
  return out;
}

function srcSize(s: CanvasImageSource): { w: number; h: number } {
  if (typeof HTMLCanvasElement !== 'undefined' && s instanceof HTMLCanvasElement) return { w: s.width, h: s.height };
  if (typeof HTMLImageElement !== 'undefined' && s instanceof HTMLImageElement) return { w: s.naturalWidth, h: s.naturalHeight };
  const b = s as { width?: number; height?: number };
  return { w: b.width ?? 0, h: b.height ?? 0 };
}

function withDefaults(m: SpriteMeta, imgW: number, imgH: number): ResolvedMeta {
  const facings = Math.max(1, m.facings ?? 1);
  const frames = Math.max(1, m.frames ?? 1);
  const fw = m.frameWidth ?? Math.floor(imgW / frames);
  const fh = m.frameHeight ?? Math.floor(imgH / facings);
  return {
    frameWidth: fw, frameHeight: fh, facings, frames,
    facing0: m.facing0 ?? 'north', facingOrder: m.facingOrder ?? 'cw',
    fps: m.fps ?? 0,
    pivotX: m.pivotX ?? fw / 2, pivotY: m.pivotY ?? fh / 2,
    inGameWidthPx: m.inGameWidthPx ?? 44,
    rotateFrom: m.rotateFrom,
    mountX: m.mountX, mountY: m.mountY, rotors: m.rotors, glow: m.glow ?? false,
  };
}

// Knock a flat key-colour background out to transparent. Image generators can't emit
// real alpha AND tend to vignette the "flat" background (corners pure, centre drifts),
// so an exact-distance key leaves a faded halo. Instead we match the key's colour
// FAMILY per channel — for magenta #ff00ff that's "red high + blue high + green low",
// which catches every magenta shade while leaving blue/red/cyan/yellow unit colours
// (each of which fails at least one channel test) fully intact.
function chromaKeyOut(src: CanvasImageSource, hex: string): HTMLCanvasElement {
  const { w, h } = srcSize(src);
  const cv = document.createElement('canvas'); cv.width = w; cv.height = h;
  const c = cv.getContext('2d') as CanvasRenderingContext2D;
  c.drawImage(src, 0, 0);
  const tr = parseInt(hex.slice(1, 3), 16), tg = parseInt(hex.slice(3, 5), 16), tb = parseInt(hex.slice(5, 7), 16);
  const hiR = tr >= 200, hiG = tg >= 200, hiB = tb >= 200;
  const loR = tr <= 55, loG = tg <= 55, loB = tb <= 55;
  const HI = 120, LO = 120; // channel thresholds (generous, to swallow the vignette)
  const data = c.getImageData(0, 0, w, h);
  const p = data.data;
  for (let i = 0; i < p.length; i += 4) {
    const r = p[i] ?? 0, g = p[i + 1] ?? 0, b = p[i + 2] ?? 0;
    let bg = true;
    if (hiR && !(r > HI)) bg = false;
    if (hiG && !(g > HI)) bg = false;
    if (hiB && !(b > HI)) bg = false;
    if (loR && !(r < LO)) bg = false;
    if (loG && !(g < LO)) bg = false;
    if (loB && !(b < LO)) bg = false;
    if (bg) p[i + 3] = 0;
  }
  c.putImageData(data, 0, 0);
  return cv;
}

// Map an engine heading (radians; 0 = East, +CW because screen-Y is down) to the
// sheet's facing row, honouring its facing0/order. Pure — unit-tested.
export function facingToRow(angle: number, facings: number, facing0: 'north' | 'east', order: 'cw' | 'ccw'): number {
  const TAU = Math.PI * 2;
  if (facings <= 1) return 0;
  let a = facing0 === 'north' ? angle + Math.PI / 2 : angle; // CW offset from the reference heading
  a = ((a % TAU) + TAU) % TAU;
  if (order === 'ccw') a = (TAU - a) % TAU;
  return Math.round(a / (TAU / facings)) % facings;
}

function loadImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.decoding = 'async';
    img.onerror = () => reject(new Error(`sprite load failed: ${url}`));
    // Finish decoding off the main thread BEFORE first draw, so a sheet arriving
    // mid-battle cannot cause a hitch.
    img.onload = () => { (img.decode ? img.decode() : Promise.resolve()).then(() => resolve(img), () => resolve(img)); };
    img.src = url;
  });
}

export interface SpriteBank {
  /** Successfully decoded and installed sheets, excluding procedural fallbacks. */
  loadedSheetCount(): number;
  /** `frame` is a 60 Hz-equivalent animation tick from elapsed VIEW wall-clock
   *  (not a raw rAF count), so strips play at the same perceived rate at 30/60/120 Hz.
   *  `aim` points the turret (defaults to the hull heading); `lift` raises the sprite
   *  above its own shadow. */
  drawUnit(ctx: CanvasRenderingContext2D, kind: string, team: string, weaponType: string | undefined, angle: number, sx: number, sy: number, frame: number, scale: number, anim?: UnitAnim, aim?: number, lift?: number): void;
  drawBuildingBody(ctx: CanvasRenderingContext2D, kind: string, team: string, sx: number, sy: number, frame: number, scale: number, look?: BuildingLook): void;
  /** A structure as a tinted projection: where it would stand, before it exists. */
  drawHologram(ctx: CanvasRenderingContext2D, kind: string, team: string, sx: number, sy: number, scale: number, tint: 'valid' | 'invalid' | 'plan'): void;
  /** The burnt-out remains of a unit, drawn where it died. */
  drawHulk(ctx: CanvasRenderingContext2D, kind: string, team: string, angle: number, sx: number, sy: number, scale: number): void;
  /** The span between two adjacent wall posts. (sx, sy) is the left or upper post. */
  drawWallLink(ctx: CanvasRenderingContext2D, team: string, sx: number, sy: number, scale: number, vertical: boolean): void;
  /** Any kind, fitted into a square: sidebar cameos and selection portraits. */
  drawIcon(ctx: CanvasRenderingContext2D, kind: string, team: string, building: boolean, cx: number, cy: number, size: number): void;
  /** True when this kind aims independently of its body. */
  hasTurret(kind: string, team: string): boolean;
  /** Game px from the sprite centre to the end of the barrel. */
  muzzleReach(kind: string, team: string): number;
  /** Device px per logical px, for choosing between full and half-size sheets. */
  setPixelRatio(ratio: number): void;
  /** Which paint each team wears (see paintsFor): sheets in that paint come first. */
  setFactionIds(map: Record<string, string>): void;
  /** Stream the delivered sheets in, `wanted` ones first (async, best-effort). */
  loadManifest(baseUrl?: string, wanted?: (sheet: string) => boolean): Promise<void>;
  /** Install a decoded sheet directly (used by loadManifest + tests). */
  installSheet(basename: string, img: CanvasImageSource, meta: SpriteMeta): void;
  readonly U: number;
  readonly BLDG: number;
}

/** The three paints the roster ships in, and which one each side wears. A side keeps
 *  its faction's colour; the opponent gives way only when both would match. */
export type Paint = 'player' | 'enemy' | 'shardborn';
const FACTION_PAINT: Record<string, Paint> = { concord: 'player', emberhand: 'enemy', shardborn: 'shardborn' };
export function paintsFor(ownFaction: string | undefined, foeFaction: string | undefined): { own: Paint; foe: Paint } {
  const own = FACTION_PAINT[ownFaction ?? 'concord'] ?? 'player';
  const wanted = FACTION_PAINT[foeFaction ?? 'emberhand'] ?? 'enemy';
  return { own, foe: wanted !== own ? wanted : own === 'enemy' ? 'player' : 'enemy' };
}

export const ON_FOOT = new Set(['infantry', 'rocket_trooper', 'engineer', 'commando', 'laser_trooper', 'warden', 'vane', 'ghostwalker', 'razor']);

/** A canvas-to-canvas resample at the browser's best quality. */
function resized(src: CanvasImageSource, w: number, h: number): HTMLCanvasElement {
  const cv = document.createElement('canvas');
  cv.width = Math.max(1, Math.round(w)); cv.height = Math.max(1, Math.round(h));
  const c = cv.getContext('2d') as CanvasRenderingContext2D;
  c.imageSmoothingQuality = 'high';
  c.drawImage(src, 0, 0, cv.width, cv.height);
  return cv;
}

export function makeSpriteBank(teams: Record<string, TeamStyle>, neutral: TeamStyle, weapons: WeaponsFile): SpriteBank {
  const unitKinds = ['infantry', 'rocket_trooper', 'vehicle', 'harvester', 'mcv', 'generic'];
  const bldgKinds = ['refinery', 'barracks', 'construction_yard', 'power_node', 'generic'];
  const teamKeys = [...Object.keys(teams), 'neutral'];
  const styleOf = (t: string): TeamStyle => teams[t] ?? neutral;

  // Weapon type per unit kind (for the infantry/rocket weapon tell). Buildings n/a.
  const weaponForKind = (kind: string): string | undefined =>
    kind === 'rocket_trooper' ? (weapons.weapons['inf_rocket']?.type)
      : kind === 'infantry' ? (weapons.weapons['rifle']?.type) : undefined;

  const unitFrames = new Map<string, HTMLCanvasElement[]>();   // key `${kind}|${team}`
  const bldgFrame = new Map<string, HTMLCanvasElement>();      // key `${kind}|${team}`
  const realUnit = new Map<string, RealSprite>();             // delivered unit sheets, key `${assetId}|${team}|${state}`
  const realBldg = new Map<string, RealSprite>();             // delivered building sheets, same key shape
  let factionIds: Record<string, string> = {};                // team key → preferred paint
  // Sheet lookups run for every sprite on every frame, so the answer is remembered.
  const found = new Map<string, { rs: RealSprite; state: string } | null>();
  let pixelRatio = 1;
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');

  // Draw one frame of a sheet centred on its pivot at (sx,sy).
  function drawReal(ctx: CanvasRenderingContext2D, rs: RealSprite, angle: number, sx: number, sy: number, col: number, scale: number, variant?: string): void {
    const m = rs.meta;
    const dw = m.inGameWidthPx * scale;
    const dh = dw * (m.frameHeight / m.frameWidth);
    const look = variant ? variantOf(rs, variant) : rs;
    const small = look.half !== null && dw * pixelRatio < m.frameWidth * 0.62;
    const img = small ? look.half! : look.img;
    const k = small ? 0.5 : 1;
    const row = m.rotateFrom ? 0 : facingToRow(angle, m.facings, m.facing0, m.facingOrder);
    const ox = (m.pivotX / m.frameWidth) * dw, oy = (m.pivotY / m.frameHeight) * dh;
    if (!m.rotateFrom) {
      ctx.drawImage(img, col * m.frameWidth * k, row * m.frameHeight * k, m.frameWidth * k, m.frameHeight * k, sx - ox, sy - oy, dw, dh);
      return;
    }
    const turn = angle - (m.rotateFrom === 'north' ? -Math.PI / 2 : 0);
    ctx.translate(sx, sy);
    ctx.rotate(turn);
    ctx.drawImage(img, col * m.frameWidth * k, 0, m.frameWidth * k, m.frameHeight * k, -ox, -oy, dw, dh);
    ctx.rotate(-turn);
    ctx.translate(-sx, -sy);
  }

  function drawShadow(ctx: CanvasRenderingContext2D, rs: RealSprite, angle: number, sx: number, sy: number, scale: number): void {
    const m = rs.meta;
    const dw = m.inGameWidthPx * scale, dh = dw * (m.frameHeight / m.frameWidth);
    const turn = angle - (m.rotateFrom === 'east' ? 0 : -Math.PI / 2);
    ctx.translate(sx, sy);
    ctx.rotate(turn);
    ctx.drawImage(rs.shadow, -(m.pivotX / m.frameWidth) * dw, -(m.pivotY / m.frameHeight) * dh, dw, dh);
    ctx.rotate(-turn);
    ctx.translate(-sx, -sy);
  }

  function silhouette(img: CanvasImageSource, m: ResolvedMeta): HTMLCanvasElement {
    const side = 40;
    const cv = document.createElement('canvas');
    cv.width = side; cv.height = Math.max(1, Math.round(side * m.frameHeight / m.frameWidth));
    const c = cv.getContext('2d') as CanvasRenderingContext2D;
    c.imageSmoothingQuality = 'high';
    c.drawImage(img, 0, 0, m.frameWidth, m.frameHeight, 0, 0, cv.width, cv.height);
    c.globalCompositeOperation = 'source-in';
    c.fillStyle = 'rgba(4,3,10,0.46)';
    c.fillRect(0, 0, cv.width, cv.height);
    return cv;
  }

  // Alternate looks are painted over the sheet once, on first use, then cached.
  function variantOf(rs: RealSprite, name: string): { img: HTMLCanvasElement; half: HTMLCanvasElement | null } {
    const cached = rs.variants.get(name);
    if (cached) return cached;
    const m = rs.meta;
    const { w, h } = srcSize(rs.img);
    const cv = document.createElement('canvas');
    cv.width = w; cv.height = h;
    const c = cv.getContext('2d') as CanvasRenderingContext2D;
    c.drawImage(rs.img, 0, 0);
    const painted = m.glow ? m.frames - 1 : m.frames;
    c.globalCompositeOperation = 'source-atop';
    for (let f = 0; f < painted; f++) {
      c.save();
      c.beginPath(); c.rect(f * m.frameWidth, 0, m.frameWidth, m.frameHeight); c.clip();
      c.translate(f * m.frameWidth, 0);
      if (name === 'hulk') char(c, m.frameWidth, m.frameHeight, 1);
      else if (name === 'damage1') char(c, m.frameWidth, m.frameHeight, 0.42);
      else if (name === 'damage2') char(c, m.frameWidth, m.frameHeight, 0.8);
      else {
        c.fillStyle = name === 'invalid' ? 'rgba(255,74,58,0.74)' : name === 'valid' ? 'rgba(92,255,176,0.68)' : 'rgba(84,204,255,0.78)';
        c.fillRect(0, 0, m.frameWidth, m.frameHeight);
        c.fillStyle = 'rgba(255,255,255,0.2)';
        for (let y = 0; y < m.frameHeight; y += 7) c.fillRect(0, y, m.frameWidth, 2);
      }
      c.restore();
    }
    const made = { img: cv, half: rs.half ? resized(cv, w / 2, h / 2) : null };
    rs.variants.set(name, made);
    return made;
  }

  // Soot, torn plates and, past half way, embers showing through. The same marks on
  // every frame, or a pulsing strip would make the damage crawl.
  function char(c: CanvasRenderingContext2D, w: number, h: number, amount: number): void {
    const rnd = mulberry32(977);
    c.fillStyle = `rgba(14,11,16,${(amount * 0.5).toFixed(3)})`;
    c.fillRect(0, 0, w, h);
    const blots = Math.round(5 + amount * 9);
    for (let i = 0; i < blots; i++) {
      const x = w * (0.15 + rnd() * 0.7), y = h * (0.15 + rnd() * 0.7), r = w * (0.06 + rnd() * 0.13) * (0.6 + amount);
      const g = c.createRadialGradient(x, y, 0, x, y, r);
      g.addColorStop(0, 'rgba(8,6,9,0.88)'); g.addColorStop(0.5, 'rgba(10,8,12,0.55)'); g.addColorStop(1, 'rgba(10,8,12,0)');
      c.fillStyle = g;
      c.fillRect(x - r, y - r, r * 2, r * 2);
      if (amount > 0.6 && amount < 1 && i % 3 === 0) {
        const hot = c.createRadialGradient(x, y, 0, x, y, r * 0.42);
        hot.addColorStop(0, 'rgba(255,170,70,0.95)'); hot.addColorStop(0.5, 'rgba(230,80,24,0.6)'); hot.addColorStop(1, 'rgba(160,30,10,0)');
        c.fillStyle = hot;
        c.fillRect(x - r, y - r, r * 2, r * 2);
      }
    }
    c.lineWidth = Math.max(1, w * 0.008);
    for (let i = 0; i < 3 + amount * 6; i++) {
      let x = w * (0.2 + rnd() * 0.6), y = h * (0.2 + rnd() * 0.6);
      c.strokeStyle = 'rgba(5,4,7,0.8)';
      c.beginPath(); c.moveTo(x, y);
      for (let k = 0; k < 4; k++) { x += (rnd() - 0.5) * w * 0.15; y += (rnd() - 0.5) * h * 0.15; c.lineTo(x, y); }
      c.stroke();
    }
  }

  // A fan at speed: a smoked disc with two bright blade streaks, spun when drawn.
  let fanSprite: HTMLCanvasElement | null = null;
  function fan(): HTMLCanvasElement {
    if (fanSprite) return fanSprite;
    const cv = document.createElement('canvas');
    cv.width = cv.height = 48;
    const c = cv.getContext('2d') as CanvasRenderingContext2D;
    c.translate(24, 24);
    c.fillStyle = 'rgba(12,14,20,0.62)';
    c.beginPath(); c.arc(0, 0, 21, 0, Math.PI * 2); c.fill();
    for (let i = 0; i < 3; i++) {
      c.rotate((Math.PI * 2) / 3);
      const g = c.createLinearGradient(0, -7, 0, 7);
      g.addColorStop(0, 'rgba(190,205,225,0)'); g.addColorStop(0.5, 'rgba(200,214,232,0.5)'); g.addColorStop(1, 'rgba(190,205,225,0)');
      c.fillStyle = g;
      c.beginPath(); c.moveTo(0, 0); c.arc(0, 0, 20, -0.36, 0.36); c.closePath(); c.fill();
    }
    c.fillStyle = '#2b3038'; c.beginPath(); c.arc(0, 0, 4, 0, Math.PI * 2); c.fill();
    fanSprite = cv;
    return cv;
  }

  for (const team of teamKeys) {
    const style = styleOf(team);
    for (const kind of unitKinds) {
      const frames: HTMLCanvasElement[] = [];
      const wt = weaponForKind(kind);
      for (let d = 0; d < DIRS; d++) {
        const { cv, c } = makeCanvas(U);
        c.save();
        c.translate(U / 2, U / 2); c.rotate((d / DIRS) * Math.PI * 2); c.translate(-U / 2, -U / 2);
        paintUnit(c, kind, style, wt);
        c.restore();
        bakeLight(c, U);
        frames.push(cv);
      }
      unitFrames.set(`${kind}|${team}`, frames);
    }
    for (const kind of bldgKinds) {
      const { cv, c } = makeCanvas(BLDG);
      paintBuildingBody(c, kind, style);
      bakeLight(c, BLDG);
      bldgFrame.set(`${kind}|${team}`, cv);
    }
  }

  function installSheet(basename: string, img: CanvasImageSource, meta: SpriteMeta): void {
    const leaf = basename.split('/').pop() ?? basename;
    const [assetId, team, stateRaw] = leaf.split('__');
    if (!assetId || !team) return;
    // move/idle art is the base state; walk/drive/fire are §0.6 animation strips.
    const state = !stateRaw || stateRaw === 'move' || stateRaw === 'idle' ? 'base' : stateRaw;
    if (state !== 'base' && state !== 'walk' && state !== 'drive' && state !== 'fire' && state !== 'turret' && state !== 'link') return;
    // Knock out the chroma-key background (image-gen output has no real alpha), then
    // resolve layout defaults against the actual image size.
    const src = meta.chromaKey ? chromaKeyOut(img, meta.chromaKey) : img;
    const { w, h } = srcSize(src);
    const resolved = withDefaults(meta, w, h);
    const rs: RealSprite = {
      img: src, meta: resolved, variants: new Map(),
      half: resolved.frameWidth >= 64 ? resized(src, w / 2, h / 2) : null,
      shadow: silhouette(src, resolved),
    };
    // The manifest path (`units/…`|`buildings/…`) is authoritative; bare basenames
    // (tests, direct installs) fall back to the known unit-id list.
    const dir = basename.includes('/') ? basename.split('/')[0] : null;
    const isUnit = dir ? dir === 'units' : UNIT_IDS.has(assetId);
    (isUnit ? realUnit : realBldg).set(`${assetId}|${team}|${state}`, rs);
    found.clear();
  }

  // The sheet for (kind, team) honouring paint + anim strips. Characters that exist in
  // one paint only (a hero fighting for the other side) still beat a generic box.
  const PAINT_FALLBACK: readonly Paint[] = ['player', 'enemy', 'shardborn'];
  function findReal(map: Map<string, RealSprite>, kind: string, team: string, anim: UnitAnim): { rs: RealSprite; state: string } | null {
    const key = `${map === realUnit ? 'u' : 'b'}|${kind}|${team}|${anim}`;
    const known = found.get(key);
    if (known !== undefined) return known;
    let hit: { rs: RealSprite; state: string } | null = null;
    for (const c of sheetCandidates(team, anim, factionIds[team])) {
      const rs = map.get(`${kind}|${c.team}|${c.state}`);
      if (rs) { hit = { rs, state: c.state }; break; }
    }
    if (!hit) {
      for (const paint of PAINT_FALLBACK) {
        const rs = map.get(`${kind}|${paint}|base`);
        if (rs) { hit = { rs, state: 'base' }; break; }
      }
    }
    found.set(key, hit);
    return hit;
  }
  /** A companion sheet (turret, wall span) in the same paint order. */
  function findPart(map: Map<string, RealSprite>, kind: string, team: string, state: 'turret' | 'link'): RealSprite | null {
    const key = `${map === realUnit ? 'u' : 'b'}|${kind}|${team}|${state}`;
    const known = found.get(key);
    if (known !== undefined) return known?.rs ?? null;
    let rs: RealSprite | undefined;
    for (const t of [factionIds[team] ?? team, team, 'neutral', ...PAINT_FALLBACK]) {
      rs = map.get(`${kind}|${t}|${state}`);
      if (rs) break;
    }
    found.set(key, rs ? { rs, state } : null);
    return rs ?? null;
  }

  /** Sprite-local offset of a mount point from the pivot, in game px at scale 1. */
  function mountOffset(m: ResolvedMeta): { x: number; y: number } {
    const k = m.inGameWidthPx / m.frameWidth;
    return { x: ((m.mountX ?? m.pivotX) - m.pivotX) * k, y: ((m.mountY ?? m.pivotY) - m.pivotY) * k };
  }

  function drawTurret(ctx: CanvasRenderingContext2D, body: RealSprite, gun: RealSprite, angle: number, aim: number, sx: number, sy: number, scale: number, recoil: number, variant?: string): void {
    const off = mountOffset(body.meta);
    let mx = off.x, my = off.y;
    if (body.meta.rotateFrom) {
      const turn = angle + Math.PI / 2;
      const c = Math.cos(turn), s = Math.sin(turn);
      mx = off.x * c - off.y * s;
      my = off.x * s + off.y * c;
    }
    const gx = sx + (mx - Math.cos(aim) * recoil) * scale, gy = sy + (my - Math.sin(aim) * recoil) * scale;
    drawShadow(ctx, gun, aim, gx + 1.6 * scale, gy + 2.2 * scale, scale);
    drawReal(ctx, gun, aim, gx, gy, 0, scale, variant);
  }

  return {
    U, BLDG,
    loadedSheetCount: () => realUnit.size + realBldg.size,
    installSheet,
    setPixelRatio(ratio) { pixelRatio = ratio; },
    setFactionIds(map) { factionIds = map; found.clear(); },
    async loadManifest(baseUrl = 'art', wanted) {
      let sheets: string[];
      let metas: Record<string, SpriteMeta>;
      try {
        const res = await fetch(`${baseUrl}/manifest.json`, { cache: 'no-cache' });
        if (!res.ok) return; // no assets delivered yet → stay procedural
        const man = await res.json() as { sheets?: string[] };
        sheets = man.sheets ?? [];
        const bundle = await fetch(`${baseUrl}/sprites.json`, { cache: 'no-cache' });
        if (!bundle.ok) return;
        metas = await bundle.json() as Record<string, SpriteMeta>;
      } catch { return; }
      const first = wanted ? sheets.filter(wanted) : sheets;
      const later = wanted ? sheets.filter(s => !wanted(s)) : [];
      const pump = async (list: readonly string[], lanes: number): Promise<void> => {
        let next = 0;
        await Promise.all(Array.from({ length: lanes }, async () => {
          while (next < list.length) {
            const p = list[next++]!;
            const meta = metas[p];
            if (!meta) continue;
            try { installSheet(p, await loadImage(`${baseUrl}/${p}.webp`), meta); } catch { /* keep procedural for it */ }
          }
        }));
      };
      await pump(first, 8);
      await pump(later, 4); // background: never competes with the sheets on screen
    },
    drawUnit(ctx, kind, team, _weaponType, angle, sx, sy, frame, scale, anim = 'idle', aim = angle, lift = 0) {
      const u = U * scale;
      const seconds = frame / 60;
      const pose = unitMotion(kind, anim, seconds, reducedMotion.matches);
      let real = findReal(realUnit, kind, team, anim);
      // A completed fire clip returns to the base pose instead of flashing again.
      if (real && anim === 'firing' && real.state === 'fire' && real.rs.meta.fps > 0
        && seconds >= real.rs.meta.frames / real.rs.meta.fps) real = findReal(realUnit, kind, team, 'idle');
      if (!real) {
        ctx.fillStyle = 'rgba(0,0,0,0.30)';
        ctx.beginPath(); ctx.ellipse(sx + 2 * scale, sy + u * 0.18, u * 0.24, u * 0.10, 0, 0, Math.PI * 2); ctx.fill();
        const k = unitFrames.has(`${kind}|${team}`) ? kind : 'generic';
        const t = unitFrames.has(`${k}|${team}`) ? team : 'neutral';
        const frames = unitFrames.get(`${k}|${t}`);
        if (!frames) return;
        let d = Math.round((angle / (Math.PI * 2)) * DIRS) % DIRS;
        if (d < 0) d += DIRS;
        const f = frames[d] ?? frames[0];
        if (f) ctx.drawImage(f, sx - u / 2, sy - lift * scale + pose.bob * scale - u / 2, u, u);
        return;
      }

      const { rs, state } = real;
      const m = rs.meta;
      const gun = findPart(realUnit, kind, team, 'turret');
      // The gun takes the kick; a hull only rocks with it.
      const bodyKick = gun ? pose.recoil * 0.22 : pose.recoil;
      const bx = sx - Math.cos(aim) * bodyKick * scale;
      const by = sy - lift * scale + pose.bob * scale - Math.sin(aim) * bodyKick * scale;
      const heading = angle + pose.roll;
      drawShadow(ctx, rs, heading, sx + (2 + lift * 0.55) * scale, sy + (2.6 + lift * 0.3) * scale, scale);

      if (anim === 'moving' && ON_FOOT.has(kind) && !reducedMotion.matches) {
        // Boots: seen from above, a stride is two dark shapes trading places.
        const step = Math.sin(seconds * Math.PI * 4) * m.inGameWidthPx * 0.2 * scale;
        const wide = m.inGameWidthPx * 0.13 * scale;
        const c = Math.cos(angle), s = Math.sin(angle);
        ctx.fillStyle = '#15151b';
        for (const side of [-1, 1]) {
          const fx = bx + c * step * side - s * wide * side, fy = by + s * step * side + c * wide * side;
          ctx.beginPath(); ctx.ellipse(fx, fy, 3.1 * scale, 1.9 * scale, angle, 0, Math.PI * 2); ctx.fill();
        }
      }

      // Strips run on their own clock; rolling treads and strides only while under way.
      const col = anim === 'moving' ? clipFrame(seconds, m.fps, m.frames)
        : anim === 'firing' && state === 'fire' ? clipFrame(seconds, m.fps, m.frames, true) : 0;
      drawReal(ctx, rs, heading, bx, by, col, scale);
      if (m.rotors) {
        const k = (m.inGameWidthPx / m.frameWidth) * scale;
        const turn = heading + Math.PI / 2;
        const c = Math.cos(turn), s = Math.sin(turn);
        const blades = fan();
        const spin = reducedMotion.matches ? 0 : frame * 0.62;
        for (const [rx, ry, rr] of m.rotors) {
          const ox = (rx - m.pivotX) * k, oy = (ry - m.pivotY) * k, r = rr * k;
          const fx = bx + ox * c - oy * s, fy = by + ox * s + oy * c;
          ctx.translate(fx, fy); ctx.rotate(spin);
          ctx.drawImage(blades, -r, -r, r * 2, r * 2);
          ctx.rotate(-spin); ctx.translate(-fx, -fy);
        }
      }
      if (gun) drawTurret(ctx, rs, gun, heading, aim, bx, by, scale, pose.recoil);
    },
    drawBuildingBody(ctx, kind, team, sx, sy, frame, scale, look = INTACT) {
      const real = findReal(realBldg, kind, team, 'idle');
      if (!real) {
        const b = BLDG * scale;
        ctx.fillStyle = 'rgba(0,0,0,0.32)';
        ctx.beginPath(); ctx.ellipse(sx + 2 * scale, sy + b * 0.23, b * 0.34, b * 0.12, 0, 0, Math.PI * 2); ctx.fill();
        const k = bldgFrame.has(`${kind}|${team}`) ? kind : 'generic';
        const t = bldgFrame.has(`${k}|${team}`) ? team : 'neutral';
        const f = bldgFrame.get(`${k}|${t}`);
        if (f) ctx.drawImage(f, sx - b / 2, sy - b / 2, b, b);
        return;
      }
      const { rs } = real;
      const m = rs.meta;
      const dw = m.inGameWidthPx * scale, dh = dw * (m.frameHeight / m.frameWidth);
      const built = Math.max(0, Math.min(1, look.built));
      const left = sx - (m.pivotX / m.frameWidth) * dw, top = sy - (m.pivotY / m.frameHeight) * dh;
      // The sun stands upper left, so height falls away to the lower right.
      const base = top + dh * 0.86;
      ctx.save();
      ctx.globalAlpha *= built;
      ctx.transform(1, 0, -0.42, -0.2, base * 0.42, base * 1.2);
      ctx.drawImage(rs.shadow, left, top, dw, dh);
      ctx.restore();

      const variant = look.damage === 2 ? 'damage2' : look.damage === 1 ? 'damage1' : undefined;
      const pulsing = m.glow ? 0 : clipFrame(frame / 60, m.fps, m.frames);
      if (built < 1) {
        const alpha = ctx.globalAlpha;
        ctx.globalAlpha = alpha * 0.34;
        drawReal(ctx, rs, 0, sx, sy, 0, scale, 'plan');
        ctx.globalAlpha = alpha;
        const rows = m.frameHeight * built;
        const cut = m.frameHeight - rows;
        ctx.drawImage(rs.img, 0, cut, m.frameWidth, Math.max(1, rows), left, top + dh * (1 - built), dw, dh * built);
        return;
      }
      drawReal(ctx, rs, 0, sx, sy, pulsing, scale, variant);
      const gun = findPart(realBldg, kind, team, 'turret');
      if (gun) drawTurret(ctx, rs, gun, 0, look.aim, sx, sy, scale, look.recoil, variant);
      if (m.glow && look.lit) {
        // Wrecked wiring stutters; healthy lamps breathe.
        const t = reducedMotion.matches ? 0 : frame;
        const level = look.damage === 2 ? (Math.sin(t * 0.9) * Math.sin(t * 0.31) > 0.1 ? 0.7 : 0.12) : 0.5 + 0.28 * Math.sin(t * 0.045);
        const alpha = ctx.globalAlpha;
        ctx.globalAlpha = alpha * level;
        ctx.globalCompositeOperation = 'lighter';
        drawReal(ctx, rs, 0, sx, sy, m.frames - 1, scale);
        ctx.globalCompositeOperation = 'source-over';
        ctx.globalAlpha = alpha;
      }
    },
    drawHologram(ctx, kind, team, sx, sy, scale, tint) {
      const real = findReal(realBldg, kind, team, 'idle');
      if (!real) return;
      drawReal(ctx, real.rs, 0, sx, sy, 0, scale, tint);
      const gun = findPart(realBldg, kind, team, 'turret');
      if (gun) drawTurret(ctx, real.rs, gun, 0, -Math.PI / 2, sx, sy, scale, 0, tint);
    },
    drawHulk(ctx, kind, team, angle, sx, sy, scale) {
      const real = findReal(realUnit, kind, team, 'idle');
      if (!real) return;
      drawReal(ctx, real.rs, angle, sx, sy, 0, scale, 'hulk');
      const gun = findPart(realUnit, kind, team, 'turret');
      if (gun) drawTurret(ctx, real.rs, gun, angle, angle + 0.7, sx, sy, scale, -2, 'hulk');
    },
    drawWallLink(ctx, team, sx, sy, scale, vertical) {
      const span = findPart(realBldg, 'wall', team, 'link');
      if (!span) return;
      const m = span.meta;
      if (!vertical) { drawReal(ctx, span, 0, sx, sy, 0, scale); return; }
      // Seen from the south, a wall running away from us is all coping: reuse the
      // cap of the span, turned, with a thin shaded side.
      const cap = m.frameHeight * 0.34;
      const w = 13 * scale, len = 32 * scale;
      ctx.fillStyle = 'rgba(5,4,9,0.35)';
      ctx.fillRect(sx - w / 2 + 3 * scale, sy, w, len);
      ctx.save();
      ctx.translate(sx, sy - 5 * scale);
      ctx.rotate(Math.PI / 2);
      ctx.drawImage(span.img, 0, 0, m.frameWidth, cap, 0, -w / 2, len, w);
      ctx.restore();
    },
    drawIcon(ctx, kind, team, building, cx, cy, size) {
      const real = findReal(building ? realBldg : realUnit, kind, team, 'idle');
      if (!real) {
        if (building) this.drawBuildingBody(ctx, kind, team, cx, cy, 0, size / BLDG);
        else this.drawUnit(ctx, kind, team, undefined, -Math.PI / 2, cx, cy, 0, size / U, 'idle');
        return;
      }
      const m = real.rs.meta;
      const scale = size / m.inGameWidthPx;
      // Icons centre on the picture, not on the point the sprite stands on.
      const dx = (m.pivotX - m.frameWidth / 2) * (size / m.frameWidth), dy = (m.pivotY - m.frameHeight / 2) * (size / m.frameWidth);
      if (!building) { this.drawUnit(ctx, kind, team, undefined, -Math.PI / 2, cx + dx, cy + dy, 0, scale, 'idle'); return; }
      this.drawBuildingBody(ctx, kind, team, cx + dx, cy + dy, 0, scale);
    },
    hasTurret: (kind, team) => findPart(realUnit, kind, team, 'turret') !== null || findPart(realBldg, kind, team, 'turret') !== null,
    muzzleReach(kind, team) {
      const gun = findPart(realUnit, kind, team, 'turret') ?? findPart(realBldg, kind, team, 'turret') ?? findReal(realUnit, kind, team, 'idle')?.rs;
      if (!gun) return 12;
      return (gun.meta.pivotY / gun.meta.frameWidth) * gun.meta.inGameWidthPx * 0.92;
    },
  };
}
