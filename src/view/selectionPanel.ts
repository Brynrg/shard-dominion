// ── View: selection panel + quick bar (bottom-centre) ───────────────────────────
// What a modern RTS shows for free and this game never did: who is selected, how hurt
// they are, what they are doing, and one-click access to the army, the idle harvesters,
// the hero, and the control groups. Read-only over the sim; its clicks use the same
// intents as the keyboard, so replays and lockstep see nothing new.
//
// It only appears once the window has room. At the classic 800×600 the field is too
// small to give up 120px of it, and the layout stays exactly as it was.
import type { SimState } from '../sim/state.js';
import type { EntityId } from '../sim/ids.js';
import type { UnitDef } from '../loaders/units.js';
import type { StructureDef } from '../loaders/structures.js';
import type { WeaponsFile } from '../loaders/schemas.js';
import type { SpriteBank } from './spritebank.js';
import type { Stage } from './stage.js';
import { SIM_TICK_RATE } from '../sim/loop.js';
import { TILE_SUBUNITS } from '../sim/coords.js';
import { chamferedRectPath } from './facet.js';
import { font, INK } from './theme.js';

type Entity = ReturnType<SimState['store']['all']>[number];
type Rect = { x: number; y: number; w: number; h: number };

export interface SelectionPanelConfig {
  ctx: CanvasRenderingContext2D;
  stage: Stage;
  simState: SimState;
  viewerTeam: 'player' | 'enemy';
  sprites: SpriteBank;
  units: readonly UnitDef[];
  structures: readonly StructureDef[];
  weapons: WeaponsFile;
  getHover?: () => { sx: number; sy: number } | null;
  /** Control groups (`${team}:${n}` → entity ids), from the command system. */
  getGroups?: () => ReadonlyMap<string, readonly EntityId[]>;
  /** Left edge limit (the radar) and right edge limit (the sidebar). */
  leftLimit: () => number;
  rightLimit: () => number;
}

export interface SelectionPanel {
  /** Room to show at this window size. */
  active(): boolean;
  draw(): void;
  buttonAt(sx: number, sy: number): string | null;
  /** True over the panel's background (a click there must not reach the field). */
  contains(sx: number, sy: number): boolean;
  /** Vertical space other bottom-anchored overlays must leave clear. */
  bottomInset(): number;
}

const MIN_HEIGHT_TO_SHOW = 660;
const MIN_WIDTH_TO_SHOW = 1000;
const PANEL_H = 92;
const BAR_H = 24;
const GAP = 6;
const MARGIN = 8;
const CELL = 34;

export function hpColor(ratio: number): string {
  return ratio > 0.6 ? '#5fe08a' : ratio > 0.3 ? '#ffc94d' : '#ff5a4a';
}

export function makeSelectionPanel(cfg: SelectionPanelConfig): SelectionPanel {
  const { ctx, stage, simState, viewerTeam, sprites, units, structures, weapons } = cfg;
  const unitDef = new Map(units.map(u => [u.id, u]));
  const structureDef = new Map(structures.map(s => [s.id, s]));
  const rects: (Rect & { action: string })[] = [];
  const solids: Rect[] = [];

  function active(): boolean { return stage.h >= MIN_HEIGHT_TO_SHOW || stage.w >= MIN_WIDTH_TO_SHOW; }

  function selected(): Entity[] {
    return simState.store.all().filter(e =>
      e.components.selection?.selected && e.components.faction?.team === viewerTeam && e.components.position);
  }

  function nameOf(kind: string): string {
    return unitDef.get(kind)?.name ?? structureDef.get(kind)?.name
      ?? kind.replace(/_/g, ' ').replace(/\b\w/g, c => c.toUpperCase());
  }

  function hovered(r: Rect): boolean {
    const h = cfg.getHover?.();
    return !!h && h.sx >= r.x && h.sx <= r.x + r.w && h.sy >= r.y && h.sy <= r.y + r.h;
  }

  function frame(r: Rect, cut: number): void {
    ctx.save();
    chamferedRectPath(ctx, r.x, r.y, r.w, r.h, cut);
    ctx.fillStyle = 'rgba(11,16,23,0.92)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(170,200,225,0.45)';
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.fillStyle = 'rgba(200,225,245,0.12)';
    ctx.fillRect(r.x + cut, r.y + 1, r.w - cut * 2, 1);
    ctx.restore();
  }

  /** The lit recess a portrait stands in. */
  function well(x: number, y: number, w: number, h: number): void {
    ctx.fillStyle = '#1a232f';
    ctx.fillRect(x, y, w, h);
    ctx.fillStyle = 'rgba(120,150,180,0.16)';
    ctx.beginPath(); ctx.ellipse(x + w / 2, y + h * 0.56, w * 0.46, h * 0.36, 0, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = 'rgba(160,190,215,0.22)';
    ctx.lineWidth = 1;
    ctx.strokeRect(x + 0.5, y + 0.5, w - 1, h - 1);
  }

  function bar(x: number, y: number, w: number, h: number, ratio: number, color: string): void {
    ctx.fillStyle = 'rgba(4,6,10,0.9)';
    ctx.fillRect(x, y, w, h);
    ctx.fillStyle = color;
    ctx.fillRect(x, y, w * Math.max(0, Math.min(1, ratio)), h);
  }

  function statusOf(e: Entity): string {
    const c = e.components;
    const h = c.harvest;
    if (h) {
      const verb = h.state === 'HARVEST' ? 'Mining' : h.state === 'RETURN' ? 'Returning' : h.state === 'DOCK' ? 'Unloading'
        : h.state === 'SEEK' ? 'Seeking Shard' : 'Idle';
      return `${verb} · cargo ${Math.floor(h.cargo)}`;
    }
    if (c.building) {
      const site = c.building.buildProgress ?? 100;
      if (site < 100) return `Under construction ${Math.floor(site)}%`;
      const p = c.production;
      if (p?.current) {
        const more = p.queue.length ? ` · ${p.queue.length} queued` : '';
        return `Training ${nameOf(p.current)} ${Math.floor(p.progress)}%${more}`;
      }
      if (p?.rally) return 'Rally point set';
      if (c.power && !c.power.powered) return 'Unpowered';
      return c.building.repairing ? 'Repairing' : 'Operational';
    }
    if (c.combat?.targetId != null) return 'Engaging';
    if (c.movement?.target) return c.movement.attackMove ? 'Attack-moving' : 'Moving';
    return c.combat?.stance === 'hold' ? 'Holding ground' : c.combat?.stance === 'defensive' ? 'Defending' : 'Idle';
  }

  function drawPortrait(e: Entity, cx: number, cy: number, size: number): void {
    const kind = e.components.faction?.faction ?? '';
    const team = e.components.faction?.team ?? 'neutral';
    ctx.save();
    sprites.drawIcon(ctx, kind, team, !!e.components.building, cx, cy, size);
    ctx.restore();
  }

  function drawSingle(e: Entity, r: Rect): void {
    const c = e.components;
    const kind = c.faction?.faction ?? '';
    const size = r.h - 12;
    well(r.x + 6, r.y + 6, size, size);
    ctx.save();
    ctx.beginPath(); ctx.rect(r.x + 6, r.y + 6, size, size); ctx.clip();
    drawPortrait(e, r.x + 6 + size / 2, r.y + 6 + size / 2, size * 0.94);
    ctx.restore();

    const tx = r.x + size + 18;
    const right = r.x + r.w - 12;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    const rank = c.experience?.rank ?? 0;
    ctx.font = font(19, 700);
    ctx.fillStyle = INK.text;
    ctx.fillText(nameOf(kind), tx, r.y + 7, right - tx - (rank > 0 ? 80 : 0));
    if (rank > 0) {
      const kills = `${c.experience?.kills ?? 0} kills`;
      ctx.font = font(13, 600);
      ctx.fillStyle = INK.gold;
      ctx.textAlign = 'right';
      ctx.fillText(kills, right, r.y + 11);
      const start = right - ctx.measureText(kills).width - 6;
      for (let i = 0; i < rank; i++) {
        const x = start - i * 11;
        ctx.beginPath(); ctx.moveTo(x - 9, r.y + 16); ctx.lineTo(x - 4.5, r.y + 12); ctx.lineTo(x, r.y + 16); ctx.lineTo(x, r.y + 20); ctx.lineTo(x - 4.5, r.y + 16); ctx.lineTo(x - 9, r.y + 20); ctx.fill();
      }
      ctx.textAlign = 'left';
    }

    const hp = c.health;
    if (hp) {
      const ratio = hp.hp / Math.max(1, hp.maxHp);
      const w = Math.min(240, right - tx - 90);
      bar(tx, r.y + 31, w, 8, ratio, hpColor(ratio));
      ctx.fillStyle = 'rgba(8,12,18,0.75)';
      for (let i = 1; i < 12; i++) ctx.fillRect(tx + (w * i) / 12, r.y + 31, 1, 8);
      ctx.font = font(13, 600);
      ctx.fillStyle = INK.soft;
      ctx.fillText(`${Math.ceil(hp.hp)} / ${hp.maxHp}`, tx + w + 8, r.y + 28, 86);
    }

    let sx = tx;
    const stat = (label: string, value: string): void => {
      ctx.font = font(12, 500); ctx.fillStyle = INK.dim;
      ctx.fillText(label, sx, r.y + 48);
      sx += ctx.measureText(label).width + 4;
      ctx.font = font(13, 700); ctx.fillStyle = INK.text;
      ctx.fillText(value, sx, r.y + 47);
      sx += ctx.measureText(value).width + 14;
    };
    const weapon = c.combat?.weaponId ? weapons.weapons[c.combat.weaponId] : undefined;
    if (c.armor) stat('Armor', c.armor.armorClass);
    if (weapon) {
      stat('Damage', String(weapon.damage));
      stat('Range', String(weapon.range));
      stat('Rate', `${(1 / weapon.cooldown).toFixed(1)}/s`);
    }
    if (c.movement) stat('Speed', ((c.movement.speed * SIM_TICK_RATE) / TILE_SUBUNITS).toFixed(1));
    ctx.font = font(14, 600);
    ctx.fillStyle = INK.cyan;
    ctx.fillText(statusOf(e), tx, r.y + 67, right - tx);
  }

  /** Columns for a group: two even rows where they fit, never below three across. */
  function columnsFor(count: number, maxWidth: number): number {
    return Math.min(Math.max(1, Math.floor((maxWidth - 12) / CELL)), Math.max(3, Math.ceil(count / 2)));
  }

  function drawMany(list: readonly Entity[], r: Rect): void {
    const perRow = columnsFor(list.length, r.w);
    const capacity = perRow * 2;
    const ordered = [...list].sort((a, b) =>
      (a.components.faction?.faction ?? '').localeCompare(b.components.faction?.faction ?? '') || a.id - b.id);
    const shown = ordered.slice(0, ordered.length > capacity ? capacity - 1 : capacity);
    shown.forEach((e, i) => {
      const cell: Rect = {
        x: r.x + 6 + (i % perRow) * CELL,
        y: r.y + 8 + Math.floor(i / perRow) * (CELL + 4),
        w: CELL - 3, h: CELL,
      };
      rects.push({ ...cell, action: `pick:${e.id}` });
      well(cell.x, cell.y, cell.w, cell.h);
      if (hovered(cell)) { ctx.fillStyle = 'rgba(95,227,255,0.24)'; ctx.fillRect(cell.x, cell.y, cell.w, cell.h); }
      ctx.save();
      ctx.beginPath();
      ctx.rect(cell.x, cell.y, cell.w, cell.h);
      ctx.clip();
      drawPortrait(e, cell.x + cell.w / 2, cell.y + cell.h / 2 - 2, 34);
      ctx.restore();
      const hp = e.components.health;
      if (hp) {
        const ratio = hp.hp / Math.max(1, hp.maxHp);
        bar(cell.x + 1, cell.y + cell.h - 4, cell.w - 2, 3, ratio, hpColor(ratio));
      }
    });
    if (ordered.length > shown.length) {
      const i = shown.length;
      ctx.font = font(15, 700);
      ctx.fillStyle = INK.soft;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(`+${ordered.length - shown.length}`,
        r.x + 6 + (i % perRow) * CELL + CELL / 2, r.y + 8 + Math.floor(i / perRow) * (CELL + 4) + CELL / 2);
      ctx.textAlign = 'left';
    }
  }

  /** Chips above the panel: quick-select + live control groups. */
  function drawQuickBar(x: number, y: number, maxW: number): void {
    let army = 0, idle = 0;
    let hero = false;
    for (const e of simState.store.all()) {
      const c = e.components;
      if (c.faction?.team !== viewerTeam || (c.health?.hp ?? 1) <= 0) continue;
      if (c.harvest?.state === 'IDLE') idle += 1;
      if (c.combat && !c.building) army += 1;
      if (c.faction.faction === 'warden' || c.faction.faction === 'vane') hero = true;
    }
    const chips: { label: string; action: string; color: string }[] = [];
    if (army > 0) chips.push({ label: `ARMY  ${army}`, action: 'quick:army', color: '#9fd8ee' });
    if (idle > 0) chips.push({ label: `IDLE  ${idle}`, action: 'quick:idle', color: '#ffc94d' });
    if (hero) chips.push({ label: 'HERO', action: 'quick:hero', color: '#7df0ff' });
    const groups = cfg.getGroups?.();
    if (groups) {
      for (let n = 1; n <= 9; n++) {
        const members = groups.get(`${viewerTeam}:${n}`);
        const alive = members?.filter(id => (simState.store.get(id)?.components.health?.hp ?? 0) > 0).length ?? 0;
        if (alive > 0) chips.push({ label: `${n} · ${alive}`, action: `group:${n}`, color: '#e8ecf2' });
      }
    }
    ctx.font = font(13, 700);
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'left';
    let cx = x;
    for (const chip of chips) {
      const w = Math.ceil(ctx.measureText(chip.label).width) + 14;
      if (cx + w > x + maxW) break;
      const r: Rect = { x: cx, y, w, h: BAR_H - 4 };
      rects.push({ ...r, action: chip.action });
      solids.push(r);
      ctx.fillStyle = hovered(r) ? 'rgba(48,84,104,0.95)' : 'rgba(11,16,23,0.9)';
      ctx.fillRect(r.x, r.y, r.w, r.h);
      ctx.strokeStyle = 'rgba(170,200,225,0.4)';
      ctx.lineWidth = 1;
      ctx.strokeRect(r.x + 0.5, r.y + 0.5, r.w - 1, r.h - 1);
      ctx.fillStyle = chip.color;
      ctx.fillRect(r.x, r.y, 2, r.h);
      ctx.fillText(chip.label, r.x + 7, r.y + r.h / 2 + 1);
      cx += w + 4;
    }
  }

  return {
    active,
    draw() {
      rects.length = 0;
      solids.length = 0;
      if (!active()) return;
      const left = cfg.leftLimit() + MARGIN;
      const right = cfg.rightLimit() - MARGIN;
      const w = Math.min(620, right - left);
      if (w < 240) return;
      const x = left + (right - left - w) / 2;
      const y = stage.h - PANEL_H - MARGIN;
      ctx.save();
      drawQuickBar(x, y - BAR_H - GAP + 4, w);
      const list = selected();
      if (list.length > 0) {
        // A small group gets a small panel; its left edge stays under the quick bar.
        const groupW = 12 + CELL * columnsFor(list.length, w);
        const r: Rect = { x, y, w: list.length === 1 ? w : groupW, h: PANEL_H };
        solids.push(r);
        frame(r, 10);
        if (list.length === 1) drawSingle(list[0]!, r);
        else drawMany(list, r);
      }
      ctx.restore();
    },
    buttonAt(sx, sy) {
      for (const r of rects) if (sx >= r.x && sx <= r.x + r.w && sy >= r.y && sy <= r.y + r.h) return r.action;
      return null;
    },
    contains(sx, sy) {
      return solids.some(r => sx >= r.x && sx <= r.x + r.w && sy >= r.y && sy <= r.y + r.h);
    },
    bottomInset() {
      return active() ? PANEL_H + BAR_H + GAP + MARGIN : 0;
    },
  };
}
