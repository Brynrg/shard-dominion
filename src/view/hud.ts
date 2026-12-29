// ── HUD: credits + cargo + storage + build queue + power readout ────────────────
// Renders economy and build queue HUD on top of the game canvas.
import type { SimState } from '../sim/state.js';
import type { Camera } from '../sim/coords.js';
import type { ConstructionOutput } from '../sim/systems/construction.js';
import type { Refinement } from '../loaders/refinements.js';
import { SIM_TICK_RATE } from '../sim/loop.js';
import { isOperational } from '../sim/factory.js';
import { chamferedRectPath } from './facet.js';
import { font, INK } from './theme.js';
import type { SpriteBank } from './spritebank.js';
import { itemsForTab, pageOf, pageCount, ROWS_PER_PAGE, type MenuTab, type MenuItem } from './buildMenu.js';
import type { UnitDef } from '../loaders/units.js';
import type { StructureDef } from '../loaders/structures.js';
import type { Stage } from './stage.js';

export interface HUDConfig {
  canvas: HTMLCanvasElement;
  stage: Stage;
  /** The key a sidebar command currently answers to (rebindable). */
  commandKey?: (id: 'attack' | 'stop' | 'army') => string;
  simState: SimState;
  /** The side this screen belongs to (FG-7 multiplayer seats; default 'player'). */
  viewerTeam?: 'player' | 'enemy';
  camera: Camera; // unused in current implementation
  constructionOutput?: ConstructionOutput;
  /** Cursor position (canvas px) for hover highlighting the build buttons. */
  getHover?: () => { sx: number; sy: number } | null;
  /** Harvester cargo capacity (from economyConstants) — the cargo-bar denominator. */
  cargoCapacity?: number;
  /** Live mute state (FG-polish): draws a 🔇 chip by the credits; M toggles. */
  isMuted?: () => boolean;
  /** Faction-adjusted unit price (QA BUG-2) — falls back to the base cost. */
  unitCost?: (base: number) => number;
  /** Structure power demand (QA BUG-4) — >0 + shortfall draws the ⚡ warning. */
  powerDemandOf?: (structureId: string) => number;
  /** XP-3: the viewer's faction id — faction-locked buttons of OTHER factions hide. */
  playerFactionId?: string;
  /** XP-5: live Shardstorm indicator. */
  isStorm?: () => boolean;
  /** Economy depth: the researchable Refinement definitions (for the TECH tab). */
  refinements?: readonly Refinement[];
  /** Phase C1: the sidebar is GENERATED from these, not from a hardcoded list. */
  units?: readonly UnitDef[];
  structures?: readonly StructureDef[];
  /** Whether a prerequisite/producer structure is standing for the viewer's team. */
  hasStructure?: (structureId: string) => boolean;
  /** Pictures for the build rows. */
  sprites: SpriteBank;
  /** Whether a refinement's prerequisites + tier gates are satisfied (Phase C2). */
  refinementBlocked?: (r: Refinement) => 'prereq' | 'tier' | 'faction' | null;
}

// HQ upgrade ladder (view-side mirror of construction_yard.tierUpgrades).
const HQ_UPGRADES = [{ toTier: 2, cost: 1000, seconds: 30 }, { toTier: 3, cost: 2000, seconds: 45 }];

/** Income is measured over this many one-second samples of delivered Shard. */
const INCOME_WINDOW = 12;

/** A refinement has no sprite of its own; it borrows the machine it improves. */
const REFINEMENT_ART: Record<string, readonly [kind: string, building: boolean]> = {
  harvest: ['harvester', false], damage: ['howitzer', false], armor: ['super_heavy_tank', false],
  range: ['longbow', false], firepower: ['razor', false], buildTime: ['war_factory', true],
};
const ACCENT: Record<string, string> = { concord: '#4fb4ff', emberhand: '#ff7a48', shardborn: '#4fe3b4' };

/** A build-menu button hit-test result: `"train:infantry"`, `"build:barracks"`, … */
export type BuildAction = string;

// Sidebar geometry — ONE source of truth. `panelRect()` used to report h:380 while
// draw() rendered 574, so the bottom third of the sidebar was outside the renderer's
// edge-scroll dead zone and browsing those buttons dragged the camera.
const PANEL_W = 184;
const PANEL_PAD = 8;
const PANEL_Y = 8;
/** The classic panel height: the design minimum, and exact at a 600-tall stage. */
const PANEL_MIN_H = 574;
/** Extra height claimed below the panel for the STORAGE FULL banner. */
const PANEL_FOOTER_H = 26;

/** Why a disabled build button refused the click (v0.52 EVA feedback). */
export type DenyReason = 'funds' | 'tier' | 'prereq' | 'cells' | 'busy';

export function makeHUD(cfg: HUDConfig): {
  draw(): void;
  buttonAt(sx: number, sy: number): BuildAction | null;
  anyButtonAt(sx: number, sy: number): BuildAction | null;
  /** Enabled rects that overlap each other. Must stay empty: when two rects
   *  share pixels the one pushed first silently wins buttonAt(). */
  overlappingActions(): [BuildAction, BuildAction][];
  deniedAt(sx: number, sy: number): DenyReason | null;
  panelRect(): { x: number; y: number; w: number; h: number };
  setTab(tab: MenuTab): void;
  /** Scroll a tab's page (RA sidebar arrows). Clamped by the caller's page count. */
  turnPage(tab: MenuTab, dir: 'prev' | 'next'): void;
  rectOf(action: BuildAction): { x: number; y: number; w: number; h: number } | null;
} {
  let activeTab: MenuTab = 'base';
  /** Per-tab scroll position (RA's sidebar arrows). Kept per tab so switching back
   *  to UNITS lands where you left it. */
  const tabPage: Record<MenuTab, number> = { base: 0, def: 0, units: 0, tech: 0 };
  const tabPages: Record<MenuTab, number> = { base: 1, def: 1, units: 1, tech: 1 }; // last drawn page count
  const { canvas, stage, simState, sprites } = cfg;
  // The sidebar grows with the window. Extra height becomes extra rows per page, so a
  // tall display pages through the roster less.
  const panelHeight = (): number => Math.max(PANEL_MIN_H, stage.h - PANEL_Y - PANEL_FOOTER_H);
  const viewerTeam = cfg.viewerTeam ?? 'player';
  const cargoCapacity = cfg.cargoCapacity ?? 600;
  const fid = cfg.playerFactionId ?? 'concord';
  const accent = ACCENT[fid] ?? INK.cyan;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas 2D context not available');
  const context = ctx as CanvasRenderingContext2D;

  type Entity = ReturnType<SimState['store']['all']>[number];
  /** Everything the panel shows about the viewer's side, gathered in one pass. */
  const own = {
    harvesters: 0, cargo: 0,
    refineries: 0, credits: 0, storage: 0, maxStorage: 0, cells: 0, mined: 0,
    supply: 0, demand: 0,
    tech: null as { tier: number; upgradingTo: number | null; ticksLeft: number } | null,
    producers: [] as Entity[],
    selected: 0, sellable: false, hasPlant: false,
    repair: null as { repairing: boolean } | null,
    hero: null as UnitDef | null, cooldowns: {} as Record<string, number>,
  };
  const structureName = new Map((cfg.structures ?? []).map(d => [d.id, d.name]));
  const nameOf = (id: string): string => structureName.get(id) ?? id.replace(/_/g, ' ').replace(/\b\w/g, c => c.toUpperCase());
  const heroDefs = new Map((cfg.units ?? []).filter(u => u.abilities.length > 0).map(u => [u.id, u]));
  function survey(): void {
    own.harvesters = own.cargo = own.refineries = own.credits = own.storage = own.maxStorage = own.cells = own.mined = 0;
    own.supply = own.demand = own.selected = 0;
    own.tech = null; own.repair = null; own.hero = null;
    own.sellable = own.hasPlant = false;
    own.producers.length = 0;
    for (const e of simState.store.all()) {
      const c = e.components;
      if (c.faction?.team !== viewerTeam) continue;
      const kind = c.faction.faction;
      if (kind === 'harvester' && c.harvest) { own.harvesters += 1; own.cargo += c.harvest.cargo || 0; }
      if (c.building && c.economy) {
        own.refineries += 1;
        own.credits += c.economy.credits || 0;
        own.storage += c.economy.refineryStorage || 0;
        own.maxStorage += c.economy.maxStorage || 0;
        own.cells += c.economy.cells ?? 0;
        own.mined += c.economy.minedTotal ?? 0;
      }
      if (c.power && isOperational(e)) { own.supply += c.power.powerSupply; own.demand += c.power.powerDemand; }
      if (c.tech && (!own.tech || c.tech.tier > own.tech.tier)) own.tech = c.tech;
      if (c.production) own.producers.push(e);
      if (kind === 'processing_plant' && (c.health?.hp ?? 1) > 0) own.hasPlant = true;
      if (!c.selection?.selected) continue;
      own.selected += 1;
      const b = c.building;
      if (b && (b.buildProgress ?? 100) >= 100) own.sellable = true;
      // Repair orders exist for the 'player' side only (command.ts).
      if (b && c.health && c.health.hp < c.health.maxHp && viewerTeam === 'player') own.repair ??= { repairing: !!b.repairing };
      if (!own.hero) {
        const def = heroDefs.get(kind);
        if (def) { own.hero = def; own.cooldowns = c.ability?.cooldowns ?? {}; }
      }
    }
  }

  // Delivered Shard per second, sampled once per sim second so pause and game speed
  // cannot distort it.
  const minedSamples: number[] = [];
  let sampledSecond = -1;
  function income(): number {
    const second = Math.floor(simState.tick / SIM_TICK_RATE);
    if (second !== sampledSecond) {
      sampledSecond = second;
      // A lost refinery takes its tally with it.
      if (own.mined < (minedSamples[minedSamples.length - 1] ?? 0)) minedSamples.length = 0;
      minedSamples.push(own.mined);
      if (minedSamples.length > INCOME_WINDOW) minedSamples.shift();
    }
    const n = minedSamples.length - 1;
    return n < 1 ? 0 : (minedSamples[n]! - minedSamples[0]!) / n;
  }

  /** What the producers of `faction` are doing about `unitId`. */
  function getProducer(faction: string, unitId: string): { queued: number; progress: number; current: boolean } | null {
    let found = false, queued = 0, busy = 0, progress = 0;
    for (const e of own.producers) {
      if (e.components.faction?.faction !== faction) continue;
      found = true;
      const p = e.components.production!;
      for (const q of p.queue) if (q === unitId) queued += 1;
      if (p.current === unitId) { busy += 1; progress = Math.max(progress, p.progress); }
    }
    return found ? { queued: queued + Math.max(0, busy - 1), progress, current: busy > 0 } : null;
  }

  // ── Drawing primitives ─────────────────────────────────────────────────────
  function text(s: string, x: number, y: number, face: string, color: string, align: CanvasTextAlign = 'left', maxWidth?: number): void {
    context.font = face;
    context.fillStyle = color;
    context.textAlign = align;
    if (maxWidth === undefined) context.fillText(s, x, y); else context.fillText(s, x, y, maxWidth);
  }
  function fill(x: number, y: number, w: number, h: number, color: string, alpha = 1): void {
    context.globalAlpha = alpha;
    context.fillStyle = color;
    context.fillRect(x, y, w, h);
    context.globalAlpha = 1;
  }
  function outline(x: number, y: number, w: number, h: number, color: string, alpha = 1): void {
    context.globalAlpha = alpha;
    context.strokeStyle = color;
    context.lineWidth = 1;
    context.strokeRect(x + 0.5, y + 0.5, w - 1, h - 1);
    context.globalAlpha = 1;
  }
  function gem(x: number, y: number, r: number, light: string, dark: string): void {
    context.fillStyle = light;
    context.beginPath(); context.moveTo(x, y - r); context.lineTo(x + r * 0.8, y); context.lineTo(x, y + r); context.lineTo(x - r * 0.8, y); context.fill();
    context.fillStyle = dark;
    context.beginPath(); context.moveTo(x, y - r * 0.35); context.lineTo(x + r * 0.8, y); context.lineTo(x, y + r); context.fill();
  }
  function hex(x: number, y: number, r: number, color: string): void {
    context.strokeStyle = color; context.lineWidth = r * 0.36;
    context.beginPath();
    for (let i = 0; i < 6; i++) context.lineTo(x + Math.cos(i * Math.PI / 3 + Math.PI / 6) * r, y + Math.sin(i * Math.PI / 3 + Math.PI / 6) * r);
    context.closePath(); context.stroke();
  }
  /** Price with the Shard and cell symbols; returns the x after it. */
  function price(cost: number, cells: number, x: number, y: number, color: string, cellColor: string): number {
    gem(x + 3, y + 5, 4.5, color, color === INK.gold ? '#c98a2c' : color);
    text(String(cost), x + 9, y, font(12), color);
    let end = x + 9 + context.measureText(String(cost)).width;
    if (cells > 0) {
      hex(end + 10, y + 5, 3.6, cellColor);
      text(String(cells), end + 16, y, font(12), cellColor);
      end += 16 + context.measureText(String(cells)).width;
    }
    return end;
  }

  // The panel's metalwork is baked at display resolution and blitted: nothing in it
  // changes until the window does.
  let chrome: HTMLCanvasElement | null = null;
  let chromeKey = '';
  function chromeFor(w: number, h: number, ratio: number): HTMLCanvasElement {
    const key = `${w}|${Math.round(h)}|${ratio.toFixed(3)}`;
    if (chrome && chromeKey === key) return chrome;
    const cv = document.createElement('canvas');
    cv.width = Math.ceil(w * ratio); cv.height = Math.ceil(h * ratio);
    const c = cv.getContext('2d') as CanvasRenderingContext2D;
    c.scale(cv.width / w, cv.height / h);
    chamferedRectPath(c, 0.5, 0.5, w - 1, h - 1, 11);
    c.save();
    c.clip();
    const steel = c.createLinearGradient(0, 0, w, h);
    steel.addColorStop(0, '#1d2632'); steel.addColorStop(0.35, '#121922'); steel.addColorStop(1, '#0b0f16');
    c.fillStyle = steel; c.fillRect(0, 0, w, h);
    for (let y = 0; y < h; y += 1.5) { // brushed grain
      c.fillStyle = `rgba(190,215,240,${(0.006 + 0.022 * Math.abs(Math.sin(y * 12.9898) * 43758.5453 % 1)).toFixed(3)})`;
      c.fillRect(0, y, w, 0.75);
    }
    const plate = c.createLinearGradient(0, 0, w, 0);
    plate.addColorStop(0, accent); plate.addColorStop(1, 'rgba(20,28,38,0)');
    c.globalAlpha = 0.42; c.fillStyle = plate; c.fillRect(0, 0, w, 21); c.globalAlpha = 1;
    c.fillStyle = 'rgba(255,255,255,0.1)'; c.fillRect(0, 1, w, 1);
    c.fillStyle = 'rgba(0,0,0,0.55)'; c.fillRect(0, 21, w, 1);
    // Recessed wells: readouts above, build rows below.
    for (const [y0, y1] of [[24, 114], [143, h - 74]] as const) {
      c.fillStyle = 'rgba(3,5,9,0.5)'; c.fillRect(5, y0, w - 10, y1 - y0);
      c.fillStyle = 'rgba(0,0,0,0.6)'; c.fillRect(5, y0, w - 10, 1);
      c.fillStyle = 'rgba(200,225,245,0.09)'; c.fillRect(5, y1 - 1, w - 10, 1);
    }
    for (const [x, y] of [[w - 9, 11], [9, h - 9], [w - 9, h - 9]] as const) {
      c.fillStyle = 'rgba(0,0,0,0.7)'; c.beginPath(); c.arc(x, y + 0.6, 2.2, 0, 7); c.fill();
      c.fillStyle = 'rgba(180,200,220,0.5)'; c.beginPath(); c.arc(x, y, 1.6, 0, 7); c.fill();
    }
    c.restore();
    chamferedRectPath(c, 0.75, 0.75, w - 1.5, h - 1.5, 11);
    c.strokeStyle = 'rgba(170,200,225,0.5)'; c.lineWidth = 1.2; c.stroke();
    chrome = cv; chromeKey = key;
    return cv;
  }

  // Build pictures. Each is composed once per size and team paint, and again if a
  // better sheet has streamed in since.
  const cameos = new Map<string, HTMLCanvasElement>();
  let cameoSheets = -1, cameoRatio = 0;
  function cameo(kind: string, building: boolean, x: number, y: number, w: number, h: number, alpha = 1): void {
    const sheets = sprites.loadedSheetCount(), ratio = stage.metrics().backingW / stage.w;
    if (sheets !== cameoSheets || ratio !== cameoRatio) { cameos.clear(); cameoSheets = sheets; cameoRatio = ratio; }
    const key = `${kind}|${building ? 1 : 0}|${w}`;
    let cv = cameos.get(key);
    if (!cv) {
      cv = document.createElement('canvas');
      cv.width = Math.ceil(w * ratio); cv.height = Math.ceil(h * ratio);
      const c = cv.getContext('2d') as CanvasRenderingContext2D;
      c.scale(cv.width / w, cv.height / h);
      const g = c.createRadialGradient(w / 2, h * 0.35, 1, w / 2, h / 2, w * 0.62);
      g.addColorStop(0, '#6f8198'); g.addColorStop(0.6, '#3a485a'); g.addColorStop(1, '#1b2430');
      c.fillStyle = g; c.fillRect(0, 0, w, h);
      const size = Math.min(w, h * 1.28);
      sprites.drawIcon(c, kind, viewerTeam, building, w / 2, h / 2, size);
      // The sheets are lit for the battlefield; at this size they need more light.
      c.globalCompositeOperation = 'lighter'; c.globalAlpha = 0.45;
      sprites.drawIcon(c, kind, viewerTeam, building, w / 2, h / 2, size);
      c.globalCompositeOperation = 'source-over'; c.globalAlpha = 1;
      c.strokeStyle = 'rgba(0,0,0,0.6)'; c.lineWidth = 1; c.strokeRect(0.5, 0.5, w - 1, h - 1);
      cameos.set(key, cv);
    }
    context.globalAlpha = alpha;
    context.drawImage(cv, x, y, w, h);
    context.globalAlpha = 1;
  }

  const rects: { action: BuildAction; x: number; y: number; w: number; h: number; enabled: boolean; denyReason?: DenyReason }[] = [];

  function keyChip(key: string, x: number, y: number, on: boolean): void {
    fill(x, y, 13, 13, on ? accent : '#3a424d', on ? 0.9 : 0.6);
    text(key, x + 6.5, y + 1.5, font(11, 700), on ? '#081018' : '#9aa5b1', 'center');
  }

  interface RowView {
    kind: string; building: boolean; name: string; key?: string;
    on: boolean; hovered: boolean;
    /** 0-100 while in production. */
    progress: number;
    queued: number;
    glow?: string;
  }
  const CAMEO_W = 38;
  /** Plate, picture, name, key and production state. The caller writes the second line. */
  function drawRow(r: RowView, x: number, y: number, w: number, h: number): void {
    const tone = r.glow ?? accent;
    fill(x, y, w, h, r.on ? '#22303f' : '#161c25', r.on ? 0.95 : 0.8);
    if (r.on) fill(x, y, w, h / 2, '#ffffff', r.hovered ? 0.11 : 0.045);
    if (r.hovered && r.on) fill(x, y, w, h, tone, 0.16);
    cameo(r.kind, r.building, x + 1, y + 1, CAMEO_W, h - 2, r.on || r.progress > 0 ? 1 : 0.5);
    if (r.progress > 0) {
      // Westwood's clock: the shade sweeps off the picture as the item completes.
      context.save();
      context.beginPath(); context.rect(x + 1, y + 1, CAMEO_W, h - 2); context.clip();
      const cx = x + 1 + CAMEO_W / 2, cy = y + h / 2;
      context.fillStyle = 'rgba(4,8,14,0.68)';
      context.beginPath(); context.moveTo(cx, cy);
      context.arc(cx, cy, 30, -Math.PI / 2 + (r.progress / 100) * Math.PI * 2, Math.PI * 1.5);
      context.closePath(); context.fill();
      context.restore();
      text(`${r.progress}%`, cx, cy - 6, font(13, 700), '#ffffff', 'center');
      fill(x + CAMEO_W + 1, y + h - 3, w - CAMEO_W - 2, 2, '#000000', 0.5);
      fill(x + CAMEO_W + 1, y + h - 3, (w - CAMEO_W - 2) * r.progress / 100, 2, INK.good);
    }
    outline(x, y, w, h, r.progress > 0 ? INK.good : r.on ? tone : '#3a4552', r.hovered ? 1 : r.on ? 0.5 : 0.6);
    text(r.name, x + CAMEO_W + 6, y + 2, font(14, 600), r.on || r.progress > 0 ? INK.text : '#8a95a2', 'left', w - CAMEO_W - (r.key ? 26 : 10));
    if (r.key) keyChip(r.key, x + w - 16, y + 3, r.on);
    if (r.queued > 0) text(`×${r.queued}`, x + w - 4, y + h - 14, font(13, 700), INK.gold, 'right');
  }

  /** One-line command plate: repair, sell, strike, abilities. */
  function drawPlate(action: BuildAction, label: string, right: string, x: number, y: number, w: number, h: number, tone: string, on: boolean, filled = 0, denyReason?: DenyReason): void {
    rects.push({ action, x, y, w, h, enabled: on, denyReason });
    fill(x, y, w, h, '#161c25', 0.9);
    fill(x, y, w, h, tone, on ? 0.2 : 0.05);
    if (filled > 0) fill(x, y, w * Math.min(1, filled), h, tone, 0.18);
    fill(x, y, 3, h, tone, on ? 1 : 0.35);
    outline(x, y, w, h, tone, on ? 0.75 : 0.3);
    context.font = font(12, 600);
    const rw = right ? context.measureText(right).width + 8 : 0;
    text(label, x + 9, y + h / 2 - 6, font(13, 700), on ? INK.text : '#8a95a2', 'left', w - 16 - rw);
    if (right) text(right, x + w - 6, y + h / 2 - 5.5, font(12, 600), on ? tone : '#8a95a2', 'right');
  }

  function drawMeter(label: string, y: number, x: number, ratio: number, color: string, value: string): void {
    text(label, x, y - 1.5, font(10, 600), INK.dim);
    const bx = x + 48, bw = 63;
    fill(bx, y, bw, 7, '#000000', 0.6);
    const on = Math.round(Math.max(0, Math.min(1, ratio)) * 16);
    context.fillStyle = color;
    for (let i = 0; i < on; i++) context.fillRect(bx + 1 + i * 3.85, y + 1, 3, 5);
    text(value, x + 164, y - 2.5, font(11, 600), INK.soft, 'right', 50);
  }

  // RA's sidebar scroll arrows. Returns the new y cursor. Draws nothing when the tab
  // fits on one page, so short tabs keep their clean look.
  function drawPager(px: number, by: number, bw: number, tab: MenuTab, page: number, pages: number): number {
    if (pages <= 1) return by;
    const h = 20;
    const half = Math.floor((bw - 6) / 2);
    for (const [i, dir] of (['prev', 'next'] as const).entries()) {
      const x = px + 8 + i * (half + 6);
      const canGo = dir === 'prev' ? page > 0 : page < pages - 1;
      rects.push({ action: `page:${tab}:${dir}`, x, y: by, w: half, h, enabled: canGo });
      fill(x, by, half, h, canGo ? accent : '#2a323c', canGo ? 0.18 : 0.5);
      outline(x, by, half, h, canGo ? accent : '#3a4552', 0.7);
      const cx = x + (i ? half - 12 : 12), cy = by + h / 2, s = i ? 1 : -1;
      context.fillStyle = canGo ? accent : '#5c6672';
      context.beginPath(); context.moveTo(cx - 5, cy - 2.5 * s); context.lineTo(cx + 5, cy - 2.5 * s); context.lineTo(cx, cy + 3.5 * s); context.fill();
      text(i ? `NEXT  ${page + 1}/${pages}` : 'PREV', x + (i ? half - 22 : 22), by + 4, font(12, 700), canGo ? INK.text : '#6b7682', i ? 'right' : 'left');
    }
    return by + h + 4;
  }

  let shownCredits = -1;
  /** The full name where it fits the row, else the data's short one. Not kept until the
   *  face has loaded, since the fallback measures wider. */
  const fitted = new Map<string, string>();
  function labelFor(item: MenuItem): string {
    const hit = fitted.get(item.action);
    if (hit !== undefined) return hit;
    context.font = font(14, 600);
    const label = context.measureText(item.fullName).width <= 168 - CAMEO_W - (item.hotkey ? 26 : 10) ? item.fullName : item.name.replace(/^☢ /, '');
    if (document.fonts.check(font(14, 600))) fitted.set(item.action, label);
    return label;
  }

  return {
    // Hit-test the build buttons; returns e.g. "train:infantry" / "build:barracks",
    // or null if (sx,sy) isn't over an enabled button.
    // The sidebar panel's bounds — the renderer treats it as an edge-scroll dead
    // zone (QA: browsing build buttons dragged the camera right).
    panelRect(): { x: number; y: number; w: number; h: number } {
      return {
        x: stage.w - PANEL_W - PANEL_PAD, y: PANEL_Y,
        w: PANEL_W + PANEL_PAD, h: panelHeight() + PANEL_FOOTER_H,
      };
    },
    setTab(tab: MenuTab): void { activeTab = tab; },
    turnPage(tab: MenuTab, dir: 'prev' | 'next'): void {
      tabPage[tab] = Math.min(tabPages[tab] - 1, Math.max(0, tabPage[tab] + (dir === 'next' ? 1 : -1)));
    },
    rectOf(action: BuildAction): { x: number; y: number; w: number; h: number } | null {
      const r = rects.find(r => r.action === action);
      return r ? { x: r.x, y: r.y, w: r.w, h: r.h } : null;
    },
    anyButtonAt(sx: number, sy: number): BuildAction | null {
      // Hit-test IGNORING enabled state (v0.55: right-click cancel must land on
      // the disabled in-progress button too).
      for (const r of rects) if (sx >= r.x && sx <= r.x + r.w && sy >= r.y && sy <= r.y + r.h) return r.action;
      return null;
    },
    deniedAt(sx: number, sy: number): DenyReason | null {
      // A click on a DISABLED build button (v0.52 EVA feedback): report WHY it
      // was refused so the announcer can say the right line.
      for (const r of rects) if (!r.enabled && sx >= r.x && sx <= r.x + r.w && sy >= r.y && sy <= r.y + r.h) return r.denyReason ?? 'funds';
      return null;
    },
    buttonAt(sx: number, sy: number): BuildAction | null {
      for (const r of rects) if (r.enabled && sx >= r.x && sx <= r.x + r.w && sy >= r.y && sy <= r.y + r.h) return r.action;
      return null;
    },
    overlappingActions(): [BuildAction, BuildAction][] {
      const live = rects.filter(r => r.enabled);
      const pairs: [BuildAction, BuildAction][] = [];
      for (let i = 0; i < live.length; i++) {
        for (let j = i + 1; j < live.length; j++) {
          const a = live[i]!, b = live[j]!;
          if (a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h) pairs.push([a.action, b.action]);
        }
      }
      return pairs;
    },
    draw() {
      // World labels and objective pointers change alignment; HUD coordinates
      // are left-anchored and must not inherit that drawing state.
      context.textAlign = 'left';
      context.textBaseline = 'top';
      rects.length = 0; // rebuild the clickable rects each frame
      survey();
      const credits = Math.floor(own.credits);
      const now = Date.now();

      // ── Right-edge command panel ────────────────────────────────────────────
      const pw = PANEL_W;
      const px = stage.w - pw - PANEL_PAD;
      const py = PANEL_Y;
      const ph = panelHeight(); // classic: 8 build rows + pager + action rows + footer
      const tech = own.tech ?? { tier: 1, upgradingTo: null, ticksLeft: 0 };
      context.drawImage(chromeFor(pw, ph, stage.metrics().backingW / stage.w), px, py, pw, ph);

      text('COMMAND', px + 10, py + 4, font(14, 700), INK.text);
      text(cfg.isMuted?.() ? `MUTED · TIER ${tech.tier}` : `TIER ${tech.tier}`, px + pw - 18, py + 5, font(12, 600), INK.soft, 'right');

      // Credits roll to their new value, so spending and deliveries are both felt.
      const gap = credits - shownCredits;
      shownCredits = shownCredits < 0 || Math.abs(gap) < 2 ? credits : shownCredits + Math.sign(gap) * Math.max(1, Math.abs(gap) * 0.16);
      gem(px + 17, py + 37, 9, '#ffe39c', '#d99a35');
      text(String(Math.round(shownCredits)), px + 29, py + 26, font(25, 700), gap < -1 ? '#ffb37a' : INK.gold);
      hex(px + 136, py + 38, 6, '#7dd3fc');
      text(String(own.cells), px + 147, py + 30, font(17, 700), '#a9e3ff');
      const rate = income();
      text(rate > 0 ? `+${rate.toFixed(rate < 10 ? 1 : 0)} per second` : 'no Shard coming in', px + 10, py + 50, font(11, 600), rate > 0 ? INK.good : INK.dim);
      if (cfg.isStorm?.()) text('SHARDSTORM', px + pw - 10, py + 50, font(11, 700), Math.sin(now / 160) > -0.3 ? INK.violet : '#7f6aa8', 'right');

      const lowPower = own.supply < own.demand;
      let my = py + 66;
      drawMeter('POWER', my, px + 10, own.supply > 0 ? 1 - own.demand / own.supply * 0.999 : 0,
        own.demand * 1.25 > own.supply ? INK.gold : INK.good, `${own.supply}/${own.demand}`);
      if (lowPower && Math.sin(now / 200) > -0.2) {
        fill(px + 58, py + 65, 63, 9, '#7a1f16', 0.95);
        text('LOW POWER', px + 89.5, py + 64, font(10, 700), '#ffd2c8', 'center');
      }
      if (own.refineries) {
        const full = own.storage >= own.maxStorage;
        drawMeter('STORE', my += 12, px + 10, own.storage / Math.max(1, own.maxStorage), full ? INK.bad : INK.gold, `${Math.floor(own.storage)}/${own.maxStorage}`);
      }
      if (own.harvesters) {
        const hold = cargoCapacity * own.harvesters;
        drawMeter('CARGO', my += 12, px + 10, own.cargo / hold, INK.cyan, `${Math.floor(own.cargo)}/${hold}`);
      }
      // Resonance (XP-2): how hard the planet is watching YOU (fills per 3000 mined).
      const resonance = (own.mined % 3000) / 3000;
      drawMeter('RESONANCE', my + 12, px + 10, resonance, INK.violet, `${Math.floor(resonance * 100)}%`);

      const hover = cfg.getHover?.() ?? null;
      const over = (x: number, y: number, w: number, h: number): boolean =>
        !!hover && hover.sx >= x && hover.sx <= x + w && hover.sy >= y && hover.sy <= y + h;
      const bw = pw - 16;
      const bx = px + 8;
      // Tab row (4 tabs: BASE / DEF / UNITS / TECH).
      const tabY = py + 118, tabH = 22, tabW = Math.floor(bw / 4) - 3;
      for (const [i, [tab, label]] of ([['base', 'BASE'], ['def', 'DEF'], ['units', 'UNITS'], ['tech', 'TECH']] as const).entries()) {
        const tx0 = bx + i * (tabW + 4);
        const active = activeTab === tab;
        rects.push({ action: `tab:${tab}`, x: tx0, y: tabY, w: tabW, h: tabH, enabled: true });
        fill(tx0, tabY, tabW, tabH, active ? accent : '#1a222d', active ? 0.3 : 0.9);
        if (!active && over(tx0, tabY, tabW, tabH)) fill(tx0, tabY, tabW, tabH, accent, 0.14);
        outline(tx0, tabY, tabW, tabH, active ? accent : '#46535f', active ? 0.9 : 0.7);
        if (active) fill(tx0 + 1, tabY + tabH - 3, tabW - 2, 2, accent);
        text(label, tx0 + tabW / 2, tabY + 5, font(12, 700), active ? '#ffffff' : INK.soft, 'center');
      }
      let by = py + 146;
      // HQ tier row (STRUCT tab): tier readout + the upgrade button.
      if (activeTab === 'base') {
        const step = HQ_UPGRADES.find(u => u.toTier === tech.tier + 1);
        const upgrading = tech.upgradingTo != null;
        const cost = step?.cost ?? 0;
        const enabled = !upgrading && !!step && credits >= cost;
        rects.push({ action: 'upgrade:hq', x: bx, y: by, w: bw, h: 30, enabled });
        const total = (HQ_UPGRADES.find(u => u.toTier === tech.upgradingTo)?.seconds ?? 30) * 20;
        const progress = upgrading ? Math.max(1, Math.min(100, Math.round((1 - tech.ticksLeft / total) * 100))) : 0;
        drawRow({ kind: 'construction_yard', building: true, name: upgrading ? `Upgrading to Tier ${tech.upgradingTo}` : step ? `HQ to Tier ${step.toTier}` : 'HQ at Max Tier',
          on: enabled, hovered: over(bx, by, bw, 30), progress, queued: 0, glow: INK.gold }, bx, by, bw, 30);
        if (step && !upgrading) price(cost, 0, bx + 45, by + 16, credits >= cost ? INK.gold : INK.bad, INK.cyan);
        else text(upgrading ? `${Math.ceil(tech.ticksLeft / SIM_TICK_RATE)}s left` : 'all technology open', bx + 44, by + 16, font(11, 500), INK.dim);
        by += 34;
      }
      // TECH tab (economy depth): team-wide Refinements researched at a Processing
      // Plant. PAGED — 13 refinements at 38px overflowed the panel by ~60px and the
      // last entries were unclickable. Prerequisite/tier gates are now REFLECTED here:
      // command.ts always enforced them, so those buttons looked enabled and then
      // silently did nothing when clicked.
      if (activeTab === 'tech') {
        const refs = cfg.refinements ?? [];
        const led = simState.refinements.get(viewerTeam);
        const done = led?.done ?? [];
        const researching = led?.researching ?? null;
        const busy = researching != null;
        const perPage = 8 + Math.floor((ph - PANEL_MIN_H) / 38);
        const totalPages = Math.max(1, Math.ceil(refs.length / perPage));
        tabPages.tech = totalPages;
        if (tabPage.tech >= totalPages) tabPage.tech = 0;
        const shown = refs.slice(tabPage.tech * perPage, tabPage.tech * perPage + perPage);
        for (const r of shown) {
          const isDone = done.includes(r.id);
          const isNow = researching === r.id;
          const affordable = credits >= r.cost && own.cells >= (r.cells ?? 0);
          const blocked = cfg.refinementBlocked?.(r) ?? null;
          const enabled = !isDone && !busy && affordable && own.hasPlant && !blocked;
          rects.push({
            action: `research:${r.id}`, x: bx, y: by, w: bw, h: 34, enabled,
            denyReason: enabled || isDone ? undefined
              : blocked === 'tier' ? 'tier' : blocked ? 'prereq'
                : busy ? 'busy' : !own.hasPlant ? 'prereq' : !affordable ? 'funds' : 'prereq',
          });
          const total = Math.max(1, Math.round(r.timeSeconds * SIM_TICK_RATE));
          const progress = isNow && led ? Math.max(1, Math.min(100, Math.round((1 - led.ticksLeft / total) * 100))) : 0;
          const [artKind, artBuilding] = REFINEMENT_ART[r.effect] ?? ['processing_plant', true];
          drawRow({ kind: artKind, building: artBuilding, name: r.name, on: enabled || isDone, hovered: !isDone && over(bx, by, bw, 34), progress, queued: 0,
            glow: isDone ? INK.good : undefined }, bx, by, bw, 34);
          const pct = `${Math.round(r.value * 100)}%`;
          const hint = r.effect === 'harvest' ? `+${pct} harvest` : r.effect === 'damage' ? `+${pct} damage`
            : r.effect === 'armor' ? `-${pct} dmg taken` : r.effect === 'range' ? `+${pct} range`
              : r.effect === 'firepower' ? `+${pct} fire rate` : r.effect === 'buildTime' ? `-${pct} build time`
                : `-${pct} planet aggro`;
          const lx = bx + 44, ly = by + 18, face = font(11, 600);
          if (isDone) text(`Done · ${hint}`, lx, ly, face, INK.good, 'left', bw - 50);
          else if (isNow) text('Researching', lx, ly, face, INK.cyan);
          else if (blocked) {
            // Teach WHY it is grey instead of silently swallowing the click.
            text(blocked === 'tier' ? 'needs War Factory + Tech Lab'
              : blocked === 'faction' ? 'other faction only' : 'needs an earlier refinement', lx, ly, face, '#d0a85a', 'left', bw - 50);
          } else {
            const end = price(r.cost, r.cells ?? 0, lx, ly, credits >= r.cost ? INK.gold : INK.bad, own.cells >= (r.cells ?? 0) ? INK.cyan : INK.bad);
            text(hint, bx + bw - 5, ly, font(11, 500), INK.dim, 'right', bx + bw - 11 - end);
          }
          by += 38;
        }
        by = drawPager(px, by, bw, 'tech', tabPage.tech, totalPages);
        text(busy ? 'One refinement at a time' : own.hasPlant ? 'Permanent, team-wide' : 'Needs a Processing Plant', bx + 4, by, font(11, 500), INK.dim);
      }
      // ── Build rows, GENERATED FROM DATA (Phase C1) ──────────────────────────
      // Was three hardcoded literal arrays that reached 11 of 24 units and 14 of 25
      // structures — every other authored unit/structure (both faction heroes, the
      // Tech Lab, both superweapons) was unclickable. Paged, because 23 producible
      // units cannot fit a fixed 9-row panel.
      const allItems: MenuItem[] = activeTab === 'tech' ? []
        : itemsForTab(activeTab as MenuTab, cfg.units ?? [], cfg.structures ?? [], fid);
      const rowsPerPage = ROWS_PER_PAGE + Math.floor((ph - PANEL_MIN_H) / 34);
      const totalPages = pageCount(allItems, rowsPerPage);
      if (activeTab !== 'tech') {
        tabPages[activeTab] = totalPages;
        if (tabPage[activeTab] >= totalPages) tabPage[activeTab] = 0;
      }
      const menu = activeTab === 'tech' ? [] : pageOf(allItems, tabPage[activeTab], rowsPerPage);
      const standing = (id: string): boolean => cfg.hasStructure?.(id) ?? false;
      let tooltipFor: { item: MenuItem; y: number; missing: string[]; tierOk: boolean; shownCost: number; affordable: boolean } | null = null;
      for (const item of menu) {
        // Producer comes from DATA (`units[].producedBy`) — the same field the sim
        // uses to accept or refuse the queue entry, so the button can never promise
        // something production will drop.
        const producer = item.kind === 'train' && item.producedBy ? getProducer(item.producedBy, item.id) : null;
        // Prereq: units need their producer standing; structures need every
        // `prerequisites` entry standing.
        const missing = item.requires.filter(r => !standing(r));
        const prereqMet = item.kind === 'train' ? !!producer : missing.length === 0;
        const shownCost = item.kind === 'train' ? (cfg.unitCost?.(item.cost) ?? item.cost) : item.cost;
        const itemDemand = item.kind === 'build' ? (cfg.powerDemandOf?.(item.id) ?? 0) : 0;
        const powerWarn = itemDemand > 0 && own.supply < own.demand + itemDemand;
        const tierOk = item.tier <= tech.tier;
        const cellsOk = item.cellCost <= own.cells;
        const affordable = credits >= shownCost;
        const job = item.kind === 'build' ? simState.structureBuild.get(viewerTeam) : undefined;
        const jobMine = !!job && job.structureId === item.id;
        const jobReady = jobMine && job.ticksLeft <= 0;
        const busyOther = item.kind === 'build' && !!job && !jobMine;
        const enabled = jobReady || (affordable && prereqMet && tierOk && cellsOk && !busyOther && !jobMine);
        const hovered = over(bx, by, bw, 30);
        if (hovered) tooltipFor = { item, y: by, missing, tierOk, shownCost, affordable };
        const progress = jobMine && !jobReady && job ? Math.max(1, Math.round((1 - job.ticksLeft / job.totalTicks) * 100))
          : producer?.current ? Math.max(1, Math.floor(producer.progress)) : 0;
        const denyReason: DenyReason | undefined = enabled ? undefined
          : (busyOther || (jobMine && !jobReady)) ? 'busy'
            : !tierOk ? 'tier' : !prereqMet ? 'prereq' : !cellsOk ? 'cells' : 'funds';
        rects.push({ action: `${item.kind}:${item.id}`, x: bx, y: by, w: bw, h: 30, enabled, denyReason });
        drawRow({ kind: item.id, building: item.kind === 'build', name: labelFor(item), key: item.hotkey, on: enabled, hovered, progress,
          queued: producer?.queued ?? 0, glow: jobReady ? INK.gold : undefined }, bx, by, bw, 30);
        const lx = bx + 45, ly = by + 16;
        if (jobReady) {
          const pulse = 0.5 + 0.5 * Math.sin(now / 180);
          fill(bx + CAMEO_W + 2, by + 1, bw - CAMEO_W - 3, 28, INK.gold, 0.1 + pulse * 0.16);
          text('READY · click to place', lx - 1, ly - 1, font(12, 700), '#fff0c4', 'left', bw - 50);
        } else if (!tierOk) {
          text(`needs HQ Tier ${item.tier}`, lx - 1, ly, font(11, 600), '#d0a85a', 'left', bw - 50);
        } else if (!prereqMet) {
          // Name the MISSING building instead of just greying out — this is the
          // difference between a discoverable tech tree and a wall of dead buttons.
          const need = item.kind === 'train' ? item.producedBy ?? '' : missing[0] ?? '';
          text(`needs ${nameOf(need)}`, lx - 1, ly, font(11, 600), '#d0a85a', 'left', bw - 50);
        } else {
          const end = price(shownCost, item.cellCost, lx, ly, affordable ? INK.gold : INK.bad, cellsOk ? INK.cyan : INK.bad);
          // Predictive low-power warning: this build would exceed supply → it will idle
          // until a Power Node goes up. Shown BEFORE the player spends.
          if (powerWarn && progress === 0) text('low power', end + 8, ly, font(11, 600), '#ffa94a', 'left', bx + bw - end - 12);
        }
        by += 34;
      }
      if (activeTab !== 'tech') by = drawPager(px, by, bw, activeTab, tabPage[activeTab], totalPages);

      // ── Superweapon charge rows (Phase C3) ──────────────────────────────────
      // One row per standing superweapon: a charge bar while it recharges, a pulsing
      // FIRE button when ready. Before this the Ion Cannon was buildable scenery.
      for (const sw of (cfg.structures ?? [])) {
        if (!sw.superweapon) continue;
        const charge = simState.superweapons.get(`${viewerTeam}:${sw.id}`);
        if (!charge) continue; // not standing
        const ready = charge.ticksLeft <= 0;
        const pct = 1 - Math.max(0, charge.ticksLeft) / Math.max(1, charge.totalTicks);
        const tone = ready ? (Math.sin(now / 200) > 0 ? '#ffb27a' : '#ff7a4a') : INK.cyan;
        drawPlate(`superweapon:${sw.id}`, sw.superweapon.label, ready ? 'FIRE' : `${Math.ceil(charge.ticksLeft / SIM_TICK_RATE)}s`, bx, by, bw, 28, tone, ready, ready ? 1 : pct, 'busy');
        by += 32;
      }

      // ── Faction Strike row (XP-7) ───────────────────────────────────────────
      // The old hardcoded DEF menu carried a "☄ STRIKE" button; the data-driven
      // rewrite dropped it. Restored as an action row: T3 + 5 Cells arms a
      // 3s-telegraphed orbital splash at the next clicked point (command.ts is
      // unchanged — it always kept the intent).
      if (tech.tier >= 3) {
        drawPlate('strike:arm', 'FACTION STRIKE', '5 cells', bx, by, bw, 26, INK.violet, own.cells >= 5, 0, 'cells');
        by += 30;
      }

      // W4 hero kit: ability bar for the first selected own unit that carries a kit.
      // Action `ability:<id>[:t]` — the :t suffix tells input.ts the cast needs a point.
      for (const ab of own.hero?.abilities ?? []) {
        const ticksLeft = own.cooldowns[ab.id] ?? 0;
        const total = Math.max(1, Math.round(ab.cooldownSeconds * SIM_TICK_RATE));
        drawPlate(`ability:${ab.id}${ab.targeted ? ':t' : ''}`, `${ab.key}  ${ab.name}`, ticksLeft <= 0 ? 'READY' : `${Math.ceil(ticksLeft / SIM_TICK_RATE)}s`,
          bx, by, bw, 26, INK.cyan, ticksLeft <= 0, ticksLeft <= 0 ? 0 : 1 - ticksLeft / total);
        by += 30;
      }

      // Repair button (FG-2): shown while a damaged player building is selected.
      if (own.repair) {
        const active = own.repair.repairing;
        drawPlate('repair:toggle', active ? 'REPAIRING' : 'REPAIR', active ? 'click to stop' : 'uses credits', bx, by, bw, 26, active ? INK.good : INK.gold, true);
        by += 30;
      }

      // Sell button (v0.52, Westwood convention): shown while any own COMPLETED
      // building is selected — demolish for a 50% refund (the last-ditch classic).
      if (own.sellable) {
        drawPlate('sell:selected', 'SELL', '50% refund', bx, by, bw, 26, INK.bad, true);
        by += 30;
      }

      // Legend (footer) — yields when the rows above reach down to it (4 = the last row's gap).
      if (by - 4 <= py + ph - 68) {
        const keyOf = (id: 'attack' | 'stop' | 'army', fallback: string): string => (cfg.commandKey?.(id) ?? fallback).toUpperCase();
        for (const [i, [id, fallback, label]] of ([['attack', 'a', 'Attack'], ['stop', 's', 'Stop'], ['army', 'q', 'Army']] as const).entries()) {
          const x = bx + i * 57, y = py + ph - 68;
          rects.push({ action: `command:${id}`, x, y, w: 54, h: 23, enabled: true });
          fill(x, y, 54, 23, '#22303f');
          fill(x, y, 54, 11, '#ffffff', 0.05);
          if (over(x, y, 54, 23)) fill(x, y, 54, 23, accent, 0.25);
          outline(x, y, 54, 23, accent, 0.5);
          const key = keyOf(id, fallback);
          text(key, x + 6, y + 5, font(13, 700), accent);
          text(label, x + 8 + context.measureText(key).width + 2, y + 6, font(12, 600), INK.text, 'left', 34);
        }
        const face = font(11, 500);
        text(own.selected ? `${own.selected} selected · Shift adds` : 'Drag to select · Shift adds', bx + 2, py + ph - 41, face, INK.soft);
        text('Right-click orders · Shift queues', bx + 2, py + ph - 29, face, INK.dim, 'left', bw - 4);
        text('Home base · P pause · M mute', bx + 12, py + ph - 17, face, INK.dim, 'left', bw - 30);
      }

      // Overflow warning (below panel, hard to miss).
      if (own.refineries && own.storage >= own.maxStorage) {
        fill(px, py + ph + 4, pw, 20, '#a5281c', 0.75 + 0.2 * Math.sin(now / 220));
        text('STORAGE FULL', px + pw / 2, py + ph + 7, font(13, 700), '#ffffff', 'center');
      }

      // ── Hover tooltip (WC3 convention, Phase D2) ────────────────────────────
      // Every build button explains itself on hover: picture, cost + build time, what
      // it still requires, and a one-line purpose. Drawn LAST so it sits above every
      // other panel element.
      if (tooltipFor) {
        const { item: it, missing, tierOk, shownCost, affordable } = tooltipFor;
        const TIP_W = 226;
        const lines: { text: string; color: string }[] = [];
        if (!tierOk) lines.push({ text: `Requires HQ Tier ${it.tier}`, color: '#e0b562' });
        for (const m of missing) lines.push({ text: `Requires ${nameOf(m)}`, color: '#e0b562' });
        if (it.kind === 'train' && it.producedBy && !missing.length) lines.push({ text: `Trains at ${nameOf(it.producedBy)}`, color: INK.dim });
        context.font = font(13, 500);
        let line = '';
        for (const w of it.desc.split(' ')) {
          const probe = line ? `${line} ${w}` : w;
          if (context.measureText(probe).width > TIP_W - 20 && line) { lines.push({ text: line, color: INK.soft }); line = w; } else line = probe;
        }
        if (line) lines.push({ text: line, color: INK.soft });
        const tipH = 64 + lines.length * 15;
        const tx0 = px - TIP_W - 6;                       // left of the sidebar
        const ty0 = Math.max(8, Math.min(tooltipFor.y, stage.h - tipH - 8));
        chamferedRectPath(context, tx0, ty0, TIP_W, tipH, 8);
        context.fillStyle = 'rgba(10,14,21,0.96)'; context.fill();
        context.strokeStyle = accent; context.lineWidth = 1; context.globalAlpha = 0.6; context.stroke(); context.globalAlpha = 1;
        cameo(it.id, it.kind === 'build', tx0 + 8, ty0 + 8, 62, 44);
        text(it.fullName, tx0 + 78, ty0 + 9, font(17, 700), INK.text, 'left', TIP_W - 86);
        const end = price(shownCost, it.cellCost, tx0 + 78, ty0 + 33, affordable ? INK.gold : INK.bad, it.cellCost <= own.cells ? INK.cyan : INK.bad);
        text(`${Math.round(it.buildTimeSeconds)}s`, end + 12, ty0 + 33, font(12, 600), INK.soft);
        let ly = ty0 + 58;
        for (const l of lines) { text(l.text, tx0 + 10, ly, font(13, 500), l.color); ly += 15; }
      }
      context.textAlign = 'left';
    },
  };
}
