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
    ctx.fillStyle = 'rgba(9,12,18,0.88)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(232,236,242,0.38)';
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.restore();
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
    if (e.components.building) sprites.drawBuildingBody(ctx, kind, team, cx, cy, 0, size / sprites.BLDG);
    else sprites.drawUnit(ctx, kind, team, undefined, -Math.PI / 2, cx, cy, 0, size / sprites.U, 'idle');
    ctx.restore();
  }

  function drawSingle(e: Entity, r: Rect): void {
    const c = e.components;
    const kind = c.faction?.faction ?? '';
    const size = r.h - 12;
    ctx.fillStyle = 'rgba(0,0,0,0.35)';
    ctx.fillRect(r.x + 6, r.y + 6, size, size);
    drawPortrait(e, r.x + 6 + size / 2, r.y + 6 + size / 2, size * 0.95);

    const tx = r.x + size + 16;
    const right = r.x + r.w - 10;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.font = 'bold 13px monospace';
    ctx.fillStyle = '#f0eee5';
    ctx.fillText(nameOf(kind), tx, r.y + 8, right - tx);
    const rank = c.experience?.rank ?? 0;
    if (rank > 0) {
      ctx.fillStyle = '#ffd34d';
      ctx.textAlign = 'right';
      ctx.fillText(`${'★'.repeat(rank)} ${c.experience?.kills ?? 0}`, right, r.y + 8);
      ctx.textAlign = 'left';
    }

    const hp = c.health;
    if (hp) {
      const ratio = hp.hp / Math.max(1, hp.maxHp);
      bar(tx, r.y + 27, Math.min(190, right - tx), 7, ratio, hpColor(ratio));
      ctx.font = '11px monospace';
      ctx.fillStyle = '#cfe0ee';
      ctx.fillText(`${Math.ceil(hp.hp)} / ${hp.maxHp}`, tx + Math.min(190, right - tx) + 8, r.y + 25, Math.max(10, right - tx - 198));
    }

    const stats: string[] = [];
    if (c.armor) stats.push(c.armor.armorClass);
    const weapon = c.combat?.weaponId ? weapons.weapons[c.combat.weaponId] : undefined;
    if (weapon) {
      stats.push(`DMG ${weapon.damage}`);
      stats.push(`RNG ${weapon.range}`);
      stats.push(`${(1 / weapon.cooldown).toFixed(1)}/s`);
    }
    if (c.movement) stats.push(`SPD ${((c.movement.speed * SIM_TICK_RATE) / TILE_SUBUNITS).toFixed(1)}`);
    ctx.font = '11px monospace';
    ctx.fillStyle = '#8fa3b8';
    ctx.fillText(stats.join(' · '), tx, r.y + 44, right - tx);
    ctx.fillStyle = '#9fd8ee';
    ctx.fillText(statusOf(e), tx, r.y + 62, right - tx);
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
      ctx.fillStyle = hovered(cell) ? 'rgba(0,229,255,0.22)' : 'rgba(255,255,255,0.05)';
      ctx.fillRect(cell.x, cell.y, cell.w, cell.h);
      ctx.save();
      ctx.beginPath();
      ctx.rect(cell.x, cell.y, cell.w, cell.h);
      ctx.clip();
      // Art fills only part of its cell; infantry would otherwise be a dot at this size.
      drawPortrait(e, cell.x + cell.w / 2, cell.y + cell.h / 2 - 2, e.components.building ? 30 : 42);
      ctx.restore();
      const hp = e.components.health;
      if (hp) {
        const ratio = hp.hp / Math.max(1, hp.maxHp);
        bar(cell.x + 1, cell.y + cell.h - 4, cell.w - 2, 3, ratio, hpColor(ratio));
      }
    });
    if (ordered.length > shown.length) {
      const i = shown.length;
      ctx.font = 'bold 12px monospace';
      ctx.fillStyle = '#cfe0ee';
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
    if (army > 0) chips.push({ label: `ARMY ${army}`, action: 'quick:army', color: '#9fd8ee' });
    if (idle > 0) chips.push({ label: `IDLE ${idle}`, action: 'quick:idle', color: '#ffc94d' });
    if (hero) chips.push({ label: 'HERO', action: 'quick:hero', color: '#7df0ff' });
    const groups = cfg.getGroups?.();
    if (groups) {
      for (let n = 1; n <= 9; n++) {
        const members = groups.get(`${viewerTeam}:${n}`);
        const alive = members?.filter(id => (simState.store.get(id)?.components.health?.hp ?? 0) > 0).length ?? 0;
        if (alive > 0) chips.push({ label: `${n} · ${alive}`, action: `group:${n}`, color: '#e8ecf2' });
      }
    }
    ctx.font = 'bold 10px monospace';
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'left';
    let cx = x;
    for (const chip of chips) {
      const w = Math.ceil(ctx.measureText(chip.label).width) + 14;
      if (cx + w > x + maxW) break;
      const r: Rect = { x: cx, y, w, h: BAR_H - 4 };
      rects.push({ ...r, action: chip.action });
      solids.push(r);
      ctx.fillStyle = hovered(r) ? 'rgba(0,229,255,0.28)' : 'rgba(9,12,18,0.85)';
      ctx.fillRect(r.x, r.y, r.w, r.h);
      ctx.strokeStyle = 'rgba(232,236,242,0.3)';
      ctx.lineWidth = 1;
      ctx.strokeRect(r.x + 0.5, r.y + 0.5, r.w - 1, r.h - 1);
      ctx.fillStyle = chip.color;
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
