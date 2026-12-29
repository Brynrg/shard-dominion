// ── View: input handling → command intents queue ───────────────────────────────
// Mouse/keyboard capture wall-clock/DOM. The VIEW owns the camera, so it converts
// screen pixels → WORLD coords via the contract coord fns BEFORE queuing an intent;
// the command SimSystem then works purely in world space (it never sees the camera
// or the screen). Camera panning is a pure view action applied straight to the view
// camera — it never enters the sim.
import type { Camera, WorldPos, ScreenPos, TilePos } from '../sim/coords.js';
import { screenToWorld, screenToTile, TILE_SUBUNITS, TILE_SIZE_PX } from '../sim/coords.js';

const WORLD_PER_PX = TILE_SUBUNITS / TILE_SIZE_PX; // world units per screen px at zoom 1
const MIN_ZOOM = 0.55, MAX_ZOOM = 2.6;
import type { StructureDef } from '../loaders/structures.js';
import type { SimState } from '../sim/state.js';

/** What the shared click handlers read: a real MouseEvent, or a tap from the touch layer. */
type ClickLike = Pick<MouseEvent, 'clientX' | 'clientY' | 'button' | 'shiftKey' | 'preventDefault'>;
const LONG_PRESS_MS = 450;
const TAP_SLOP_PX = 12;

/** Command intents queued from input. All coordinates are WORLD space.
 *  `team` (FG-7): the acting side — omitted = 'player' (single-player). In
 *  multiplayer the lockstep layer tags every intent with its seat's team so ONE
 *  command system serves both players deterministically. */
export type CommandIntent = { team?: 'player' | 'enemy'; seat?: number } & (
    // W4 hero kit: cast a hero ability (F1/F2 or the HUD bar); targeted kinds carry a point.
  | { type: 'ability'; abilityId: string; target?: WorldPos }
| { type: 'select'; additive?: boolean; worldRect?: { minWx: number; minWy: number; maxWx: number; maxWy: number }; target?: WorldPos }
  | { type: 'deselect' }
  | { type: 'move'; target: WorldPos }
  // Context-sensitive right-click: the command system resolves it to attack (enemy at
  // the point), harvest (Shard tile), or move (open ground) for the selected units.
  // `queued` (v0.51): SHIFT was held — append as a waypoint instead of replacing
  // the current order (WC3-style order queueing, capped sim-side).
  | { type: 'order'; target: WorldPos; tile: TilePos; queued?: boolean }
  // Attack-move (FG-1): advance to target, HOLDING to fight anything acquired en route.
  | { type: 'attack-move'; target: WorldPos; tile: TilePos; queued?: boolean }
  // Stop (FG-1): halt selected units and drop their orders/targets.
  | { type: 'stop' }
  // Double-click (FG-1): select ALL player units of the kind at the point.
  | { type: 'select-type'; target: WorldPos }
  // Repair toggle (FG-2): flips `repairing` on the selected damaged player buildings.
  | { type: 'repair' }
  // Sell (v0.52): demolish the selected own completed buildings for a 50% refund.
  | { type: 'sell' }
  // HQ tech upgrade (XP-1): advance the Construction Yard to the next tier.
  | { type: 'upgrade-hq' }
  // XP-4: cycle stance / unload a container.
  | { type: 'stance' }
  | { type: 'unload' }
  // XP-7: the faction strike (T3 + 5 Cells) — a delayed orbital splash at a point.
  | { type: 'strike'; target: WorldPos }
  // Phase C3: fire a CHARGED superweapon structure (Ion Cannon / Resonance Device)
  // at a point. The structures shipped as data but had no command to fire them.
  | { type: 'superweapon'; structureId: string; target: WorldPos }
  | { type: 'deploy' }
  // RA build flow (v0.55): structures build in the SIDEBAR — start a job, cancel
  // it (full refund), then place the READY structure (a short on-field unfold).
  | { type: 'build-structure'; structureId: string }
  | { type: 'cancel-structure' }
  | { type: 'place-structure'; structureId: string; tile: TilePos }
  // Right-click a unit button: pop the last queued (unpaid) unit, else refund the
  // one in production.
  | { type: 'cancel-train'; unitId: string }
  // Economy depth: research a team-wide Refinement (at a Processing Plant).
  | { type: 'research'; refinementId: string }
  | { type: 'assign-group'; group: number }
  | { type: 'recall-group'; group: number }
  // Control fit-and-finish (WC3-grade): Q = the whole army, I = cycle idle
  // harvesters, O = the hero. Double-tapping any recall key centres the camera.
  | { type: 'select-army' }
  | { type: 'select-idle-harvester' }
  | { type: 'select-hero' }
  | { type: 'train'; unitId: string });

/** The command queue (view writes, command system reads). */
export interface CommandQueue {
  push(intent: CommandIntent): void;
  drain(): CommandIntent[];
}

export function makeCommandQueue(): CommandQueue {
  const queue: CommandIntent[] = [];
  return {
    push(intent: CommandIntent): void {
      queue.push(intent);
    },
    drain(): CommandIntent[] {
      const result = queue.slice();
      queue.length = 0;
      return result;
    },
  };
}

export interface InputHandlers {
  start(): void;
  stop(): void;
  /** The live drag rectangle in SCREEN pixels, for the renderer to draw (null when idle). */
  getSelectionBox(): { x: number; y: number; width: number; height: number } | null;
  /** Get the current placement mode (structureId + tile) or null if not in placement mode. */
  getPlacementMode(): { structureId: string; tile: TilePos } | null;
  /** Set placement mode for a structure (or null to cancel). */
  setPlacementMode(structureId: string | null): void;
  /** Check if a ConYard exists in the sim. */
  hasConYard(): boolean;
  /** Set the sim state reference for hasConYard check. */
  setSimState(state: SimState): void;
  /** Last cursor position (canvas px) — for the HUD's hover highlight. */
  getCursor(): ScreenPos | null;
  /** True while 'A' has armed attack-move (next click engages). */
  getAttackMoveMode(): boolean;
  hasTargetMode(): boolean;
  getCommandHint(): string | null;
  /** Held arrow keys as a unit direction (the renderer scrolls continuously). */
  getKeyPan(): { dx: number; dy: number };
}

export function makeInputHandlers(
  canvas: HTMLCanvasElement,
  camera: Camera,
  queue: CommandQueue,
  panCamera: (dx: number, dy: number) => void,
  structures: StructureDef[],
  /** Optional briefing gate: while active, the first click dismisses the briefing
   *  (and grabs focus so keyboard works, incl. inside a portal iframe) instead of
   *  issuing a select/move order. */
  briefing?: { active(): boolean; dismiss(): void },
  /** Optional radar minimap: a left-click inside it recentres the camera and is
   *  swallowed (does not select/move units on the field). */
  minimap?: { jump(sx: number, sy: number): boolean },
  /** Optional sidebar build menu: a left-click on a build button queues a unit /
   *  enters structure placement (C&C-style), instead of selecting on the field. */
  hud?: {
    buttonAt(sx: number, sy: number): string | null;
    anyButtonAt?(sx: number, sy: number): string | null;
    deniedAt?(sx: number, sy: number): 'funds' | 'tier' | 'prereq' | 'cells' | 'busy' | null;
    setTab?(tab: 'base' | 'def' | 'units' | 'tech'): void;
    turnPage?(tab: 'base' | 'def' | 'units' | 'tech', dir: 'prev' | 'next'): void;
  },
  /** Optional UI sounds: button click / selection blip / order acknowledgment. */
  sfx?: { click(): void; select(): void; ack(): void; place(): void; denied?(reason: 'funds' | 'tier' | 'prereq' | 'cells' | 'busy' | 'placement'): void },
  /** FG-7: which side this viewer commands (MP seat) — used only for the
   *  view-side camera-centre on double-tapped recall keys. */
  viewerTeam: 'player' | 'enemy' = 'player',
  /** v0.54: advisory placement validity (the ghost's check) — an invalid click
   *  refuses + keeps placement mode instead of silently consuming it. */
  canPlace?: (structureId: string, tile: TilePos) => boolean,
  /** RA build flow (v0.55): the viewer team's live sidebar job, for routing build
   *  clicks/hotkeys (start job → wait → READY → arm placement). */
  structureJob?: () => { structureId: string; ready: boolean } | null,
  /** Phase C1: build/train hotkeys come from DATA (`hotkey` on units/structures), so
   *  new content is keyboard-reachable without anyone editing this file. */
  hotkeyAction?: (key: string) => { kind: 'build' | 'train'; id: string } | null,
  /** W4: resolve F1/F2/F3 against the selected hero's kit (main.ts owns the lookup). */
  abilityForKey?: (key: string) => { id: string; targeted: boolean } | null,
  controls?: {
    enabled(): boolean;
    battlefield(): { x: number; y: number; w: number; h: number };
    visible?(pos: WorldPos): boolean;
    /** Logical stage size: the coordinate space all hit-tests work in. */
    stage?: { readonly w: number; readonly h: number };
    /** True over on-field UI that must swallow clicks (selection panel, quick bar). */
    uiAt?(sx: number, sy: number): boolean;
    /** Lowest zoom the view allows (the map must fill the window). */
    minZoom?(): number;
    /** Rebindable commands: raw key → the canonical key the switch below expects. */
    translateKey?(raw: string): string | null;
  },
  /** iron-meridian port: view-side glue the keyboard needs but the sim must never
   *  see — the radar's freshest event for Space-jump, and the quicksave round-trip. */
  hooks?: { pingAt?(): { wx: number; wy: number } | null; quickSave?(): void; quickLoad?(): void },
): InputHandlers {
  const stageW = (): number => controls?.stage?.w ?? canvas.width;
  const stageH = (): number => controls?.stage?.h ?? canvas.height;
  let selectStart: ScreenPos | null = null;
  let selectCurrent: ScreenPos | null = null;
  let placementMode: { structureId: string; tile: TilePos } | null = null;
  let simStateRef: SimState | null = null;
  let panLast: { x: number; y: number } | null = null; // middle-drag pan anchor
  let lastCursor: ScreenPos | null = null;             // for HUD hover + context cursor
  let attackMoveMode = false;                          // 'A' pressed → next click = attack-move
  let strikeArmed = false;                             // XP-7: STRIKE armed → next click targets it
  let superweaponArmed: string | null = null;          // Phase C3: armed superweapon id
  let abilityArmed: string | null = null;              // W4: targeted hero ability armed → next click is the point
  let lastClick: { at: number; sx: number; sy: number } | null = null; // dblclick detect
  let lastKeyTap: { key: string; at: number } | null = null;           // double-tap recall → centre camera
  let bookmark: { x: number; y: number } | null = null;                // ',' sets / '.' jumps (iron-meridian port)
  const heldArrows = new Set<string>();                                // continuous keyboard scroll
  let lastTouchAt = -Infinity;                                         // see onContextMenu

  function hasTargetMode(): boolean {
    return !!(placementMode || attackMoveMode || abilityArmed || superweaponArmed || strikeArmed);
  }
  function cancelTargetMode(): void {
    placementMode = null; attackMoveMode = false; abilityArmed = null;
    superweaponArmed = null; strikeArmed = false;
    selectStart = null; selectCurrent = null; lastClick = null;
    if (lastCursor) updateCursor(lastCursor);
  }
  function onBattlefield(pos: ScreenPos): boolean {
    const r = controls?.battlefield();
    if (controls?.uiAt?.(pos.sx, pos.sy)) return false;
    return !r || (pos.sx >= r.x && pos.sy >= r.y && pos.sx < r.x + r.w && pos.sy < r.y + r.h);
  }
  function blocked(): boolean { return !!briefing?.active() || controls?.enabled() === false; }
  function resetGesture(): void {
    selectStart = null; selectCurrent = null; panLast = null; lastCursor = null;
  }
  function centerOnBase(): void {
    const base = simStateRef?.store.all().find(e => e.components.faction?.team === viewerTeam
      && e.components.faction.faction === 'construction_yard');
    if (!base?.components.position) return;
    const rect = controls?.battlefield() ?? { x: 0, y: 0, w: stageW(), h: stageH() };
    const point = screenToWorld({ sx: rect.x + rect.w / 2, sy: rect.y + rect.h / 2 }, camera);
    panCamera(base.components.position.wx - point.wx, base.components.position.wy - point.wy);
  }

  // Double-tap a recall key (1-9 / Q / I / O) → centre the camera on the current
  // selection (WC3 feel). Pure view action: reads selection, writes the camera.
  function centerOnOwnSelection(): boolean {
    if (!simStateRef) return false;
    let sumX = 0, sumY = 0, n = 0;
    for (const e of simStateRef.store.all()) {
      if (!e.components.selection?.selected) continue;
      if (e.components.faction?.team !== viewerTeam) continue;
      const p = e.components.position;
      if (!p) continue;
      sumX += p.wx; sumY += p.wy; n++;
    }
    if (n === 0) return false;
    const z = camera.zoom;
    Object.assign(camera, {
      x: sumX / n - (stageW() / 2 / z) * WORLD_PER_PX,
      y: sumY / n - (stageH() / 2 / z) * WORLD_PER_PX,
      zoom: z,
    });
    return true;
  }

  /** Iron-merge camera helpers (iron-meridian port): center a world point in the
   *  live camera, in place — the same write pattern centerOnOwnSelection uses. */
  function jumpToWorld(wx: number, wy: number): void {
    const z = camera.zoom;
    Object.assign(camera, {
      x: wx - (stageW() / 2 / z) * WORLD_PER_PX,
      y: wy - (stageH() / 2 / z) * WORLD_PER_PX,
    });
  }
  /** The world point currently at the centre of the view (inverse of jumpToWorld). */
  function cameraCenter(): { x: number; y: number } {
    const z = camera.zoom;
    return {
      x: camera.x + (stageW() / 2 / z) * WORLD_PER_PX,
      y: camera.y + (stageH() / 2 / z) * WORLD_PER_PX,
    };
  }

  /** True (and swallows the intent) when this press is the second tap of a
   *  double-tap: the first tap already selected, so this one just centres. */
  function isDoubleTap(key: string): boolean {
    const now = performance.now();
    const dbl = lastKeyTap !== null && lastKeyTap.key === key && now - lastKeyTap.at < 450;
    lastKeyTap = { key, at: now };
    if (dbl) centerOnOwnSelection();
    return dbl;
  }

  // C&C-style build-button click: queue a unit or enter structure placement.
  // RA build flow (v0.55): a structure request either STARTS the sidebar job,
  // arms placement when that job is READY, or refuses while another builds.
  function requestStructure(id: string): void {
    if (!hasConYard()) return;
    const job = structureJob?.() ?? null;
    if (!job) { queue.push({ type: 'build-structure', structureId: id }); return; }
    if (job.ready && job.structureId === id) { setPlacementMode(id); return; }
    sfx?.denied?.('busy'); // one structure at a time (the RA rule)
  }

  function doBuildAction(action: string): void {
    const [kind, id] = action.split(':');
    // Selection panel + quick bar: the same intents the keyboard and field clicks use.
    if (kind === 'pick' && id) {
      const pos = simStateRef?.store.get(Number(id) as Parameters<SimState['store']['get']>[0])?.components.position;
      if (pos) queue.push({ type: 'select', target: pos });
      return;
    }
    if (kind === 'group' && id) {
      cancelTargetMode();
      if (!isDoubleTap(id)) queue.push({ type: 'recall-group', group: Number(id) });
      return;
    }
    if (kind === 'quick') {
      cancelTargetMode();
      const tap = id === 'army' ? 'q' : id === 'idle' ? 'i' : 'o';
      if (isDoubleTap(tap)) return;
      queue.push({ type: id === 'army' ? 'select-army' : id === 'idle' ? 'select-idle-harvester' : 'select-hero' });
      return;
    }
    if (kind === 'command') {
      cancelTargetMode();
      if (id === 'attack') attackMoveMode = true;
      else if (id === 'stop') queue.push({ type: 'stop' });
      else if (id === 'army') queue.push({ type: 'select-army' });
      return;
    }
    if (kind === 'strike') { cancelTargetMode(); strikeArmed = true; return; }
    // Phase C3: arm a superweapon; the next left-click on the field is the target.
    if (kind === 'superweapon' && id) { cancelTargetMode(); superweaponArmed = id; return; }
    // W4: HUD ability button — `ability:<id>:t` arms a targeted cast, otherwise cast now.
    if (kind === 'ability' && id) {
      cancelTargetMode();
      if (action.split(':')[2] === 't') abilityArmed = id; else queue.push({ type: 'ability', abilityId: id });
      return;
    }
    if (kind === 'train' && id) queue.push({ type: 'train', unitId: id });
    else if (kind === 'tab' && (id === 'base' || id === 'def' || id === 'units' || id === 'tech')) hud?.setTab?.(id);
    else if (kind === 'page') {
      // `page:<tab>:<prev|next>` — RA's sidebar scroll arrows (Phase C1). The roster
      // no longer fits one panel, so paging is part of the interface.
      const [, tab, dir] = action.split(':');
      if ((tab === 'base' || tab === 'def' || tab === 'units' || tab === 'tech') &&
          (dir === 'prev' || dir === 'next')) hud?.turnPage?.(tab, dir);
    }
    else if (kind === 'upgrade') queue.push({ type: 'upgrade-hq' });
    else if (kind === 'research' && id) queue.push({ type: 'research', refinementId: id });
    else if (kind === 'build' && id) requestStructure(id);
    else if (kind === 'repair') queue.push({ type: 'repair' });
    else if (kind === 'sell') queue.push({ type: 'sell' });
  }

  // Context cursor (C&C feel): crosshair over enemies, pointer over own units /
  // buttons, cell in placement mode, grab while panning.
  function updateCursor(pos: ScreenPos): void {
    let c = 'default';
    if (attackMoveMode || abilityArmed || superweaponArmed || strikeArmed) c = 'crosshair';
    else if (placementMode) c = 'cell';
    else if (hud?.buttonAt(pos.sx, pos.sy)) c = 'pointer';
    else if (simStateRef) {
      const w = screenToWorld(pos, camera);
      let enemy = false, own = false;
      for (const e of simStateRef.store.all()) {
        const p = e.components.position;
        if (!p || (controls?.visible && !controls.visible(p))) continue;
        if (e.components.stealth?.cloaked && e.components.faction?.team !== viewerTeam) continue;
        if (Math.hypot(p.wx - w.wx, p.wy - w.wy) < 180) { // ~0.7 tile
          const team = e.components.faction?.team;
          if (team === viewerTeam) own = true; else if (team === (viewerTeam === 'player' ? 'enemy' : 'player')) enemy = true;
        }
      }
      c = enemy ? 'crosshair' : own ? 'pointer' : 'default';
    }
    canvas.style.cursor = c;
  }

  // ── Camera: mouse-wheel zoom (to cursor) + middle-drag pan. The contract transform
  //    already applies cam.zoom, so we just mutate the live camera object. ──────────
  function zoomAt(sx: number, sy: number, factor: number): void {
    const before = screenToWorld({ sx, sy }, camera);
    const z = Math.max(MIN_ZOOM, controls?.minZoom?.() ?? 0, Math.min(MAX_ZOOM, camera.zoom * factor));
    // Keep the world point under the cursor fixed as zoom changes.
    Object.assign(camera, { x: before.wx - (sx / z) * WORLD_PER_PX, y: before.wy - (sy / z) * WORLD_PER_PX, zoom: z });
  }
  function onWheel(e: WheelEvent): void {
    e.preventDefault();
    if (blocked()) return;
    const pos = getMousePos(e);
    if (!onBattlefield(pos)) return;
    // Proportional, so a trackpad's small deltas zoom smoothly; one mouse notch (±100)
    // is the same ±12% step as before. Pixels vs lines is normalised by deltaMode.
    const delta = e.deltaMode === 1 ? e.deltaY * 33 : e.deltaY;
    zoomAt(pos.sx, pos.sy, Math.exp(-Math.max(-240, Math.min(240, delta)) * 0.00113));
  }
  function scaleXY(): { sx: number; sy: number } {
    const rect = canvas.getBoundingClientRect();
    return { sx: rect.width > 0 ? stageW() / rect.width : 1, sy: rect.height > 0 ? stageH() / rect.height : 1 };
  }
  // End a middle-drag even if the button is released outside the canvas.
  function onWindowMouseUp(e: MouseEvent): void { if (e.button === 1) panLast = null; if (e.button === 0 && e.target !== canvas) resetGesture(); }
  // Cursor left the canvas → stop edge-scroll (clear the tracked cursor).
  function onMouseLeave(): void { lastCursor = null; panLast = null; }

  function getMousePos(e: Pick<MouseEvent, 'clientX' | 'clientY'>): ScreenPos {
    const rect = canvas.getBoundingClientRect();
    // Map CSS-pixel cursor coords → the LOGICAL stage space every hit-test works in.
    // The display size and the real backing pixels both vary independently of it.
    const scaleX = rect.width > 0 ? stageW() / rect.width : 1;
    const scaleY = rect.height > 0 ? stageH() / rect.height : 1;
    return { sx: (e.clientX - rect.left) * scaleX, sy: (e.clientY - rect.top) * scaleY };
  }

  // Expose a way to set sim state reference for hasConYard check
  function setSimState(state: SimState): void {
    simStateRef = state;
  }

  function hasConYard(): boolean {
    if (!simStateRef) return false;
    for (const e of simStateRef.store.all()) {
      const faction = e.components.faction;
      if (faction?.faction === 'construction_yard' && faction.team === viewerTeam) {
        return true;
      }
    }
    return false;
  }

  function onMouseDown(e: ClickLike): void {
    if (controls?.enabled() === false) return;
    canvas.focus();
    if (e.button === 1) { // middle button → grab-drag pan
      e.preventDefault();
      panLast = { x: e.clientX, y: e.clientY };
      return;
    }
    if (e.button !== 0) return; // left button starts a select/drag
    e.preventDefault();
    // Mission-briefing screen: the first click takes command (dismiss + focus),
    // and is swallowed so it doesn't also select/move underneath the overlay.
    if (briefing?.active()) {
      briefing.dismiss();
      canvas.focus?.();
      selectStart = null;
      selectCurrent = null;
      return;
    }
    const pos = getMousePos(e);
    // Sidebar build button → queue/place; swallow (not a field select).
    const action = hud?.buttonAt(pos.sx, pos.sy);
    if (action) {
      sfx?.click();
      doBuildAction(action);
      selectStart = null;
      selectCurrent = null;
      return;
    }
    // A DISABLED build button (v0.52): refuse audibly (EVA says why) + swallow —
    // a refused build click must never fall through and select on the field.
    const deny = hud?.deniedAt?.(pos.sx, pos.sy);
    if (deny) {
      sfx?.denied?.(deny);
      selectStart = null;
      selectCurrent = null;
      return;
    }
    // Radar click → jump the camera; swallow so it doesn't select/move on the field.
    if (minimap?.jump(pos.sx, pos.sy)) {
      selectStart = null;
      selectCurrent = null;
      return;
    }
    if (!onBattlefield(pos)) return;
    selectStart = pos;
    selectCurrent = pos;
    // Snap the placement tile to the click point (so click-to-place lands where clicked).
    if (placementMode) placementMode.tile = screenToTile(pos, camera);
  }

  function onMouseMove(e: Pick<MouseEvent, 'clientX' | 'clientY'>): void {
    if (blocked()) { resetGesture(); return; }
    if (panLast) { // middle-drag pan: shift the camera opposite the drag (grab feel)
      const s = scaleXY();
      const dx = (e.clientX - panLast.x) * s.sx, dy = (e.clientY - panLast.y) * s.sy;
      panLast = { x: e.clientX, y: e.clientY };
      Object.assign(camera, { x: camera.x - (dx * WORLD_PER_PX) / camera.zoom, y: camera.y - (dy * WORLD_PER_PX) / camera.zoom, zoom: camera.zoom });
      return;
    }
    const pos = getMousePos(e);
    lastCursor = pos;
    // The placement ghost follows the cursor on hover (no button required).
    if (placementMode) placementMode.tile = screenToTile(pos, camera);
    if (!selectStart) { updateCursor(pos); return; }
    selectCurrent = pos;
  }

  function onMouseUp(e: ClickLike): void {
    if (blocked()) { resetGesture(); return; }
    if (e.button === 1 || panLast) { panLast = null; return; } // end middle-drag pan
    if (!selectStart) return;
    e.preventDefault();
    const start = selectStart;
    const released = getMousePos(e);
    selectStart = null;
    selectCurrent = null;

    const dragDistance = Math.hypot(released.sx - start.sx, released.sy - start.sy);
    // A plain click off the field is nothing. A drag that started on the field and ends
    // over a panel is still a box: stop it at the field's edge instead of discarding it.
    if (!onBattlefield(released) && dragDistance < 5) return;
    const field = controls?.battlefield();
    const end: ScreenPos = field ? {
      sx: Math.max(field.x, Math.min(field.x + field.w, released.sx)),
      sy: Math.max(field.y, Math.min(field.y + field.h, released.sy)),
    } : released;
    if (dragDistance < 5) {
      // Single click → check if in placement mode
      if (placementMode) {
        // RA feel (v0.54): clicking a RED (invalid) tile refuses audibly and KEEPS
        // the ghost in hand — the player repositions instead of re-pressing the
        // hotkey. The view check is advisory; the sim validator stays authoritative.
        if (canPlace && !canPlace(placementMode.structureId, placementMode.tile)) {
          sfx?.denied?.('placement');
        } else {
          queue.push({ type: 'place-structure', structureId: placementMode.structureId, tile: placementMode.tile });
          sfx?.place();
          setPlacementMode(null); // Exit placement mode after placing
        }
      } else if (abilityArmed) {
        // W4: the armed hero ability resolves at the clicked point.
        queue.push({ type: 'ability', abilityId: abilityArmed, target: screenToWorld(start, camera) });
        sfx?.ack();
        abilityArmed = null;
      } else if (superweaponArmed) {
        // Phase C3: the armed superweapon fires at the clicked point.
        queue.push({ type: 'superweapon', structureId: superweaponArmed, target: screenToWorld(start, camera) });
        sfx?.ack();
        superweaponArmed = null;
      } else if (strikeArmed) {
        // XP-7: the armed STRIKE fires at the clicked point.
        queue.push({ type: 'strike', target: screenToWorld(start, camera) });
        sfx?.ack();
        strikeArmed = false;
      } else if (attackMoveMode) {
        // Attack-move click: advance-and-engage toward the point (Shift = queue).
        queue.push({ type: 'attack-move', target: screenToWorld(start, camera), tile: screenToTile(start, camera), queued: e.shiftKey || undefined });
        sfx?.ack();
        attackMoveMode = false;
      } else {
        // Single click → select; a fast second click nearby = select-all-of-type.
        const now = performance.now();
        if (!e.shiftKey && lastClick && now - lastClick.at < 350 &&
            Math.hypot(start.sx - lastClick.sx, start.sy - lastClick.sy) < 12) {
          queue.push({ type: 'select-type', target: screenToWorld(start, camera) });
          lastClick = null;
        } else {
          queue.push({ type: 'select', target: screenToWorld(start, camera), additive: e.shiftKey || undefined });
          lastClick = e.shiftKey ? null : { at: now, sx: start.sx, sy: start.sy };
        }
        sfx?.select();
      }
    } else {
      // Box drag → convert BOTH corners to world (the view owns the camera) and
      // select inside the resulting world rect. The command system stays screen-blind.
      const a = screenToWorld(start, camera);
      const b = screenToWorld(end, camera);
      queue.push({
        type: 'select',
        additive: e.shiftKey || undefined,
        worldRect: {
          minWx: Math.min(a.wx, b.wx),
          minWy: Math.min(a.wy, b.wy),
          maxWx: Math.max(a.wx, b.wx),
          maxWy: Math.max(a.wy, b.wy),
        },
      });
      sfx?.select();
    }
  }

  function onContextMenu(e: ClickLike, fromTouchLayer = false): void {
    e.preventDefault();
    // Mobile browsers raise their own contextmenu on long-press; the touch layer
    // already handled that press, and must not issue the order twice.
    if (!fromTouchLayer && performance.now() - lastTouchAt < 800) return;
    if (blocked()) return;
    if (hasTargetMode()) { cancelTargetMode(); return; }
    // RA (v0.55): right-click on a sidebar button CANCELS — a structure job
    // (full refund, incl. READY) or the last queued copy of a unit. Uses the
    // any-state hit-test: the in-progress button is disabled but must respond.
    const rpos = getMousePos(e);
    const raction = hud?.anyButtonAt?.(rpos.sx, rpos.sy);
    if (raction) {
      const [kind, id] = raction.split(':');
      if (kind === 'build') {
        if (structureJob?.()?.structureId === id) { queue.push({ type: 'cancel-structure' }); sfx?.click(); setPlacementMode(null); }
        return; // a right-click on the sidebar never becomes a field order
      }
      if (kind === 'train' && id) { queue.push({ type: 'cancel-train', unitId: id }); sfx?.click(); return; }
      return;
    }
    if (!onBattlefield(rpos)) return;
    // If in placement mode, cancel it; otherwise issue a context-sensitive order
    // (the command system decides attack / harvest / move from what's at the point).
    if (placementMode) {
      setPlacementMode(null);
    } else {
      const pos = getMousePos(e);
      queue.push({ type: 'order', target: screenToWorld(pos, camera), tile: screenToTile(pos, camera), queued: e.shiftKey || undefined });
      // RA feel (v0.53): acknowledge only when the viewer HAS a selection — an
      // empty right-click stays silent (the sim likewise draws no marker).
      let anySelected = false;
      if (simStateRef) {
        for (const en of simStateRef.store.all()) {
          if (en.components.selection?.selected && en.components.faction?.team === viewerTeam) { anySelected = true; break; }
        }
      }
      if (anySelected) sfx?.ack();
    }
  }

  const onNativeContextMenu = (e: MouseEvent): void => onContextMenu(e);

  function onKeyDown(e: KeyboardEvent): void {
    // macOS sends no keyup for keys released while Cmd is down: a held arrow would stick.
    if (e.key === 'Meta') clearHeld();
    // Mission over (controls disabled) with a targeting mode still armed: main's
    // hotkey yields Escape to us, so cancel here or Escape does nothing at all.
    if (e.key === 'Escape' && !briefing?.active() && controls?.enabled() === false && hasTargetMode()) {
      e.preventDefault(); cancelTargetMode(); return;
    }
    if (blocked() || e.defaultPrevented) return;
    const target = e.target;
    if (target instanceof HTMLElement && (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT|BUTTON)$/.test(target.tagName))) return;
    if ((e.ctrlKey || e.metaKey || e.altKey) && !(/^[1-9]$/.test(e.key) && !e.altKey)) return;
    if (e.repeat) { if (e.key.startsWith('Arrow')) e.preventDefault(); return; }
    if (e.key.startsWith('Arrow')) heldArrows.add(e.key); // the renderer scrolls while held
    const pan = 64; // world units per keypress
    let dx = 0;
    let dy = 0;
    // Rebound commands arrive here as their canonical key. A default key whose command
    // moved elsewhere comes back null and skips straight to the build hotkeys below.
    const key = controls?.translateKey ? controls.translateKey(e.key) ?? '' : e.key;
    switch (key) {
      case 'ArrowLeft': dx = -pan; break;
      case 'ArrowRight': dx = pan; break;
      case 'ArrowUp': dy = -pan; break;
      case 'ArrowDown': dy = pan; break;
      case 'd': // Deploy MCV to Construction Yard
        e.preventDefault();
        queue.push({ type: 'deploy' });
        return;
      case 'D': // Deploy MCV to Construction Yard (case-insensitive)
        e.preventDefault();
        queue.push({ type: 'deploy' });
        return;
      case 'x': // Cycle stance (XP-4)
      case 'X':
        e.preventDefault();
        queue.push({ type: 'stance' });
        break;
      case 'u': // Unload a container (XP-4)
      case 'U':
        e.preventDefault();
        queue.push({ type: 'unload' });
        break;
      case 'Home':
        e.preventDefault(); centerOnBase(); return;
      case 'Escape':
        e.preventDefault(); cancelTargetMode(); return;
      case 'F1': case 'F2': case 'F3': {
        // W4 hero kit: cast the selected hero's ability; targeted kinds arm the next click.
        const ab = abilityForKey?.(e.key);
        if (!ab) return;
        e.preventDefault();
        cancelTargetMode();
        if (ab.targeted) abilityArmed = ab.id; else queue.push({ type: 'ability', abilityId: ab.id });
        return;
      }
      case 'a': // Attack-move: next left-click = advance-and-engage (C&C/WC3 'A')
      case 'A':
        e.preventDefault();
        cancelTargetMode();
        attackMoveMode = true;
        if (lastCursor) updateCursor(lastCursor);
        return;
      case 's': // Stop: halt selected units, drop orders + targets
      case 'S':
        e.preventDefault();
        cancelTargetMode();
        queue.push({ type: 'stop' });
        sfx?.ack();
        return;
      case 'q': // Select the whole army (every combat unit) — double-tap centres
      case 'Q':
        e.preventDefault();
        cancelTargetMode();
        if (!isDoubleTap('q')) queue.push({ type: 'select-army' });
        return;
      case 'i': // Cycle idle harvesters (the WC3 idle-worker button) — double-tap centres
      case 'I':
        e.preventDefault();
        cancelTargetMode();
        if (!isDoubleTap('i')) queue.push({ type: 'select-idle-harvester' });
        return;
      case 'o': // Select the hero — double-tap centres on them
      case 'O':
        e.preventDefault();
        cancelTargetMode();
        if (!isDoubleTap('o')) queue.push({ type: 'select-hero' });
        return;
      case '1': case '2': case '3': case '4': case '5':
      case '6': case '7': case '8': case '9': {
        const group = parseInt(e.key, 10);
        e.preventDefault();
        if (e.ctrlKey || e.metaKey) {
          // Ctrl/Meta+digit → assign the selection to that group
          queue.push({ type: 'assign-group', group });
        } else if (!isDoubleTap(e.key)) {
          // digit → recall the group; a second tap within 450ms centres the camera
          queue.push({ type: 'recall-group', group });
        }
        return;
      }
      case ' ': // Last-event jump (iron-meridian port): freshest radar ping, else army, else base.
        e.preventDefault();
        { const p = hooks?.pingAt?.();
          if (p) jumpToWorld(p.wx, p.wy);
          else if (!centerOnOwnSelection()) centerOnBase(); }
        return;
      case ',': // Set the camera bookmark to wherever the view is looking now.
        e.preventDefault(); bookmark = cameraCenter(); return;
      case '.': // Jump to bookmark; before the first set this behaves like Home.
        e.preventDefault();
        if (bookmark) jumpToWorld(bookmark.x, bookmark.y); else centerOnBase();
        return;
      case 'F5': // Quicksave — the same payload the pause menu writes (FG-6 format).
        e.preventDefault(); hooks?.quickSave?.(); return;
      case 'F9': // Quickload — only for THIS mission; a foreign board would replace it.
        e.preventDefault(); hooks?.quickLoad?.(); return;
      default: {
        // Phase C1: build/train hotkeys are DATA. Each key used to need its own
        // hardcoded case here, so a new unit stayed unreachable from the keyboard
        // until someone edited this switch — 13 of 24 units never got one.
        const hit = hotkeyAction?.(e.key);
        if (hit) {
          e.preventDefault();
          if (hit.kind === 'build') requestStructure(hit.id);
          else queue.push({ type: 'train', unitId: hit.id });
        }
        return;
      }
    }
    e.preventDefault();
    panCamera(dx, dy); // pure view action — never enters the sim
  }

  function onKeyUp(e: KeyboardEvent): void { heldArrows.delete(e.key); }
  function clearHeld(): void { heldArrows.clear(); }
  function getKeyPan(): { dx: number; dy: number } {
    if (blocked()) return { dx: 0, dy: 0 };
    const dx = (heldArrows.has('ArrowRight') ? 1 : 0) - (heldArrows.has('ArrowLeft') ? 1 : 0);
    const dy = (heldArrows.has('ArrowDown') ? 1 : 0) - (heldArrows.has('ArrowUp') ? 1 : 0);
    const len = Math.hypot(dx, dy) || 1;
    return { dx: dx / len, dy: dy / len };
  }

  // ── Touch: tap selects or orders · long-press orders · one-finger drag box-selects ·
  //    two fingers pan and pinch-zoom · two-finger tap deselects. Everything funnels
  //    into the same click handlers, so touch can never diverge from the mouse rules.
  const touches = new Map<number, { x: number; y: number }>();
  let touchMode: 'none' | 'tap' | 'box' | 'gesture' = 'none';
  let touchOrigin: { x: number; y: number } | null = null;
  let longPress: number | undefined;
  let pinch: { dist: number; cx: number; cy: number; at: number; moved: boolean } | null = null;

  const fakeClick = (x: number, y: number, button: number): ClickLike =>
    ({ clientX: x, clientY: y, button, shiftKey: false, preventDefault: () => undefined });
  function pinchOf(): { dist: number; cx: number; cy: number } {
    const [a, b] = [...touches.values()];
    return { dist: Math.hypot(a!.x - b!.x, a!.y - b!.y), cx: (a!.x + b!.x) / 2, cy: (a!.y + b!.y) / 2 };
  }
  function clearLongPress(): void {
    if (longPress !== undefined) window.clearTimeout(longPress);
    longPress = undefined;
  }
  /** The nearest thing the viewer can see under a finger is theirs. An enemy beside your
   *  own unit must read as the enemy, or a tap in a close fight drops the selection. */
  function ownEntityNearestAt(world: WorldPos): boolean {
    let best = 200;
    let own = false;
    for (const en of simStateRef?.store.all() ?? []) {
      const p = en.components.position;
      const team = en.components.faction?.team;
      if (!p || !team || team === 'neutral') continue;
      if (controls?.visible && !controls.visible(p)) continue;
      if (en.components.stealth?.cloaked && team !== viewerTeam) continue;
      const d = Math.hypot(p.wx - world.wx, p.wy - world.wy);
      if (d < best) { best = d; own = team === viewerTeam; }
    }
    return own;
  }
  function hasOwnSelection(): boolean {
    return (simStateRef?.store.all() ?? []).some(en => en.components.selection?.selected && en.components.faction?.team === viewerTeam);
  }
  // No hover and no right button on touch: with units selected, a tap on anything but
  // your own units is the order; otherwise a tap is a plain click.
  function touchTap(x: number, y: number): void {
    const pos = getMousePos({ clientX: x, clientY: y });
    const plain = briefing?.active() || hasTargetMode() || !!hud?.anyButtonAt?.(pos.sx, pos.sy)
      || !onBattlefield(pos) || minimap?.jump(pos.sx, pos.sy)
      || !hasOwnSelection() || ownEntityNearestAt(screenToWorld(pos, camera));
    if (plain) {
      onMouseDown(fakeClick(x, y, 0));
      onMouseUp(fakeClick(x, y, 0));
    } else {
      onContextMenu(fakeClick(x, y, 2), true);
    }
  }
  function onPointerDown(e: PointerEvent): void {
    if (e.pointerType !== 'touch') return;
    e.preventDefault(); // also stops the browser's emulated mouse events for this touch
    lastTouchAt = performance.now();
    canvas.setPointerCapture?.(e.pointerId);
    touches.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (touches.size === 1) {
      touchMode = 'tap';
      touchOrigin = { x: e.clientX, y: e.clientY };
      clearLongPress();
      longPress = window.setTimeout(() => {
        longPress = undefined;
        if (touchMode !== 'tap' || !touchOrigin) return;
        touchMode = 'none';
        navigator.vibrate?.(12);
        onContextMenu(fakeClick(touchOrigin.x, touchOrigin.y, 2), true);
      }, LONG_PRESS_MS);
    } else if (touches.size === 2) {
      clearLongPress();
      selectStart = null; selectCurrent = null; // a started box yields to the gesture
      touchMode = 'gesture';
      pinch = { ...pinchOf(), at: performance.now(), moved: false };
    }
  }
  function onPointerMove(e: PointerEvent): void {
    if (e.pointerType !== 'touch' || !touches.has(e.pointerId)) return;
    touches.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (touchMode === 'gesture' && touches.size >= 2 && pinch) {
      if (blocked()) return;
      const now = pinchOf();
      const s = scaleXY();
      if (Math.hypot(now.cx - pinch.cx, now.cy - pinch.cy) > 3 || Math.abs(now.dist - pinch.dist) > 3) pinch.moved = true;
      Object.assign(camera, {
        x: camera.x - ((now.cx - pinch.cx) * s.sx * WORLD_PER_PX) / camera.zoom,
        y: camera.y - ((now.cy - pinch.cy) * s.sy * WORLD_PER_PX) / camera.zoom,
        zoom: camera.zoom,
      });
      if (pinch.dist > 0) {
        const at = getMousePos({ clientX: now.cx, clientY: now.cy });
        zoomAt(at.sx, at.sy, now.dist / pinch.dist);
      }
      pinch = { ...now, at: pinch.at, moved: pinch.moved };
    } else if (touchMode === 'tap' && touchOrigin) {
      if (Math.hypot(e.clientX - touchOrigin.x, e.clientY - touchOrigin.y) <= TAP_SLOP_PX) return;
      clearLongPress();
      touchMode = 'box';
      onMouseDown(fakeClick(touchOrigin.x, touchOrigin.y, 0));
      onMouseMove({ clientX: e.clientX, clientY: e.clientY });
    } else if (touchMode === 'box') {
      onMouseMove({ clientX: e.clientX, clientY: e.clientY });
    }
  }
  function onPointerUp(e: PointerEvent): void {
    if (e.pointerType !== 'touch' || !touches.has(e.pointerId)) return;
    lastTouchAt = performance.now();
    touches.delete(e.pointerId);
    clearLongPress();
    if (touchMode === 'tap') touchTap(e.clientX, e.clientY);
    else if (touchMode === 'box') onMouseUp(fakeClick(e.clientX, e.clientY, 0));
    else if (touchMode === 'gesture' && pinch && !pinch.moved && performance.now() - pinch.at < 300 && !blocked()) {
      queue.push({ type: 'deselect' });
      pinch.moved = true; // the second finger lifting must not deselect again
    }
    // A third finger lifting changes which pair is measured: re-anchor, or the camera jumps.
    if (touchMode === 'gesture' && touches.size >= 2 && pinch) pinch = { ...pinchOf(), at: pinch.at, moved: pinch.moved };
    if (touches.size === 0) {
      touchMode = 'none'; touchOrigin = null; pinch = null;
      lastCursor = null; // touch has no hover: nothing may edge-scroll after it
    } else if (touchMode !== 'gesture') {
      touchMode = 'none';
    }
  }
  function onPointerCancel(e: PointerEvent): void {
    touches.delete(e.pointerId);
    clearLongPress();
    if (touches.size === 0) { touchMode = 'none'; touchOrigin = null; pinch = null; resetGesture(); }
  }

  // Expose placement mode control
  function setPlacementMode(structureId: string | null): void {
    if (structureId) {
      cancelTargetMode();
      // Find the structure definition
      const structure = structures.find((s) => s.id === structureId);
      if (structure) {
        // Start placement mode at center of screen
        const centerScreen: ScreenPos = { sx: stageW() / 2, sy: stageH() / 2 };
        const tile = screenToTile(centerScreen, camera);
        placementMode = { structureId, tile };
      }
    } else {
      placementMode = null;
    }
  }

  function getPlacementMode(): { structureId: string; tile: TilePos } | null {
    return placementMode;
  }

  return {
    start(): void {
      canvas.addEventListener('pointerdown', onPointerDown);
      canvas.addEventListener('pointermove', onPointerMove);
      canvas.addEventListener('pointerup', onPointerUp);
      canvas.addEventListener('pointercancel', onPointerCancel);
      window.addEventListener('keyup', onKeyUp);
      window.addEventListener('blur', clearHeld);
      canvas.addEventListener('mousedown', onMouseDown);
      canvas.addEventListener('mousemove', onMouseMove);
      canvas.addEventListener('mouseup', onMouseUp);
      canvas.addEventListener('contextmenu', onNativeContextMenu);
      canvas.addEventListener('wheel', onWheel, { passive: false });
      canvas.addEventListener('mouseleave', onMouseLeave);
      window.addEventListener('mouseup', onWindowMouseUp);
      window.addEventListener('blur', resetGesture);
      window.addEventListener('keydown', onKeyDown);
    },
    stop(): void {
      canvas.removeEventListener('pointerdown', onPointerDown);
      canvas.removeEventListener('pointermove', onPointerMove);
      canvas.removeEventListener('pointerup', onPointerUp);
      canvas.removeEventListener('pointercancel', onPointerCancel);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', clearHeld);
      canvas.removeEventListener('mousedown', onMouseDown);
      canvas.removeEventListener('mousemove', onMouseMove);
      canvas.removeEventListener('wheel', onWheel);
      canvas.removeEventListener('mouseleave', onMouseLeave);
      window.removeEventListener('mouseup', onWindowMouseUp);
      window.removeEventListener('blur', resetGesture);
      canvas.removeEventListener('mouseup', onMouseUp);
      canvas.removeEventListener('contextmenu', onNativeContextMenu);
      window.removeEventListener('keydown', onKeyDown);
    },
    getSelectionBox() {
      if (!selectStart || !selectCurrent) return null;
      return {
        x: Math.min(selectStart.sx, selectCurrent.sx),
        y: Math.min(selectStart.sy, selectCurrent.sy),
        width: Math.abs(selectCurrent.sx - selectStart.sx),
        height: Math.abs(selectCurrent.sy - selectStart.sy),
      };
    },
    setPlacementMode,
    getPlacementMode,
    hasConYard,
    setSimState,
    getCursor: () => lastCursor,
    getKeyPan,
    getAttackMoveMode: () => attackMoveMode,
    hasTargetMode,
    getCommandHint: () => placementMode ? 'Place structure · Right-click / Esc cancels'
      : attackMoveMode ? 'ATTACK-MOVE · Click ground · Shift queues'
      : abilityArmed ? 'TARGET ABILITY · Right-click / Esc cancels'
      : superweaponArmed || strikeArmed ? 'TARGET STRIKE · Right-click / Esc cancels' : null,
  };
}
