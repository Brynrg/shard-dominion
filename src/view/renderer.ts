// ── View: canvas renderer, camera, rAF driver ─────────────────────────────────
// Wall-clock + rAF live here; the sim itself never reads wall-clock.
import type { SimState } from '../sim/state.js';
import type { Camera, WorldPos, TilePos } from '../sim/coords.js';
import { worldToScreen, tileToWorldCenter, worldToTile } from '../sim/coords.js';
import { TILE_SIZE_PX, TILE_SUBUNITS } from '../sim/coords.js';
import { accumulate, runTick, STEP_MS, type SimSystem } from '../sim/loop.js';
import { makeHUD } from './hud.js';
import { validatePlacement, type ConfirmationMarker } from '../sim/systems/command.js';
import type { StructureDef } from '../loaders/structures.js';
import type { WeaponsFile } from '../loaders/schemas.js';
import type { Refinement } from '../loaders/refinements.js';
import type { Onboarding } from './onboarding.js';
import type { EntityId } from '../sim/ids.js';
import { makeSpriteBank, paintsFor, ON_FOOT, type BuildingLook, type SpriteBank, type UnitAnim } from './spritebank.js';
import { makeGround } from './ground.js';
import { makeFog } from './fog.js';
import { makeFx, shotStyle, type DeathKind, type ImpactKind } from './fx.js';
import { font, INK } from './theme.js';
import { hpColor, makeSelectionPanel } from './selectionPanel.js';
import type { Stage } from './stage.js';
import {
  hashStr, chamferedRectPath,
  buildCrackNetwork, drawCrackNetwork, type CrackBranch,
} from './facet.js';

/** Terrain as the radar shows it. The field itself is painted by ground.ts. */
const RADAR_TERRAIN: Record<string, string> = {
  SAND: '#4a4350', DEEP_SAND: '#3d3745', DUNE: '#544a54', ROCK: '#34333e', SHARD: '#8f6be0', IMPASSABLE: '#15161d',
};
const RADAR_TERRAIN_FALLBACK = '#3a3a40';

// ── Team accent palette — "Obsidian Bloom" faction shape language (§ FACTION
// SHAPE LANGUAGE): default 1v1 is Concord (player) vs Emberhand (enemy); XP-3
// faction skins can override either side to Shardborn via playerPalette/enemyPalette
// upstream. Kept in sync with scripts/art-gen/kit.mjs PALETTES.
interface TeamStyle { hull: string; hullDark: string; accent: string; stripe: string; }
const TEAM: Record<string, TeamStyle> = {
  player: { hull: '#c7d6e8', hullDark: '#2a2f38', accent: '#4fd6ff', stripe: '#4fd6ff' }, // Concord
  enemy:  { hull: '#ff6a2b', hullDark: '#211a17', accent: '#ffb23e', stripe: '#ffb23e' }, // Emberhand
};
const NEUTRAL_TEAM: TeamStyle = { hull: '#8a8f98', hullDark: '#33363c', accent: '#ffcf4a', stripe: '#ffffff' };

// ── Grafted designator tag lookup (faction id → 2-letter stencil code) ────────
const DESIGNATOR: Record<string, string> = {
  construction_yard: 'CY', barracks: 'BK', refinery: 'RF', power_node: 'PW',
  war_factory: 'WF', defense_turret: 'DT', aa_turret: 'AA', radar: 'RD',
  processing_plant: 'PP', skypad: 'SK', wall: 'WL', gate: 'GT', bunker: 'BN',
  infirmary: 'IF', machine_shop: 'MS', derrick: 'DK', relay: 'RL', wreck: 'WK', spore_tower: 'ST',
  concrete_slab: 'SL', generic_structure: 'GN',
  assault_tank: 'AT', scout_vehicle: 'SV', longbow: 'LB', skimmer_apc: 'AP',
  gunship: 'GS', harvester: 'HV', infantry: 'IN', rocket_trooper: 'RT', vehicle: 'VH',
  warden: 'WD', ghostwalker: 'GW', vane: 'VN', riftmaw: 'RM',
};
function designatorFor(kind: string): string { return DESIGNATOR[kind] ?? kind.slice(0, 2).toUpperCase(); }

// A calm green-cyan: pure yellow fought with the HUD gold.
const SELECTION_COLOR = '#7df0c0';
const ATTACK_COLOR = '#ff7a55';
const RALLY_COLOR = '#ffd98a';

/** How high aircraft ride above their shadow, game px. */
const AIR_LIFT = 16;
/** Vehicles that roll on tracks, and so leave them. */
const TRACKED = new Set(['assault_tank', 'medium_tank', 'super_heavy_tank', 'harvester', 'longbow', 'howitzer', 'mcv', 'tempest', 'transport_apc']);
const WALLS = new Set(['wall', 'gate', 'heavy_gate']);
const NO_APRON = new Set(['wall', 'gate', 'heavy_gate', 'concrete_slab', 'wreck', 'derrick', 'relay', 'spore_tower']);

type Entity = ReturnType<SimState['store']['all']>[number];

export interface ViewConfig {
  getCommandHint?: () => string | null;
  canvas: HTMLCanvasElement;
  /** Logical layout size + real display pixels (see stage.ts). */
  stage: Stage;
  /** Player camera/effects preferences (view-only). */
  getPrefs?: () => { screenShake: boolean; edgeScroll: boolean; scrollSpeed: number };
  /** Held arrow keys as a unit direction, for continuous keyboard scrolling. */
  getKeyPan?: () => { dx: number; dy: number };
  /** Control groups from the command system, for the quick bar. */
  getGroups?: () => ReadonlyMap<string, readonly EntityId[]>;
  simState: SimState;
  systems: readonly SimSystem[];
  mapWidth: number;
  mapHeight: number;
  /** Live confirmation markers owned by the command system (view draws them). */
  confirmationMarkers?: readonly ConfirmationMarker[];
  /** The live drag rectangle in SCREEN pixels from input (view draws it). */
  getSelectionBox?: () => { x: number; y: number; width: number; height: number } | null;
  /** Placement mode info from input (structureId + tile). */
  getPlacementMode?: () => { structureId: string; tile: TilePos } | null;
  /** Structures lookup for placement validation. */
  structures?: StructureDef[];
  /** Victory result accessor for rendering VICTORY/DEFEAT banner. */
  getVictory?: () => { over: boolean; winner: 'player' | 'enemy' | null } | null;
  /** Weapons lookup for combat unit glyph rendering. */
  weapons?: WeaponsFile;
  /** Fog accessor: returns visible and explored tile sets. If undefined, treat all visible (no regression). */
  getFog?: () => { visible: Set<string>; explored: Set<string> };
  /** Onboarding overlay (briefing + objectives). While its briefing is active the
   *  sim is paused so the player reads the mission before anything moves. */
  onboarding?: Onboarding;
  /** World position of the objective (enemy base). Marked on the radar + pointed to
   *  by an off-screen arrow so the goal is always obvious. */
  objectiveWorld?: WorldPos;
  /** Cursor position (canvas px) for hover-highlighting the sidebar build buttons. */
  getHover?: () => { sx: number; sy: number } | null;
  /** Harvester cargo capacity (economyConstants) — passed to the HUD cargo bar. */
  cargoCapacity?: number;
  /** Audio engine — the FX diff emits sound events alongside particles (view-only). */
  audio?: {
    shot(rocket: boolean): void; explosion(big: boolean): void; trainReady(): void;
    dock(): void; baseUnderAttack(): void; harvesterUnderAttack(): void;
  };
  /** Sim time scale: 1 = normal, 0 = paused, 2 = double speed. Render continues. */
  getTimeScale?: () => number;
  /** Lockstep (FG-7): return false to HOLD the sim at this tick (waiting on the
   *  remote bundle). Render continues; accumulated time is discarded. */
  canRunTick?: (tick: number) => boolean;
  /** Lockstep (FG-7): called immediately BEFORE each tick runs — the injection
   *  point for scheduled local+remote command bundles. */
  onBeforeTick?: (tick: number) => void;
  /** Lockstep (FG-7): called immediately AFTER a tick ran (bundle flush + hash). */
  onAfterTick?: (tick: number) => void;
  /** The side this screen belongs to (FG-7 seats; default 'player'). */
  viewerTeam?: 'player' | 'enemy';
  /** Live mute state for the HUD chip (M toggles). */
  isMuted?: () => boolean;
  /** Faction-adjusted unit price (QA BUG-2): label + affordability match what's charged. */
  unitCost?: (base: number) => number;
  /** Structure power demand lookup (QA BUG-4): drives the ⚡ low-power warning on build buttons. */
  powerDemandOf?: (structureId: string) => number;
  /** Phase C1: the sidebar is generated from these (see view/buildMenu.ts). */
  hudUnits?: readonly import('../loaders/units.js').UnitDef[];
  hudStructures?: readonly import('../loaders/structures.js').StructureDef[];
  hasStructure?: (structureId: string) => boolean;
  refinementBlocked?: (r: import('../loaders/refinements.js').Refinement) => 'prereq' | 'tier' | 'faction' | null;
  /** XP-3: viewer's faction id (asymmetric build menu). */
  playerFactionId?: string;
  refinements?: readonly Refinement[];
  /** XP-5: Shardstorm active (view tint + HUD chip). */
  isStorm?: () => boolean;
  /** Faction palettes (FG-6): override the default team styles. */
  playerPalette?: { hull: string; hullDark: string; accent: string; stripe: string };
  enemyPalette?: { hull: string; hullDark: string; accent: string; stripe: string };
  /** Enemy faction id (XP-3 skins: delivered faction re-renders beat team paint). */
  enemyFactionId?: string;
  /** The key a sidebar command currently answers to (rebindable). */
  commandKey?: (id: 'attack' | 'stop' | 'army') => string;
  /** A11y colorblind assist: draw team shape markers (○ own / ▲ hostile) on units. */
  getTeamShapes?: () => boolean;
}

export interface View {
  start(): void;
  stop(): void;
  getCamera(): Camera;
  setCamera(cam: Camera): void;
  /** Center the camera on a world position (mission boot centers on the HQ). */
  centerOn(wx: number, wy: number): void;
  /** v0.63: glide the camera to a world position (scripted mission beats). */
  panTo(wx: number, wy: number): void;
  /** Freshest attack ping for the Space last-event jump; null while the radar is quiet. */
  latestAttackPing(): { wx: number; wy: number } | null;
  /** The radar minimap rect in canvas pixels (for input hit-testing). */
  minimapRect(): { x: number; y: number; w: number; h: number };
  /** If (sx,sy) is inside the minimap, recentre the camera there and return true. */
  minimapJump(sx: number, sy: number): boolean;
  /** Hit-test the sidebar build buttons; returns "train:infantry" / "build:barracks" / null. */
  hudButtonAt(sx: number, sy: number): string | null;
  hudAnyButtonAt(sx: number, sy: number): string | null;
  hudDeniedAt(sx: number, sy: number): 'funds' | 'tier' | 'prereq' | 'cells' | 'busy' | null;
  /** Switch the sidebar tab (XP-1: STRUCT / UNITS). */
  hudSetTab(tab: 'base' | 'def' | 'units' | 'tech'): void;
  hudTurnPage(tab: 'base' | 'def' | 'units' | 'tech', dir: 'prev' | 'next'): void;
  /** The live rect of a sidebar button by action id (gates + tools). */
  hudButtonRect(action: string): { x: number; y: number; w: number; h: number } | null;
  hudOverlaps(): [string, string][];
  /** The sprite bank (exposed for the real-asset loader + tests). */
  readonly spriteBank: SpriteBank;
  /** Playable battlefield in canvas pixels (excludes the command sidebar + objective banner). */
  battlefieldRect(): { x: number; y: number; w: number; h: number };
  /** True over on-field UI (selection panel, quick bar) that must swallow field clicks. */
  uiAt(sx: number, sy: number): boolean;
  /** The lowest zoom at which the map still fills the view. */
  zoomFloor(): number;
}

export function makeView(cfg: ViewConfig): View {
  const { canvas, stage, simState, systems, mapWidth, mapHeight, confirmationMarkers, getSelectionBox, getPlacementMode, structures = [], getVictory, getFog, weapons = { matrix: {}, weapons: {} }, onboarding, objectiveWorld, getHover, cargoCapacity, audio, getTimeScale } = cfg;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas 2D context not available');

  // Initial camera centered on the map
  const mapCenterWorld = tileToWorldCenter({ tx: Math.floor(mapWidth / 2), ty: Math.floor(mapHeight / 2) });
  // v0.63 eased camera pan (scripted panCamera beats): a short ease-out glide
  // instead of a cut. Any manual camera change cancels it. View-only state.
  let panAnim: { fromX: number; fromY: number; toX: number; toY: number; start: number; ms: number } | null = null;
  // v0.63 attack pings: where own entities took damage, for the radar (classic RTS
  // "under attack" blip). Throttled per area; expiry on the animation clock.
  const attackPings: { wx: number; wy: number; until: number }[] = [];
  const PING_FRAMES = 60 * 4;
  // Space-jump wants WHERE the freshest action was. Refreshed pings keep their slot
  // but bump `until`, so freshest = max until, not last pushed (expired ones are
  // pruned by the radar draw each frame).
  function latestAttackPing(): { wx: number; wy: number } | null {
    let best: { wx: number; wy: number; until: number } | null = null;
    for (const pg of attackPings) if (!best || pg.until > best.until) best = pg;
    return best ? { wx: best.wx, wy: best.wy } : null;
  }
  const camera: Camera = {
    x: mapCenterWorld.wx - (stage.w / 2) * (TILE_SUBUNITS / TILE_SIZE_PX),
    y: mapCenterWorld.wy - (stage.h / 2) * (TILE_SUBUNITS / TILE_SIZE_PX),
    zoom: 1,
  };

  let running = false;
  let accMs = 0;
  let lastTime = performance.now();
  /** 60 Hz-equivalent animation tick derived from elapsed view wall-clock (not rAF count). */
  let animTick = 0;
  let frameDtMs = 1000 / 60;
  let animationDtMs = 0;
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  /** View-owned pose per entity: hull heading, gun heading, and where it last left a
   *  track. Never written to SimState. */
  interface Pose { hull: number; aim: number; trackX: number; trackY: number }
  const poseById = new Map<EntityId, Pose>();

  // Use ctx as non-null after the check
  const context = ctx as CanvasRenderingContext2D;

  // Pre-bake the directional sprite bank once (S7-2). Units get DIRS fixed-lit
  // facings; buildings get a lit body. Animated accents are drawn live on top.
  const teamStyles: Record<string, TeamStyle> = {
    player: cfg.playerPalette ?? TEAM.player!,
    enemy: cfg.enemyPalette ?? TEAM.enemy!,
  };
  const sprites = makeSpriteBank(teamStyles, NEUTRAL_TEAM, weapons);
  // Each side wears its own faction's paint, and the two never match.
  {
    const own = cfg.viewerTeam ?? 'player';
    const foe = own === 'player' ? 'enemy' : 'player';
    const paint = paintsFor(cfg.playerFactionId, cfg.enemyFactionId);
    sprites.setFactionIds({ [own]: paint.own, [foe]: paint.foe });
  }
  // Create HUD (clickable C&C-style build sidebar; getHover drives button highlight)
  const hud = makeHUD({ canvas, stage, sprites, commandKey: cfg.commandKey, simState, camera, getHover, cargoCapacity, viewerTeam: cfg.viewerTeam, isMuted: cfg.isMuted, unitCost: cfg.unitCost, powerDemandOf: cfg.powerDemandOf, playerFactionId: cfg.playerFactionId, isStorm: cfg.isStorm, refinements: cfg.refinements, units: cfg.hudUnits, structures: cfg.hudStructures, hasStructure: cfg.hasStructure, refinementBlocked: cfg.refinementBlocked });

  // Best-effort: swap in any delivered real sprite sheets (docs/ART_ASSETS_SPEC.md).
  // No manifest / missing sheets → silently stays procedural. Exposed for testing.
  // Streaming: what is on the map loads first, the rest of the roster in the background.
  {
    const present = new Set(simState.store.all().map(e => e.components.faction?.faction ?? ''));
    void sprites.loadManifest('art', sheet => present.has((sheet.split('/').pop() ?? '').split('__')[0] ?? ''));
  }
  const ground = makeGround({ simState, mapWidth, mapHeight, lowFidelity: () => stage.lowFidelity() });
  const fogField = makeFog(mapWidth, mapHeight);
  const fx = makeFx({ lowFidelity: () => stage.lowFidelity(), reducedMotion: () => reducedMotion.matches, onShake: addShake });
  void ground.load('art').then(() => { fx.setExplosionSheet(ground.atlas('explosion')); });

  const selectionPanel = makeSelectionPanel({
    ctx: context, stage, simState, viewerTeam: cfg.viewerTeam ?? 'player', sprites,
    units: cfg.hudUnits ?? [], structures: cfg.hudStructures ?? [], weapons,
    getHover, getGroups: cfg.getGroups,
    leftLimit: () => { const r = minimapRect(); return r.x + r.w; },
    rightLimit: () => hud.panelRect().x,
  });

  // ── Radar minimap (bottom-left) ─────────────────────────────────────────────
  const MM = { size: 168, margin: 12 };
  const worldW = mapWidth * TILE_SUBUNITS, worldH = mapHeight * TILE_SUBUNITS;
  let mmTerrain: HTMLCanvasElement | null = null; // cached terrain layer (baked once)

  function minimapRect(): { x: number; y: number; w: number; h: number } {
    return { x: MM.margin, y: stage.h - MM.size - MM.margin, w: MM.size, h: MM.size };
  }

  // Bake the static terrain into an off-screen canvas at map resolution once; the
  // live layer (fog + blips + viewport) is drawn over a scaled blit each frame.
  function bakeMinimapTerrain(): HTMLCanvasElement {
    const cv = document.createElement('canvas');
    cv.width = mapWidth; cv.height = mapHeight;
    const c = cv.getContext('2d') as CanvasRenderingContext2D;
    for (let ty = 0; ty < mapHeight; ty++) {
      for (let tx = 0; tx < mapWidth; tx++) {
        c.fillStyle = RADAR_TERRAIN[simState.grid.terrainAt({ tx, ty })] ?? RADAR_TERRAIN_FALLBACK;
        c.fillRect(tx, ty, 1, 1);
      }
    }
    return cv;
  }

  // XP-1: the minimap needs a living, POWERED radar on the viewer's side.
  function viewerHasRadar(): boolean {
    for (const e of simState.store.all()) {
      if (e.components.faction?.team !== (cfg.viewerTeam ?? 'player')) continue;
      if (e.components.faction?.faction !== 'radar') continue;
      if ((e.components.health?.hp ?? 0) <= 0) continue;
      if (e.components.power && e.components.power.powered === false) continue;
      return true;
    }
    return false;
  }
  // Hex-faceted radar frame (Obsidian Bloom HUD chrome), replacing the plain rect
  // backing — the CONTENT rect (x,y,w,h: terrain/fog/blips/viewport) is unchanged,
  // this only re-skins the decorative outer backing so minimapRect() hit-testing
  // and minimapJump() stay exactly as before.
  function drawRadarFrame(x: number, y: number, w: number, h: number): void {
    const l = x - 4, r = x + w + 4, top = y - 21, cut = 9;
    context.beginPath();
    context.moveTo(l + cut, top); context.lineTo(r - cut, top); context.lineTo(r, top + cut);
    context.lineTo(r, y + h + 4); context.lineTo(l, y + h + 4); context.lineTo(l, top + cut);
    context.closePath();
    context.fillStyle = '#111821'; context.fill();
    context.strokeStyle = 'rgba(170,200,225,0.5)'; context.lineWidth = 1.2; context.stroke();
    context.fillStyle = 'rgba(255,255,255,0.1)'; context.fillRect(l + cut, top + 1, r - l - cut * 2, 1);
  }

  function radarTitle(x: number, y: number): void {
    context.fillStyle = INK.text; context.font = font(13, 700); context.textAlign = 'left';
    context.textBaseline = 'alphabetic';
    context.fillText('RADAR', x + 6, y - 6);
  }
  // Snow for a radar that is not there yet. Wider than the dish, so it can be shifted.
  let staticNoise: HTMLCanvasElement | null = null;
  function radarStatic(): HTMLCanvasElement {
    if (staticNoise) return staticNoise;
    staticNoise = document.createElement('canvas');
    staticNoise.width = 248; staticNoise.height = 168;
    const c = staticNoise.getContext('2d') as CanvasRenderingContext2D;
    c.fillStyle = '#06080c'; c.fillRect(0, 0, 248, 168);
    for (let i = 0; i < 2600; i++) {
      c.fillStyle = `rgba(120,160,185,${(Math.random() * 0.16).toFixed(3)})`;
      c.fillRect(Math.random() * 248, Math.random() * 168, 2, 1);
    }
    return staticNoise;
  }

  function drawMinimap(): void {
    if (!mmTerrain) mmTerrain = bakeMinimapTerrain();
    const { x, y, w, h } = minimapRect();
    if (!viewerHasRadar()) {
      // No radar → static-dark panel (classic C&C: the map is a reward for tech).
      drawRadarFrame(x, y, w, h);
      radarTitle(x, y);
      context.drawImage(radarStatic(), Math.floor(animTick / 5) % 3 * 40, 0, 168, 168, x, y, w, h);
      context.textAlign = 'center';
      context.fillStyle = INK.soft; context.font = font(16, 700);
      context.fillText('NO SIGNAL', x + w / 2, y + h / 2 - 2);
      context.fillStyle = INK.dim; context.font = font(12, 500);
      context.fillText('Build a Radar (J, tier 2)', x + w / 2, y + h / 2 + 14);
      context.textAlign = 'left';
      return;
    }
    const fog = getFog?.();

    // Frame + backing.
    drawRadarFrame(x, y, w, h);
    radarTitle(x, y);

    // Terrain (nearest-neighbour scale so tiles stay crisp).
    const smooth = context.imageSmoothingEnabled;
    context.imageSmoothingEnabled = false;
    context.drawImage(mmTerrain, x, y, w, h);
    context.imageSmoothingEnabled = smooth;

    // Fog: the same per-tile layer the field uses (hard-edged here so tiles read).
    if (fog) {
      const layer = fogField.radar();
      const was = context.imageSmoothingEnabled;
      context.imageSmoothingEnabled = false;
      context.drawImage(layer, x, y, w, h);
      context.imageSmoothingEnabled = was;
    }

    // Entity blips, in the colours the armies actually wear.
    for (const e of visible) {
      const pos = e.components.position!;
      if (e.components.projectile) continue;
      const team = e.components.faction?.team;
      const isBldg = !!e.components.building;
      context.fillStyle = team === 'player' || team === 'enemy' ? blipColor[team] : '#d8d8d8';
      const bx = x + (pos.wx / worldW) * w, by = y + (pos.wy / worldH) * h;
      const s = isBldg ? 4 : 2.5;
      context.fillRect(bx - s / 2, by - s / 2, s, s);
    }
    // The sweep: a slow bright line, so a working radar looks like one.
    if (!reducedMotion.matches) {
      const at = (animTick % 260) / 260;
      const sweep = context.createLinearGradient(x, y + at * h - 26, x, y + at * h);
      sweep.addColorStop(0, 'rgba(110,235,255,0)'); sweep.addColorStop(1, 'rgba(110,235,255,0.16)');
      context.save(); context.beginPath(); context.rect(x, y, w, h); context.clip();
      context.fillStyle = sweep; context.fillRect(x, y + at * h - 26, w, 26);
      context.restore();
    }

    // Objective marker: the enemy base you must destroy (always shown — it's the goal).
    if (objectiveWorld) {
      const ox = x + (objectiveWorld.wx / worldW) * w, oy = y + (objectiveWorld.wy / worldH) * h;
      context.fillStyle = '#ff4a3d';
      context.beginPath(); context.moveTo(ox, oy - 5); context.lineTo(ox + 5, oy); context.lineTo(ox, oy + 5); context.lineTo(ox - 5, oy); context.closePath(); context.fill();
      context.strokeStyle = '#ffd34d'; context.lineWidth = 1; context.stroke();
    }

    // v0.63 attack pings: pulsing red rings where own units/buildings are being hit.
    for (let i = attackPings.length - 1; i >= 0; i--) {
      const pg = attackPings[i]!;
      const left = pg.until - animTick;
      if (left <= 0) { attackPings.splice(i, 1); continue; }
      const px = x + (pg.wx / worldW) * w, py = y + (pg.wy / worldH) * h;
      const pulse = (animTick % 40) / 40;             // 0→1 every ~0.66 s
      const alpha = Math.min(1, left / 60) * (1 - pulse * 0.6);
      context.strokeStyle = `rgba(255,74,61,${alpha.toFixed(3)})`;
      context.lineWidth = 1.5;
      context.beginPath(); context.arc(px, py, 3 + pulse * 6, 0, Math.PI * 2); context.stroke();
    }

    // Viewport rectangle (where the main camera is looking). Width scales with zoom.
    const WPP = TILE_SUBUNITS / TILE_SIZE_PX;
    const vx = x + (camera.x / worldW) * w;
    const vy = y + (camera.y / worldH) * h;
    const vw = (stage.w * WPP / camera.zoom / worldW) * w;
    const vh = (stage.h * WPP / camera.zoom / worldH) * h;
    // Clipped to the radar: a wide view near the map's far corner must not spill out of it.
    const vx0 = Math.max(x, vx), vy0 = Math.max(y, vy);
    const vx1 = Math.min(x + w, vx + vw), vy1 = Math.min(y + h, vy + vh);
    context.strokeStyle = '#ffffff'; context.lineWidth = 1;
    if (vx1 > vx0 && vy1 > vy0) context.strokeRect(vx0, vy0, vx1 - vx0, vy1 - vy0);
    context.strokeStyle = 'rgba(95,227,255,0.6)'; context.strokeRect(x - 0.5, y - 0.5, w + 1, h + 1);
  }

  // Off-screen pointer to the objective (enemy base) — a red chevron at the screen
  // edge + "ENEMY BASE" label, so the player always knows where the goal is.
  function drawObjectivePointer(): void {
    if (!objectiveWorld) return;
    if (getVictory?.()?.over) return;
    const s = worldToScreen(objectiveWorld, camera);
    const W = stage.w, H = stage.h;
    const onScreen = s.sx >= 0 && s.sx <= W && s.sy >= 0 && s.sy <= H;
    if (onScreen) return; // you can see the base — no arrow needed
    const cxp = W / 2, cyp = H / 2;
    const ang = Math.atan2(s.sy - cyp, s.sx - cxp);
    const px = Math.max(44, Math.min(hud.panelRect().x - 46, s.sx)); // the label must clear the sidebar too
    let py = Math.max(44, Math.min(H - 44, s.sy));
    const goals = onboarding?.objectivesBox(), radar = minimapRect();
    if (goals && px > goals.x - 46 && px < goals.x + goals.w + 46) py = Math.max(py, goals.y + goals.h + 20);
    if (px < radar.x + radar.w + 50) py = Math.min(py, radar.y - 56);
    context.save();
    context.translate(px, py);
    context.rotate(ang);
    context.fillStyle = '#ff4a3d';
    context.beginPath(); context.moveTo(13, 0); context.lineTo(-9, -10); context.lineTo(-9, 10); context.closePath(); context.fill();
    context.strokeStyle = '#ffd34d'; context.lineWidth = 1.5; context.stroke();
    context.restore();
    context.fillStyle = INK.gold; context.font = font(13, 700); context.textAlign = 'center'; context.textBaseline = 'top';
    context.fillText('ENEMY BASE', px, py + 12);
    context.textBaseline = 'alphabetic';
  }

  // Recentre the camera on a world point (clamped so the view stays on the map).
  function centerOn(wx: number, wy: number): void {
    panAnim = null;
    applyZoomFloor();
    // Half the view at the CURRENT zoom: radar jumps used to land off-centre once zoomed.
    const halfW = (stage.w / 2) * (TILE_SUBUNITS / TILE_SIZE_PX) / camera.zoom;
    const halfH = (stage.h / 2) * (TILE_SUBUNITS / TILE_SIZE_PX) / camera.zoom;
    Object.assign(camera, { x: wx - halfW, y: wy - halfH, zoom: camera.zoom });
  }
  // v0.63: glide the camera to a world point over `ms` wall-clock milliseconds.
  function panTo(wx: number, wy: number, ms = 450): void {
    const halfW = (stage.w / 2) * (TILE_SUBUNITS / TILE_SIZE_PX) / camera.zoom;
    const halfH = (stage.h / 2) * (TILE_SUBUNITS / TILE_SIZE_PX) / camera.zoom;
    panAnim = { fromX: camera.x, fromY: camera.y, toX: wx - halfW, toY: wy - halfH, start: performance.now(), ms };
  }
  function stepPan(now: number): void {
    if (!panAnim) return;
    const t = Math.min(1, (now - panAnim.start) / panAnim.ms);
    const k = 1 - Math.pow(1 - t, 3); // ease-out cubic
    Object.assign(camera, { x: panAnim.fromX + (panAnim.toX - panAnim.fromX) * k, y: panAnim.fromY + (panAnim.toY - panAnim.fromY) * k, zoom: camera.zoom });
    clampCamera();
    if (t >= 1) panAnim = null;
  }

  // ── Camera navigation (C&C/RA): edge-scroll + clamp to the map ──────────────
  // Move the cursor to a screen edge → the view scrolls that way (works on any
  // device, unlike middle-drag). Speed is elapsed-time based so 30/60/120 Hz
  // displays pan at the same world units per second.
  let edgeSince = 0; // wall-clock when the cursor entered the edge band (0 = not in it)
  const EDGE_SCROLL_WU_PER_SEC = 11 * (TILE_SUBUNITS / TILE_SIZE_PX) * 60; // matches prior 60 Hz feel
  function keyScroll(dtMs: number): void {
    const held = cfg.getKeyPan?.();
    if (!held || (!held.dx && !held.dy) || onboarding?.briefingActive()) return;
    const spd = (EDGE_SCROLL_WU_PER_SEC * (cfg.getPrefs?.().scrollSpeed ?? 1) / camera.zoom) * (dtMs / 1000);
    panAnim = null;
    Object.assign(camera, { x: camera.x + held.dx * spd, y: camera.y + held.dy * spd, zoom: camera.zoom });
  }
  function edgeScroll(dtMs: number): void {
    if (onboarding?.briefingActive()) return;
    if (cfg.getPrefs?.().edgeScroll === false) { edgeSince = 0; return; }
    const cur = getHover?.();
    if (!cur) { edgeSince = 0; return; }
    // Dead zones (QA polish): hovering the COMMAND sidebar or the radar must not
    // scroll — the old 28px band overlapped the build buttons.
    const p = hud.panelRect();
    if (cur.sx >= p.x && cur.sx <= p.x + p.w && cur.sy >= p.y && cur.sy <= p.y + p.h) { edgeSince = 0; return; }
    const mm = minimapRect();
    if (cur.sx >= mm.x && cur.sx <= mm.x + mm.w && cur.sy >= mm.y && cur.sy <= mm.y + mm.h) { edgeSince = 0; return; }
    if (selectionPanel.contains(cur.sx, cur.sy)) { edgeSince = 0; return; }
    const M = 16;                       // edge band (px) — was 28; too grabby (QA)
    const W = stage.w, H = stage.h;
    const inBand = cur.sx <= M || cur.sx >= W - M || cur.sy <= M || cur.sy >= H - M;
    if (!inBand) { edgeSince = 0; return; }
    // Dwell: scroll only after ~180ms in the band, so drifting across an edge on the
    // way to a button doesn't yank the view.
    const now = performance.now();
    if (edgeSince === 0) { edgeSince = now; return; }
    if (now - edgeSince < 180) return;
    // Depth into the band (0 at the inner edge, 1 at the screen edge) tames overshoot.
    const depthX = cur.sx <= M ? (M - cur.sx) / M : cur.sx >= W - M ? (cur.sx - (W - M)) / M : 0;
    const depthY = cur.sy <= M ? (M - cur.sy) / M : cur.sy >= H - M ? (cur.sy - (H - M)) / M : 0;
    const spd = (EDGE_SCROLL_WU_PER_SEC * (cfg.getPrefs?.().scrollSpeed ?? 1) / camera.zoom) * (dtMs / 1000);
    let dx = 0, dy = 0;
    if (cur.sx <= M) dx = -spd * (0.45 + 0.55 * depthX);
    else if (cur.sx >= W - M) dx = spd * (0.45 + 0.55 * depthX);
    if (cur.sy <= M) dy = -spd * (0.45 + 0.55 * depthY);
    else if (cur.sy >= H - M) dy = spd * (0.45 + 0.55 * depthY);
    if (dx || dy) Object.assign(camera, { x: camera.x + dx, y: camera.y + dy, zoom: camera.zoom });
  }
  // Keep the view on the map. A viewport larger than the map centres that axis
  // instead of sliding into a black void; ordinary pan may peek a quarter-tile.
  // On a wide window a small map would sit in a black void: zoom in just enough that
  // it always fills the view (a player can still zoom in further).
  function zoomFloor(): number {
    const WPP = TILE_SUBUNITS / TILE_SIZE_PX;
    return Math.min(2.6, Math.max((stage.w * WPP) / worldW, (stage.h * WPP) / worldH));
  }
  function applyZoomFloor(): void {
    const floor = zoomFloor();
    if (camera.zoom < floor) Object.assign(camera, { x: camera.x, y: camera.y, zoom: floor });
  }
  function clampCamera(): void {
    applyZoomFloor();
    const WPP = TILE_SUBUNITS / TILE_SIZE_PX;
    const visW = (stage.w * WPP) / camera.zoom, visH = (stage.h * WPP) / camera.zoom;
    const pad = TILE_SUBUNITS * 0.25;
    // Scroll past the east edge by the sidebar's width: the last columns of every map
    // used to be stuck underneath it, unreachable for building or even for reading.
    const eastOverscroll = ((stage.w - hud.panelRect().x) * WPP) / camera.zoom;
    const southOverscroll = (selectionPanel.bottomInset() * WPP) / camera.zoom;
    const x = visW >= worldW + eastOverscroll ? (worldW - visW) / 2
      : Math.max(-pad, Math.min(worldW - visW + pad + eastOverscroll, camera.x));
    const y = visH >= worldH + southOverscroll ? (worldH - visH) / 2
      : Math.max(-pad, Math.min(worldH - visH + pad + southOverscroll, camera.y));
    if (x !== camera.x || y !== camera.y) Object.assign(camera, { x, y, zoom: camera.zoom });
  }

  // What the viewer may see of an entity: the same rule the sprites follow. Health
  // bars, rank chevrons, shells and shape markers used to skip it, so they drew over
  // the fog and gave away hidden enemies.
  function seenByViewer(e: Entity, fog: { visible: Set<string> } | undefined): boolean {
    const pos = e.components.position;
    if (!pos) return false;
    if (e.components.stealth?.cloaked && e.components.faction?.team !== (cfg.viewerTeam ?? 'player')) return false;
    if (!fog) return true;
    const t = worldToTile(pos);
    return fog.visible.has(`${t.tx},${t.ty}`);
  }
  // The sub-tick position sprites render at. Overlays drawn at the raw 20 Hz position
  // visibly stutter against a 60 Hz sprite.
  function interpolated(e: Entity, pos: WorldPos): WorldPos {
    const prev = simState.prevPositions.get(e.id);
    if (!prev) return pos;
    const alpha = Math.min(1, accMs / STEP_MS);
    return { wx: prev.wx + (pos.wx - prev.wx) * alpha, wy: prev.wy + (pos.wy - prev.wy) * alpha };
  }

  function battlefieldRect(): { x: number; y: number; w: number; h: number } {
    const p = hud.panelRect();
    const top = 40; // objective banner strip
    return { x: 0, y: top, w: Math.max(0, p.x), h: Math.max(0, stage.h - top) };
  }

  // ── What this viewer sees, gathered once per frame ──────────────────────────
  // Every overlay needs the same list, and store.all() copies the whole army each call.
  const visible: Entity[] = [];
  const layerOf = (e: Entity): number => (e.components.building ? 0 : e.components.movement?.flying ? 2 : 1);
  function gatherVisible(): void {
    visible.length = 0;
    const fog = getFog?.();
    for (const e of simState.store.all()) if (seenByViewer(e, fog)) visible.push(e);
    // Structures, then ground troops, then aircraft; within each, nearer the bottom last.
    visible.sort((a, b) => layerOf(a) - layerOf(b)
      || a.components.position!.wy - b.components.position!.wy || a.id - b.id);
  }
  const blipColor = (() => {
    const hue = { player: '#62b6ff', enemy: '#ff5a4a', shardborn: '#4fe0b0' } as const;
    const paint = paintsFor(cfg.playerFactionId, cfg.enemyFactionId);
    const own = cfg.viewerTeam ?? 'player';
    return own === 'player' ? { player: hue[paint.own], enemy: hue[paint.foe] } : { player: hue[paint.foe], enemy: hue[paint.own] };
  })();

  // ── Battle effects ──────────────────────────────────────────────────────────
  // Shots, hits, deaths and new buildings are found by comparing one sim tick with the
  // last; fx.ts turns them into light and smoke. Nothing here writes to the sim.
  interface LastSeen { wx: number; wy: number; team: string; kind: string; big: boolean; air: boolean; hull: number;
    /** Set for a shell in flight: what it was, and where it was going. */
    shell: string | null; tx: number; ty: number }
  const lastSeen = new Map<EntityId, LastSeen>();
  const prevCooldown = new Map<EntityId, number>();
  const firingUntil = new Map<EntityId, number>();     // render-frame deadline for the §0.6 fire strip
  const prevHp = new Map<EntityId, number>();          // player damage → under-attack alerts
  const prevHarvest = new Map<EntityId, string>();     // DOCK→SEEK transition → deposit chime
  const unfinished = new Set<EntityId>();
  /** Where each shell left the barrel, for the height of its arc. */
  const shellFrom = new Map<EntityId, { wx: number; wy: number }>();
  let fxSeeded = false;

  /** Burnt-out vehicles. They smoke, then sink into the ground. */
  interface Hulk { kind: string; team: string; wx: number; wy: number; hull: number; life: number }
  const hulks: Hulk[] = [];
  const HULK_TICKS = 60 * 16;
  /** Ruins that keep smoking after the building is gone. */
  const embers: { wx: number; wy: number; spread: number; life: number }[] = [];

  // Screen shake: only for heavy things dying on screen, and only a little. A common
  // event that shook would be noise; respects reduced-motion and the player's setting.
  let shake = 0;
  function addShake(amount: number, wx: number, wy: number): void {
    if (reducedMotion.matches || cfg.getPrefs?.().screenShake === false) return;
    const p = worldToScreen({ wx, wy }, camera);
    if (p.sx < 0 || p.sy < 0 || p.sx > stage.w || p.sy > stage.h) return;
    shake = Math.min(8, shake + amount);
  }

  const footprintOf = new Map(structures.map(s => [s.id, s.footprint.w]));
  const HEROES = new Set(['warden', 'vane', 'ghostwalker']);
  const spriteWidth = (kind: string, big: boolean): number =>
    big ? (footprintOf.get(kind) ?? 1) * TILE_SIZE_PX * 1.15 : ON_FOOT.has(kind) ? 20 : kind === 'super_heavy_tank' ? 48 : 36;

  function onDeath(info: LastSeen): void {
    if (info.shell) {
      const type = weapons.weapons[info.shell]?.type;
      const kind: ImpactKind = type === 'SIEGE' ? 'siege' : 'shell';
      fx.impact(kind, info.tx, info.ty);
      ground.scar(kind === 'siege' ? 'crater' : 'scorch', info.tx, info.ty, kind === 'siege' ? 46 : 22, Math.random() * 6.28, kind === 'siege' ? 0.75 : 0.4);
      audio?.explosion(false);
      return;
    }
    const size = spriteWidth(info.kind, info.big);
    const kind: DeathKind = info.big ? 'building' : info.air ? 'aircraft' : HEROES.has(info.kind) ? 'hero' : ON_FOOT.has(info.kind) ? 'infantry' : 'vehicle';
    fx.destroy(kind, info.wx, info.wy, size, info.air ? AIR_LIFT : 0);
    audio?.explosion(info.big);
    const turn = Math.random() * 6.28;
    if (kind === 'building') {
      ground.scar('scorch', info.wx, info.wy, size * 2, 0, 0.9);
      ground.scar('rubble', info.wx, info.wy, size * 1.25, turn, 1);
      if (!WALLS.has(info.kind)) embers.push({ wx: info.wx, wy: info.wy, spread: size * 0.3, life: 60 * 9 });
    } else if (kind === 'infantry' || kind === 'hero') {
      ground.scar('scorch', info.wx, info.wy, 16, 0, 0.3);
    } else {
      ground.scar('scorch', info.wx, info.wy, size * 1.7, 0, 0.8);
      ground.scar('scrap', info.wx, info.wy, size * 1.2, turn, 0.85);
      if (!info.air) {
        hulks.push({ kind: info.kind, team: info.team, wx: info.wx, wy: info.wy, hull: info.hull, life: HULK_TICKS });
        if (hulks.length > 26) hulks.shift();
      }
    }
  }

  function onShot(e: Entity, pos: WorldPos): void {
    const combat = e.components.combat!;
    const kind = e.components.faction?.faction ?? '', team = e.components.faction?.team ?? 'neutral';
    const weapon = combat.weaponId ? weapons.weapons[combat.weaponId] : undefined;
    const victim = combat.targetId != null ? simState.store.get(combat.targetId) : undefined;
    const at = victim?.components.position ?? null;
    const pose = poseById.get(e.id);
    const angle = at ? Math.atan2(at.wy - pos.wy, at.wx - pos.wx) : pose?.aim ?? -Math.PI / 2;
    // Point the gun where the shot goes: the flash must come out of the barrel.
    if (pose) { pose.aim = angle; if (!sprites.hasTurret(kind, team)) pose.hull = angle; }
    const reach = (sprites.muzzleReach(kind, team) * TILE_SUBUNITS) / TILE_SIZE_PX;
    fx.fire(shotStyle(combat.weaponId, weapon?.type), pos.wx + Math.cos(angle) * reach, pos.wy + Math.sin(angle) * reach, angle, at,
      e.components.movement?.flying ? AIR_LIFT : 0, victim?.components.movement?.flying ? AIR_LIFT : 0);
    audio?.shot(weapon?.type === 'ROCKET');
  }

  function detectCombatFx(): void {
    const viewer = cfg.viewerTeam ?? 'player';
    const fog = getFog?.();
    // Effects and their sounds follow sight, or a hidden fight announces itself. The
    // viewer's own side always counts: a lone unit's death must still read as a death,
    // even though its tile has already gone dark by the time this runs.
    const inSight = (team: string, wx: number, wy: number): boolean => {
      if (team === viewer || !fog) return true;
      const t = worldToTile({ wx, wy });
      return fog.visible.has(`${t.tx},${t.ty}`);
    };
    for (const e of simState.store.all()) {
      const pos = e.components.position;
      if (!pos) continue;
      const team = e.components.faction?.team ?? 'neutral';
      const big = !!e.components.building;
      const proj = e.components.projectile;
      const seen = lastSeen.get(e.id);
      const hull = poseById.get(e.id)?.hull ?? -Math.PI / 2;
      if (seen) { seen.wx = pos.wx; seen.wy = pos.wy; seen.team = team; seen.hull = hull; }
      else {
        lastSeen.set(e.id, { wx: pos.wx, wy: pos.wy, team, kind: e.components.faction?.faction ?? '', big, air: !!e.components.movement?.flying, hull,
          shell: proj?.weaponId ?? null, tx: proj?.target.wx ?? 0, ty: proj?.target.wy ?? 0 });
        if (proj) shellFrom.set(e.id, { wx: pos.wx, wy: pos.wy });
      }
      if (big) {
        const done = (e.components.building?.buildProgress ?? 100) >= 100;
        if (!done) unfinished.add(e.id);
        else if (unfinished.delete(e.id) && inSight(team, pos.wx, pos.wy)) fx.settle(pos.wx, pos.wy, spriteWidth(e.components.faction?.faction ?? '', true));
      }

      // A cooldown that rose since the last tick means this one just fired.
      const cd = e.components.combat?.cooldownRemaining ?? 0;
      const prev = prevCooldown.get(e.id) ?? 0;
      if (fxSeeded && cd > prev + 0.001 && e.components.combat) {
        firingUntil.set(e.id, animTick + 24); // ~0.4s window for the fire-strip pose
        if (inSight(team, pos.wx, pos.wy)) onShot(e, pos);
      }
      // ── Audio-readability cues ───────────────────────────────────────────────
      if (fxSeeded && team === viewer) {
        // A brand-new player unit (not seeded at boot) ⇒ training complete.
        if (!prevCooldown.has(e.id) && !big && (e.components.combat || e.components.harvest)) audio?.trainReady();
        // Player entity LOST hp since last tick ⇒ under attack (engine self-throttles).
        const hp = e.components.health?.hp;
        if (hp != null) {
          const ph = prevHp.get(e.id);
          if (ph != null && hp < ph) {
            if (e.components.faction?.faction === 'harvester') audio?.harvesterUnderAttack();
            else if (big) audio?.baseUnderAttack();
            // Radar ping where it happened (one per ~6 tiles; refreshed while it continues).
            const near = attackPings.find(q => Math.hypot(q.wx - pos.wx, q.wy - pos.wy) < TILE_SUBUNITS * 6);
            if (near) near.until = animTick + PING_FRAMES;
            else attackPings.push({ wx: pos.wx, wy: pos.wy, until: animTick + PING_FRAMES });
          }
          prevHp.set(e.id, hp);
        }
        // Harvester finished depositing (DOCK → SEEK) ⇒ credits chime.
        const hs = e.components.harvest?.state;
        if (hs) {
          if (prevHarvest.get(e.id) === 'DOCK' && hs === 'SEEK') audio?.dock();
          prevHarvest.set(e.id, hs);
        }
      }
      if (fxSeeded && e.components.harvest?.state === 'HARVEST' && inSight(team, pos.wx, pos.wy) && Math.random() < 0.55) {
        fx.shards(pos.wx + (Math.random() - 0.5) * TILE_SUBUNITS * 0.7, pos.wy + (Math.random() - 0.5) * TILE_SUBUNITS * 0.5);
      }
      prevCooldown.set(e.id, cd);
    }
    // Gone since last tick: dead, or a shell that landed.
    for (const [id, info] of lastSeen) {
      if (simState.store.get(id)) continue;
      if (fxSeeded && inSight(info.team, info.shell ? info.tx : info.wx, info.shell ? info.ty : info.wy)) onDeath(info);
      lastSeen.delete(id); prevCooldown.delete(id); prevHp.delete(id); prevHarvest.delete(id); firingUntil.delete(id);
      poseById.delete(id); shellFrom.delete(id); unfinished.delete(id);
    }
    fxSeeded = true;
  }

  /** Wrecks and ruins age on the animation clock, so they stop with the game. */
  function stepRemains(ticks: number): void {
    for (let i = hulks.length - 1; i >= 0; i--) {
      const h = hulks[i]!;
      h.life -= ticks;
      if (h.life <= 0) { hulks.splice(i, 1); continue; }
      const heat = h.life / HULK_TICKS;
      if (heat > 0.35 && Math.random() < ticks * 0.075 * heat) fx.smoulder(h.wx, h.wy, 7, heat > 0.62);
    }
    for (let i = embers.length - 1; i >= 0; i--) {
      const m = embers[i]!;
      m.life -= ticks;
      if (m.life <= 0) embers.splice(i, 1);
      else if (Math.random() < ticks * 0.11) fx.smoulder(m.wx, m.wy, m.spread, m.life > 200);
    }
  }
  function drawHulks(): void {
    for (const h of hulks) {
      const p = worldToScreen(h, camera);
      if (p.sx < -80 || p.sy < -80 || p.sx > stage.w + 80 || p.sy > stage.h + 80) continue;
      context.globalAlpha = Math.min(1, h.life / 240);
      sprites.drawHulk(context, h.kind, h.team, h.hull, p.sx, p.sy, camera.zoom);
    }
    context.globalAlpha = 1;
  }

  const onScreen = (sx: number, sy: number, pad: number): boolean => sx > -pad && sy > -pad && sx < stage.w + pad && sy < stage.h + pad;
  const liftOf = (e: Entity): number => (e.components.movement?.flying ? AIR_LIFT * camera.zoom : 0);

  // Veterancy chevrons (FG-5): gold marks above ranked units; the hero stands in a halo.
  function drawRankChevrons() {
    const z = camera.zoom;
    for (const e of visible) {
      const rank = e.components.experience?.rank ?? 0;
      if (rank <= 0) continue;
      const p = worldToScreen(interpolated(e, e.components.position!), camera);
      if (!onScreen(p.sx, p.sy, 40)) continue;
      const x = p.sx + 11 * z;
      context.lineJoin = 'round';
      for (const [ink, width] of [['rgba(20,12,4,0.85)', 3.6], ['#ffd76a', 1.7]] as const) {
        context.strokeStyle = ink; context.lineWidth = width * z;
        context.beginPath();
        for (let r = 0; r < rank; r++) {
          const y = p.sy - liftOf(e) - (9 + r * 4) * z;
          context.moveTo(x - 3.6 * z, y); context.lineTo(x, y - 2.6 * z); context.lineTo(x + 3.6 * z, y);
        }
        context.stroke();
      }
    }
  }

  // Colorblind assist (a11y): when enabled, every UNIT carries a shape that tells
  // its side without hue — viewer's own = ○ above the chassis, hostile = ▲.
  // Dual-stroked (dark under light) so it reads on any hull or terrain.
  function drawTeamShapeMarkers() {
    if (!cfg.getTeamShapes?.()) return;
    const viewer = cfg.viewerTeam ?? 'player';
    for (const e of visible) {
      const team = e.components.faction?.team;
      if (!team || e.components.building) continue;
      if ((e.components.health?.hp ?? 1) <= 0) continue;
      const p = worldToScreen(interpolated(e, e.components.position!), camera);
      const r = 3.5 * camera.zoom;
      const y = p.sy - 11 * camera.zoom;
      for (const [stroke, width] of [['rgba(0,0,0,0.85)', 3.5], ['#ffffff', 1.5]] as const) {
        context.strokeStyle = stroke;
        context.lineWidth = width * camera.zoom;
        context.beginPath();
        if (team === viewer) {
          context.arc(p.sx, y, r, 0, Math.PI * 2);
        } else {
          context.moveTo(p.sx, y - r);
          context.lineTo(p.sx + r, y + r);
          context.lineTo(p.sx - r, y + r);
          context.closePath();
        }
        context.stroke();
      }
    }
  }

  // Selection is per seat in shared state: only ever draw this viewer's own. In a
  // lockstep match the opponent's rings and routes would otherwise show through fog.
  const selected: Entity[] = [];
  const pickedAt = new Map<EntityId, number>();
  function gatherSelected(): void {
    selected.length = 0;
    for (const e of simState.store.all()) {
      if (e.components.selection?.selected && e.components.position
        && e.components.faction?.team === (cfg.viewerTeam ?? 'player')) selected.push(e);
    }
    for (const id of pickedAt.keys()) if (!simState.store.get(id)?.components.selection?.selected) pickedAt.delete(id);
    for (const e of selected) if (!pickedAt.has(e.id)) pickedAt.set(e.id, animTick);
  }
  /** 0 → 1 over the first moments of being selected. */
  const pickEase = (id: EntityId): number => {
    if (reducedMotion.matches) return 1;
    const t = Math.min(1, (animTick - (pickedAt.get(id) ?? animTick)) / 11);
    return 1 - Math.pow(1 - t, 3);
  };

  /** Rings lie on the ground, so they go under the units standing in them. */
  function drawSelectionRings() {
    const z = camera.zoom;
    for (const e of visible) {
      if (!HEROES.has(e.components.faction?.faction ?? '')) continue;
      const p = worldToScreen(interpolated(e, e.components.position!), camera);
      if (onScreen(p.sx, p.sy, 60)) fx.drawGlow(context, '#62cfff', p.sx, p.sy, 26 * z);
    }
    for (const e of selected) {
      if (e.components.building) continue;
      const p = worldToScreen(interpolated(e, e.components.position!), camera);
      if (!onScreen(p.sx, p.sy, 60)) continue;
      const kind = e.components.faction?.faction ?? '';
      const ease = pickEase(e.id);
      const r = (ON_FOOT.has(kind) ? 11.5 : kind === 'super_heavy_tank' ? 27 : 20.5) * z * (1.45 - 0.45 * ease);
      context.globalAlpha = ease;
      context.fillStyle = 'rgba(125,240,192,0.13)';
      context.beginPath(); context.arc(p.sx, p.sy, r, 0, Math.PI * 2); context.fill();
      context.strokeStyle = 'rgba(6,20,16,0.55)'; context.lineWidth = Math.max(2.4, 2.8 * z); context.stroke();
      context.strokeStyle = SELECTION_COLOR; context.lineWidth = Math.max(1.1, 1.35 * z); context.stroke();
    }
    context.globalAlpha = 1;
  }

  /** Structures get corner brackets, and everything small enough gets a name tag. */
  function drawSelectionMarks() {
    const z = camera.zoom;
    const showTags = selected.length > 0 && selected.length <= 4;
    for (const e of selected) {
      const p = worldToScreen(interpolated(e, e.components.position!), camera);
      if (!onScreen(p.sx, p.sy, 120)) continue;
      const kind = e.components.faction?.faction ?? '';
      let r = 20 * z;
      if (e.components.building) {
        const ease = pickEase(e.id);
        r = spriteWidth(kind, true) * 0.56 * z * (1.3 - 0.3 * ease);
        const arm = Math.min(12 * z, r * 0.42);
        context.globalAlpha = ease;
        for (const [ink, width] of [['rgba(4,16,12,0.7)', 4.4], [SELECTION_COLOR, 2]] as const) {
          context.strokeStyle = ink; context.lineWidth = width;
          context.beginPath();
          for (const [cx, cy] of [[-1, -1], [1, -1], [1, 1], [-1, 1]] as const) {
            const x = p.sx + cx * r, y = p.sy + cy * r;
            context.moveTo(x - cx * arm, y); context.lineTo(x, y); context.lineTo(x, y - cy * arm);
          }
          context.stroke();
        }
        context.globalAlpha = 1;
      }
      if (showTags && kind) drawDesignatorTag(designatorFor(kind), p.sx, p.sy - liftOf(e), r);
    }
  }

  // Anchored at the NE point of the selection ring, chamfered like the HUD chrome.
  function drawDesignatorTag(code: string, cx: number, cy: number, ringR: number): void {
    const ax = cx + ringR * Math.SQRT1_2, ay = cy - ringR * Math.SQRT1_2;
    const w = 21, h = 14;
    chamferedRectPath(context, ax, ay - h, w, h, 3);
    context.fillStyle = 'rgba(8,12,14,0.85)';
    context.fill();
    context.strokeStyle = SELECTION_COLOR;
    context.lineWidth = 1;
    context.stroke();
    context.fillStyle = INK.text;
    context.font = font(12, 700);
    context.textAlign = 'center';
    context.textBaseline = 'middle';
    context.fillText(code, ax + w / 2, ay - h / 2 + 1);
    context.textAlign = 'left';
  }

  // ── Orders ──────────────────────────────────────────────────────────────────
  // Units sent together share one route: a line from the middle of the group, with a
  // small mark where each of them will stand. Dashes run toward the destination.
  interface Party { lead: WorldPos; members: Entity[] }
  function drawOrders(): void {
    if (!selected.length) return;
    const z = Math.min(1.4, camera.zoom);
    const flow = reducedMotion.matches ? 0 : -(animTick * 0.45) % 13;
    const parties: Party[] = [];
    const targets = new Set<EntityId>();
    for (const e of selected) {
      const mv = e.components.movement;
      const victim = e.components.combat?.targetId;
      if (victim != null) targets.add(victim);
      if (!mv?.target) continue;
      const near = parties.find(p => Math.hypot(p.lead.wx - mv.target!.wx, p.lead.wy - mv.target!.wy) < TILE_SUBUNITS * (4 + Math.sqrt(selected.length) * 1.2));
      if (near) near.members.push(e); else parties.push({ lead: mv.target, members: [e] });
    }
    context.save();
    const bf = battlefieldRect();
    context.beginPath(); context.rect(bf.x, 0, bf.w, stage.h); context.clip();
    for (const party of parties.slice(0, 6)) {
      const legs = party.members.reduce((m, e) => Math.max(m, 1 + (e.components.movement?.orderQueue?.length ?? 0)), 0);
      const attack = party.members.some(e => e.components.movement?.attackMove || e.components.movement?.orderQueue?.some(w => w.attackMove));
      const color = attack ? ATTACK_COLOR : SELECTION_COLOR;
      let wx = 0, wy = 0;
      for (const e of party.members) { const at = interpolated(e, e.components.position!); wx += at.wx; wy += at.wy; }
      let from = worldToScreen({ wx: wx / party.members.length, wy: wy / party.members.length }, camera);
      context.strokeStyle = color; context.fillStyle = color;
      context.lineWidth = 1.5;
      for (let i = 0; i < legs; i++) {
        let sx = 0, sy = 0, n = 0;
        for (const e of party.members) {
          const stop = i === 0 ? e.components.movement!.target : e.components.movement!.orderQueue?.[i - 1];
          if (!stop) continue;
          const at = worldToScreen(stop, camera);
          sx += at.sx; sy += at.sy; n += 1;
          if (party.members.length > 1) {
            context.globalAlpha = 0.6;
            context.beginPath(); context.arc(at.sx, at.sy, 2 * z, 0, Math.PI * 2); context.fill();
          }
        }
        if (!n) break;
        const to = { sx: sx / n, sy: sy / n };
        const len = Math.hypot(to.sx - from.sx, to.sy - from.sy);
        if (len > 14) {
          const ux = (to.sx - from.sx) / len, uy = (to.sy - from.sy) / len, stop = 9 * z;
          context.globalAlpha = 0.62;
          context.setLineDash([7, 6]); context.lineDashOffset = flow;
          context.beginPath(); context.moveTo(from.sx + ux * 12, from.sy + uy * 12); context.lineTo(to.sx - ux * stop, to.sy - uy * stop); context.stroke();
          context.setLineDash([]);
        }
        context.globalAlpha = 0.95;
        context.beginPath(); context.arc(to.sx, to.sy, 6 * z, 0, Math.PI * 2); context.stroke();
        context.beginPath(); context.arc(to.sx, to.sy, 2.2 * z, 0, Math.PI * 2); context.fill();
        if (legs > 1) {
          context.font = font(13, 700); context.textAlign = 'left'; context.textBaseline = 'alphabetic';
          context.fillText(String(i + 1), to.sx + 9 * z, to.sy - 4 * z);
        }
        from = to;
      }
    }
    // Whatever the selection is shooting at.
    for (const id of targets) {
      const foe = simState.store.get(id);
      if (!foe?.components.position || !visible.includes(foe)) continue;
      const p = worldToScreen(interpolated(foe, foe.components.position), camera);
      const r = (foe.components.building ? spriteWidth(foe.components.faction?.faction ?? '', true) * 0.55 : 18) * camera.zoom;
      const turn = reducedMotion.matches ? 0 : animTick * 0.012;
      context.globalAlpha = 0.75; context.strokeStyle = '#ff5a4a'; context.lineWidth = 1.6;
      for (let i = 0; i < 4; i++) {
        const a = turn + i * Math.PI / 2;
        context.beginPath(); context.arc(p.sx, p.sy - liftOf(foe), r, a, a + 0.7); context.stroke();
      }
    }
    // Rally points: where a producer sends what it builds.
    for (const e of selected) {
      const rally = e.components.production?.rally;
      if (!rally) continue;
      const a = worldToScreen(e.components.position!, camera), r = worldToScreen(rally, camera);
      context.strokeStyle = RALLY_COLOR; context.fillStyle = RALLY_COLOR;
      context.globalAlpha = 0.6; context.lineWidth = 1.5;
      context.setLineDash([7, 6]); context.lineDashOffset = flow;
      context.beginPath(); context.moveTo(a.sx, a.sy); context.lineTo(r.sx, r.sy); context.stroke();
      context.setLineDash([]);
      context.globalAlpha = 1;
      const wave = reducedMotion.matches ? 0 : Math.sin(animTick * 0.12) * 1.6 * z;
      context.beginPath(); context.ellipse(r.sx, r.sy, 5 * z, 2.6 * z, 0, 0, Math.PI * 2); context.stroke();
      context.beginPath(); context.moveTo(r.sx, r.sy); context.lineTo(r.sx, r.sy - 20 * z); context.stroke();
      context.beginPath(); context.moveTo(r.sx, r.sy - 20 * z);
      context.quadraticCurveTo(r.sx + 7 * z, r.sy - 21 * z + wave, r.sx + 14 * z, r.sy - 16 * z + wave);
      context.lineTo(r.sx, r.sy - 11 * z); context.closePath(); context.fill();
    }
    context.restore();
  }

  // Draw the live box-selection rectangle (screen pixels, provided by input).
  function drawBoxSelection() {
    const box = getSelectionBox?.();
    if (!box || (box.width === 0 && box.height === 0)) return;
    const { x, y, width, height } = box;
    context.fillStyle = 'rgba(125, 240, 192, 0.09)';
    context.fillRect(x, y, width, height);
    context.strokeStyle = 'rgba(125,240,192,0.55)';
    context.lineWidth = 1;
    context.strokeRect(x + 0.5, y + 0.5, width, height);
    const arm = Math.min(12, width / 3, height / 3);
    context.strokeStyle = SELECTION_COLOR; context.lineWidth = 2.5;
    context.beginPath();
    for (const [cx, cy] of [[0, 0], [1, 0], [1, 1], [0, 1]] as const) {
      const px = x + cx * width, py = y + cy * height, dx = cx ? -arm : arm, dy = cy ? -arm : arm;
      context.moveTo(px + dx, py); context.lineTo(px, py); context.lineTo(px, py + dy);
    }
    context.stroke();
  }

  // Order acknowledged: four arrowheads close on the point, red when it lands on a foe.
  function drawConfirmationMarkers() {
    if (!confirmationMarkers || confirmationMarkers.length === 0) return;
    const viewer = cfg.viewerTeam ?? 'player';
    const z = camera.zoom;
    for (const marker of confirmationMarkers) {
      const p = worldToScreen(marker.target, camera);
      const left = marker.remaining / 10; // 10 ticks lifetime
      const hostile = visible.some(e => e.components.health && e.components.faction?.team !== viewer && e.components.faction?.team !== undefined
        && Math.hypot(e.components.position!.wx - marker.target.wx, e.components.position!.wy - marker.target.wy) < TILE_SUBUNITS * 0.8);
      const color = hostile ? '#ff5a4a' : SELECTION_COLOR;
      context.globalAlpha = Math.min(1, left * 1.6);
      context.strokeStyle = color; context.fillStyle = color; context.lineWidth = 2;
      context.beginPath(); context.arc(p.sx, p.sy, (4 + 12 * left) * z, 0, Math.PI * 2); context.stroke();
      const d = (8 + 15 * left) * z, w = 4.5 * z;
      context.beginPath();
      for (let i = 0; i < 4; i++) {
        const c = Math.cos(i * Math.PI / 2 + Math.PI / 4), n = Math.sin(i * Math.PI / 2 + Math.PI / 4);
        context.moveTo(p.sx + c * (d - 7 * z), p.sy + n * (d - 7 * z));
        context.lineTo(p.sx + c * d - n * w, p.sy + n * d + c * w);
        context.lineTo(p.sx + c * d + n * w, p.sy + n * d - c * w);
        context.closePath();
      }
      context.fill();
      context.globalAlpha = 1;
    }
  }

  // Health bars: only for what the viewer can see, tracking the interpolated sprite.
  // A trailing pale segment shows damage just taken, so hits read even in a crowd.
  const hpGhost = new Map<EntityId, number>();
  function drawHealthBars() {
    const decay = 1 - Math.exp(-frameDtMs / 450);
    const zoomed = Math.min(camera.zoom, 1.5);
    for (const e of visible) {
      const health = e.components.health;
      if (!health) continue;
      const ratio = Math.max(0, Math.min(1, health.hp / health.maxHp));
      const selected = !!e.components.selection?.selected && e.components.faction?.team === (cfg.viewerTeam ?? 'player');
      if (ratio >= 1 && !selected) { hpGhost.delete(e.id); continue; }
      const screenPos = worldToScreen(interpolated(e, e.components.position!), camera);
      if (!onScreen(screenPos.sx, screenPos.sy, 60)) continue;

      const isBuilding = !!e.components.building;
      const kind = e.components.faction?.faction ?? '';
      const wide = spriteWidth(kind, isBuilding);
      const barWidth = (isBuilding ? wide * 0.8 : Math.max(18, wide * 0.72)) * zoomed;
      const barHeight = isBuilding ? 5 : 3.5;
      const barX = screenPos.sx - barWidth / 2;
      const barY = screenPos.sy - liftOf(e) - (isBuilding ? wide * 0.6 : wide * 0.5 + 5) * camera.zoom;

      let ghost = hpGhost.get(e.id) ?? ratio;
      ghost = ghost > ratio ? ghost + (ratio - ghost) * decay : ratio;
      hpGhost.set(e.id, ghost);

      context.fillStyle = 'rgba(4,6,10,0.85)';
      context.fillRect(barX - 1, barY - 1, barWidth + 2, barHeight + 2);
      context.fillStyle = 'rgba(255,236,190,0.75)';
      context.fillRect(barX, barY, barWidth * ghost, barHeight);
      context.fillStyle = hpColor(ratio);
      context.fillRect(barX, barY, barWidth * ratio, barHeight);
      context.fillStyle = 'rgba(255,255,255,0.28)';
      context.fillRect(barX, barY, barWidth * ratio, 1);
      if (isBuilding) {
        context.fillStyle = 'rgba(4,6,10,0.7)';
        for (let i = 1; i < 6; i++) context.fillRect(barX + (barWidth * i) / 6 - 0.5, barY, 1, barHeight);
      }
    }
    if (hpGhost.size > 400) hpGhost.clear();
  }

  function drawSlabs() {
    for (const e of visible) {
      if (e.components.faction?.faction !== 'concrete_slab') continue;
      const t = worldToTile(e.components.position!);
      ground.drawSlab(context, camera, t.tx, t.ty);
    }
  }

  // The structure being placed, as a projection standing on its footprint.
  function drawPlacementGhost() {
    const placement = getPlacementMode?.();
    if (!placement || !structures) return;
    const structure = structures.find((s) => s.id === placement.structureId);
    if (!structure) return;

    // Validity + reason come from the ONE contract validator (no duplicated rules).
    const viewer = cfg.viewerTeam ?? 'player';
    const result = validatePlacement(simState, structure, placement.tile, viewer);
    const ink = result.valid ? '#5cffb0' : '#ff5a4a';
    const p = worldToScreen(tileToWorldCenter(placement.tile), camera);
    const cell = TILE_SIZE_PX * camera.zoom, n = structure.footprint.w, size = cell * n;
    const x = p.sx - size / 2, y = p.sy - size / 2;
    const breath = reducedMotion.matches ? 0.5 : 0.5 + 0.5 * Math.sin(animTick * 0.09);

    context.save();
    context.fillStyle = result.valid ? 'rgba(92,255,176,0.16)' : 'rgba(255,90,74,0.24)';
    context.fillRect(x, y, size, size);
    context.strokeStyle = ink; context.lineWidth = 1; context.globalAlpha = 0.45;
    for (let i = 0; i <= n; i++) {
      context.beginPath();
      context.moveTo(x + i * cell, y); context.lineTo(x + i * cell, y + size);
      context.moveTo(x, y + i * cell); context.lineTo(x + size, y + i * cell);
      context.stroke();
    }
    context.globalAlpha = 0.66 + 0.2 * breath;
    sprites.drawHologram(context, structure.id, viewer, p.sx, p.sy, camera.zoom, result.valid ? 'valid' : 'invalid');
    context.globalAlpha = 1; context.lineWidth = 2;
    const arm = cell * 0.32, out = 3 + 2 * breath;
    context.beginPath();
    for (const [cx, cy] of [[0, 0], [1, 0], [1, 1], [0, 1]] as const) {
      const px = x + cx * size + (cx ? out : -out), py = y + cy * size + (cy ? out : -out);
      context.moveTo(px + (cx ? -arm : arm), py); context.lineTo(px, py); context.lineTo(px, py + (cy ? -arm : arm));
    }
    context.stroke();
    if (!result.valid && result.reason) {
      context.font = font(14, 600); context.textAlign = 'center'; context.textBaseline = 'middle';
      const w = context.measureText(result.reason).width + 18;
      context.fillStyle = 'rgba(28,8,8,0.88)'; context.fillRect(p.sx - w / 2, y - 32, w, 21);
      context.fillStyle = '#ffb3a8'; context.fillText(result.reason, p.sx, y - 21);
    }
    context.restore();
  }

  // The end of a match: a band wipes across, and the word settles into it.
  let endedAt = -1;
  function drawVictoryBanner() {
    const victory = getVictory?.();
    if (!victory || !victory.over) { endedAt = -1; return; }
    if (endedAt < 0) endedAt = performance.now();
    const t = reducedMotion.matches ? 1 : Math.min(1, (performance.now() - endedAt) / 900);
    const ease = 1 - Math.pow(1 - t, 3);
    const won = victory.winner === (cfg.viewerTeam ?? 'player');
    const ink = won ? '#ffd76a' : '#ff6a55';
    const cy = stage.h * 0.42, half = 64 * ease;
    context.save();
    context.fillStyle = `rgba(4,5,9,${(0.62 * ease).toFixed(3)})`;
    context.fillRect(0, 0, stage.w, stage.h);
    const band = context.createLinearGradient(0, 0, stage.w, 0);
    const tint = won ? '70,50,14' : '74,18,14';
    band.addColorStop(0, `rgba(${tint},0)`); band.addColorStop(0.5, `rgba(${tint},0.9)`); band.addColorStop(1, `rgba(${tint},0)`);
    context.fillStyle = band; context.fillRect(0, cy - half, stage.w, half * 2);
    const rule = context.createLinearGradient(0, 0, stage.w, 0);
    rule.addColorStop(0, `${ink}00`); rule.addColorStop(0.5, ink); rule.addColorStop(1, `${ink}00`);
    context.fillStyle = rule;
    context.fillRect(0, cy - half, stage.w, 2); context.fillRect(0, cy + half - 2, stage.w, 2);
    context.globalAlpha = ease;
    context.textAlign = 'center'; context.textBaseline = 'middle';
    context.translate(stage.w / 2, cy); context.scale(1.25 - 0.25 * ease, 1.25 - 0.25 * ease);
    context.font = font(84, 700);
    context.fillStyle = 'rgba(0,0,0,0.6)'; context.fillText(won ? 'VICTORY' : 'DEFEAT', 0, 4);
    context.fillStyle = ink; context.fillText(won ? 'VICTORY' : 'DEFEAT', 0, 0);
    context.restore();
  }

  const nothingHidden = (): boolean => false;
  // Fog goes over the ground and everything standing on it, so a unit at the edge of
  // sight fades with the terrain instead of popping against a hard square.
  function drawFog(): void {
    const fog = getFog?.();
    if (!fog) return;
    fogField.update(fog, simState.tick, (frameDtMs * 60) / 1000);
    fogField.draw(context, camera);
  }

  /** The map's own border sinks into the dark, so its last row is not a ruled line. */
  function drawMapEdge(): void {
    const depth = 40 * camera.zoom;
    const a = worldToScreen({ wx: 0, wy: 0 }, camera), b = worldToScreen({ wx: worldW, wy: worldH }, camera);
    const strip = (x0: number, y0: number, x1: number, y1: number, x: number, y: number, w: number, h: number): void => {
      const g = context.createLinearGradient(x0, y0, x1, y1);
      g.addColorStop(0, 'rgba(7,8,14,1)'); g.addColorStop(0.4, 'rgba(7,8,14,0.55)'); g.addColorStop(1, 'rgba(7,8,14,0)');
      context.fillStyle = g; context.fillRect(x, y, w, h);
    };
    if (a.sx > -depth) strip(a.sx, 0, a.sx + depth, 0, a.sx, 0, depth, stage.h);
    if (b.sx < stage.w + depth) strip(b.sx, 0, b.sx - depth, 0, b.sx - depth, 0, depth, stage.h);
    if (a.sy > -depth) strip(0, a.sy, 0, a.sy + depth, 0, a.sy, stage.w, depth);
    if (b.sy < stage.h + depth) strip(0, b.sy, 0, b.sy - depth, 0, b.sy - depth, stage.w, depth);
  }

  // An edge falloff that seats the field under the HUD. Four strips of one baked frame:
  // the clear middle of a full-screen image still costs a full-screen blend.
  let vignette: HTMLCanvasElement | null = null;
  function drawVignette(): void {
    if (stage.lowFidelity()) return;
    const N = 128, EDGE = 18;
    if (!vignette) {
      vignette = document.createElement('canvas');
      vignette.width = vignette.height = N;
      const c = vignette.getContext('2d') as CanvasRenderingContext2D;
      const img = c.createImageData(N, N);
      const fall = (d: number): number => { const t = Math.min(1, d / EDGE); return t * t * (3 - 2 * t); };
      for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
        const clear = fall(Math.min(x, N - 1 - x)) * fall(Math.min(y, N - 1 - y));
        img.data[(y * N + x) * 4 + 3] = (1 - clear) * 96;
      }
      c.putImageData(img, 0, 0);
    }
    const kx = stage.w / N, ky = stage.h / N, inner = N - EDGE * 2;
    context.drawImage(vignette, 0, 0, N, EDGE, 0, 0, stage.w, EDGE * ky);
    context.drawImage(vignette, 0, N - EDGE, N, EDGE, 0, (N - EDGE) * ky, stage.w, EDGE * ky);
    context.drawImage(vignette, 0, EDGE, EDGE, inner, 0, EDGE * ky, EDGE * kx, inner * ky);
    context.drawImage(vignette, N - EDGE, EDGE, EDGE, inner, (N - EDGE) * kx, EDGE * ky, EDGE * kx, inner * ky);
  }

  // ── Corruption / Avarice (grafted War Room idea): a bounded, localized crack-
  // network alarm at over-harvested Shard nodes. There is no sim "Avarice" field —
  // this derives a purely VIEW-side metric from the existing shardDensity ledger
  // (1 - current/initialAtLoad), which keeps it presentation-only per the sim/view
  // boundary (§1 AGENTS.md — no new SimState field, no sim system touched). Crack
  // GEOMETRY is cached per tile and only regenerated when the Avarice BUCKET changes
  // ("incremental redraw only on tiles whose Avarice value changed"); the pulse/
  // colour intensity are live per-frame off the cached geometry (cheap — a redraw,
  // not a re-triangulation). Magenta (#c23ff0→#6b1a8f) is reserved solely for this
  // signal — living Shard glows violet (ground.ts) so
  // the two never read as the same alarm.
  const initialShardDensity = new Map(simState.shardDensity);
  interface CorruptionEntry { bucket: number; seed: number; branches: CrackBranch[]; }
  const corruptionCache = new Map<string, CorruptionEntry>();
  const AVARICE_THRESHOLD = 0.18;
  const AVARICE_BUCKETS = 8;
  const CORRUPTION_REACH_TILES = 2.2; // hard cap — never blanket the visible map

  function avariceAt(tileKey: string): number {
    const initial = initialShardDensity.get(tileKey) ?? 0;
    if (initial <= 0) return 0;
    const current = simState.shardDensity.get(tileKey) ?? 0;
    return Math.max(0, Math.min(1, 1 - current / initial));
  }

  function drawCorruption(): void {
    if (initialShardDensity.size === 0) return;
    const fog = getFog?.();
    const now = Date.now();
    for (const tileKey of initialShardDensity.keys()) {
      const avarice = avariceAt(tileKey);
      if (avarice < AVARICE_THRESHOLD) { corruptionCache.delete(tileKey); continue; }
      if (fog && !fog.visible.has(tileKey)) continue; // don't leak the alarm through fog
      const sep = tileKey.indexOf(',');
      const tx = Number(tileKey.slice(0, sep)), ty = Number(tileKey.slice(sep + 1));
      const tilePos = tileToWorldCenter({ tx, ty });
      const s = worldToScreen(tilePos, camera);
      if (s.sx < -100 || s.sx > stage.w + 100 || s.sy < -100 || s.sy > stage.h + 100) continue;

      const bucket = Math.min(AVARICE_BUCKETS - 1, Math.floor(avarice * AVARICE_BUCKETS));
      let entry = corruptionCache.get(tileKey);
      if (!entry || entry.bucket !== bucket) {
        const seed = hashStr(`avarice|${tileKey}`) ^ (bucket * 0x1000193);
        const reach = TILE_SIZE_PX * (0.6 + CORRUPTION_REACH_TILES * (bucket / (AVARICE_BUCKETS - 1)));
        entry = { bucket, seed, branches: buildCrackNetwork(seed, 0, 0, reach, avarice) };
        corruptionCache.set(tileKey, entry);
      }
      const pulse = 0.5 + 0.5 * Math.sin(now / 420 + (entry.seed % 1000) * 0.01);
      context.save();
      context.translate(s.sx, s.sy);
      context.scale(camera.zoom, camera.zoom);
      drawCrackNetwork(context, entry.branches, { colorCore: '#c23ff0', colorEdge: '#6b1a8f', intensity: avarice, pulse, baseWidth: 1.6 });
      context.restore();
    }
  }

  // ── QA silhouette toggle (?silhouette=1 or window.__debugSilhouette=true): flat
  // grayscale render, no color/glow — a same-day tool for judging readability
  // independent of palette (VALIDATION GATE eye-fatigue / silhouette checks).
  const SILHOUETTE_QS = (() => {
    try { return new URLSearchParams(window.location.search).get('silhouette') === '1'; } catch { return false; }
  })();
  function silhouetteActive(): boolean {
    return SILHOUETTE_QS || (globalThis as unknown as { __debugSilhouette?: boolean }).__debugSilhouette === true;
  }

  // Where a hull should point: along its path, or along the way it is actually moving.
  // Kinds without a turret turn their whole body to fire instead.
  function hullGoal(e: Entity, interp: WorldPos, prevPos: WorldPos | undefined, turreted: boolean): number | null {
    const targetId = e.components.combat?.targetId;
    const at = !turreted && targetId != null ? simState.store.get(targetId)?.components.position : undefined;
    if (at) return Math.atan2(at.wy - interp.wy, at.wx - interp.wx);
    const wp = e.components.movement?.path[0];
    if (wp) return Math.atan2(wp.wy - interp.wy, wp.wx - interp.wx);
    if (prevPos) {
      const dx = interp.wx - prevPos.wx, dy = interp.wy - prevPos.wy;
      if (dx * dx + dy * dy > 1) return Math.atan2(dy, dx);
    }
    return null;
  }

  function turnToward(from: number, to: number, rate: number): number {
    const TAU = Math.PI * 2;
    const d = (((to - from + Math.PI) % TAU) + TAU) % TAU - Math.PI;
    return from + d * (1 - Math.exp(-rate * (animationDtMs / 1000)));
  }

  /** Ease an entity's hull and gun toward where they should point. */
  function poseOf(e: Entity, interp: WorldPos, prevPos: WorldPos | undefined, turreted: boolean): Pose {
    let pose = poseById.get(e.id);
    const goal = e.components.building ? null : hullGoal(e, interp, prevPos, turreted);
    if (!pose) {
      const start = goal ?? -Math.PI / 2;
      pose = { hull: start, aim: start, trackX: interp.wx, trackY: interp.wy };
      poseById.set(e.id, pose);
    }
    if (goal !== null) pose.hull = turnToward(pose.hull, goal, 10);
    if (!turreted) { pose.aim = pose.hull; return pose; }
    const targetId = e.components.combat?.targetId;
    const at = targetId != null ? simState.store.get(targetId)?.components.position : undefined;
    if (at) pose.aim = turnToward(pose.aim, Math.atan2(at.wy - interp.wy, at.wx - interp.wx), 11);
    // An idle emplacement sweeps its arc; an idle tank squares its gun with the hull.
    else if (e.components.building) pose.aim = turnToward(pose.aim, -Math.PI / 2 + Math.sin(animTick * 0.0055 + e.id * 2.1) * 1.3, reducedMotion.matches ? 0 : 2);
    else pose.aim = turnToward(pose.aim, pose.hull, 3.4);
    return pose;
  }

  // Shells in flight (FG-3). Siege rounds climb and fall; tank rounds fly flat and fast.
  function drawProjectiles() {
    const z = camera.zoom;
    for (const e of visible) {
      const proj = e.components.projectile;
      if (!proj) continue;
      const pos = interpolated(e, e.components.position!);
      const p = worldToScreen(pos, camera);
      if (!onScreen(p.sx, p.sy, 80)) continue;
      const lobbed = weapons.weapons[proj.weaponId]?.type === 'SIEGE';
      const from = shellFrom.get(e.id) ?? pos;
      const total = Math.hypot(proj.target.wx - from.wx, proj.target.wy - from.wy) || 1;
      const k = Math.min(1, Math.hypot(pos.wx - from.wx, pos.wy - from.wy) / total);
      const height = lobbed ? Math.sin(k * Math.PI) * Math.min(64, (total / TILE_SUBUNITS) * 9) : 2;
      const heading = Math.atan2(proj.target.wy - pos.wy, proj.target.wx - pos.wx);
      const ux = Math.cos(heading), uy = Math.sin(heading) - (lobbed ? Math.cos(k * Math.PI) * 0.55 : 0);
      const x = p.sx, y = p.sy - height * z;
      if (lobbed) {
        context.fillStyle = 'rgba(4,3,8,0.4)';
        context.beginPath(); context.ellipse(p.sx + height * 0.3 * z, p.sy, 4 * z, 2.4 * z, heading, 0, Math.PI * 2); context.fill();
      }
      if (Math.random() < animationDtMs * 0.045) fx.trail(pos.wx, pos.wy, height, !lobbed);
      const tail = (lobbed ? 11 : 17) * z;
      context.globalCompositeOperation = 'lighter';
      const streak = context.createLinearGradient(x - ux * tail, y - uy * tail, x, y);
      streak.addColorStop(0, 'rgba(255,150,60,0)'); streak.addColorStop(1, 'rgba(255,214,130,0.9)');
      context.strokeStyle = streak; context.lineCap = 'round'; context.lineWidth = (lobbed ? 3.4 : 2.8) * z;
      context.beginPath(); context.moveTo(x - ux * tail, y - uy * tail); context.lineTo(x, y); context.stroke();
      context.lineCap = 'butt';
      fx.drawGlow(context, '#ffc873', x, y, (lobbed ? 10 : 8) * z);
      context.globalCompositeOperation = 'source-over';
    }
  }

  /** Lamps, damage, gun pose and how much of a structure is standing. One object, reused. */
  const look: BuildingLook = { damage: 0, lit: true, aim: 0, recoil: 0, built: 1 };
  const wallAt = new Map<number, string>();
  const tileKeyOf = (tx: number, ty: number): number => ty * (mapWidth + 2) + tx;

  /** Neighbouring wall posts join up, so a wall is a wall and not a row of blocks. */
  function drawWallLinks(): void {
    wallAt.clear();
    for (const e of visible) {
      if (!WALLS.has(e.components.faction?.faction ?? '')) continue;
      const t = worldToTile(e.components.position!);
      wallAt.set(tileKeyOf(t.tx, t.ty), e.components.faction?.team ?? 'neutral');
    }
    if (wallAt.size < 2) return;
    for (const [key, team] of wallAt) {
      const tx = key % (mapWidth + 2), ty = Math.floor(key / (mapWidth + 2));
      const p = worldToScreen(tileToWorldCenter({ tx, ty }), camera);
      if (!onScreen(p.sx, p.sy, 80)) continue;
      if (wallAt.get(tileKeyOf(tx, ty + 1)) === team) sprites.drawWallLink(context, team, p.sx, p.sy, camera.zoom, true);
      if (wallAt.get(tileKeyOf(tx + 1, ty)) === team) sprites.drawWallLink(context, team, p.sx, p.sy, camera.zoom, false);
    }
  }

  function drawAprons(): void {
    for (const e of visible) {
      if (!e.components.building) break; // structures sort first
      const kind = e.components.faction?.faction ?? '';
      if (NO_APRON.has(kind)) continue;
      const p = worldToScreen(e.components.position!, camera);
      if (onScreen(p.sx, p.sy, 90 * camera.zoom)) ground.drawApron(context, p.sx, p.sy, footprintOf.get(kind) ?? 1, camera.zoom);
    }
  }

  function drawStructure(e: Entity, kind: string, team: string, sx: number, sy: number, ticks: number): void {
    const pos = e.components.position!;
    const c = e.components;
    const built = (c.building?.buildProgress ?? 100) / 100;
    const hp = c.health ? c.health.hp / Math.max(1, c.health.maxHp) : 1;
    const wide = spriteWidth(kind, true);
    const turreted = sprites.hasTurret(kind, team);
    look.damage = built < 1 ? 0 : hp < 0.33 ? 2 : hp < 0.66 ? 1 : 0;
    look.lit = built >= 1 && c.power?.powered !== false;
    look.built = built;
    look.aim = turreted ? poseOf(e, pos, undefined, true).aim : 0;
    const since = 24 - ((firingUntil.get(e.id) ?? 0) - animTick);
    look.recoil = turreted && since >= 0 && since < 14 && !reducedMotion.matches ? Math.sin((since / 14) * Math.PI) * 3 : 0;
    sprites.drawBuildingBody(context, kind, team, sx, sy, animTick, camera.zoom, look);

    if (built < 1) {
      const top = wide * (0.5 - built);
      if (Math.random() < ticks * 0.16) fx.weldSparks(pos.wx + (Math.random() - 0.5) * wide * 6, pos.wy + top * (TILE_SUBUNITS / TILE_SIZE_PX));
      const w = wide * 0.8 * camera.zoom, y = sy + wide * 0.56 * camera.zoom;
      context.fillStyle = 'rgba(6,9,14,0.85)'; context.fillRect(sx - w / 2 - 1, y - 1, w + 2, 6);
      context.fillStyle = INK.gold; context.fillRect(sx - w / 2, y, w * built, 4);
      return;
    }
    if (c.power?.powered === false && Math.floor(animTick / 26) % 2 === 0) {
      const y = sy - wide * 0.3 * camera.zoom, z = camera.zoom;
      context.fillStyle = 'rgba(8,8,12,0.75)'; context.beginPath(); context.arc(sx, y, 8 * z, 0, Math.PI * 2); context.fill();
      context.fillStyle = INK.gold; context.beginPath();
      context.moveTo(sx + 1.5 * z, y - 6 * z); context.lineTo(sx - 4 * z, y + 1 * z); context.lineTo(sx - 0.5 * z, y + 1 * z);
      context.lineTo(sx - 1.5 * z, y + 6 * z); context.lineTo(sx + 4 * z, y - 1.4 * z); context.lineTo(sx + 0.6 * z, y - 1.4 * z); context.fill();
    }
    if (look.damage && c.health) {
      if (Math.random() < ticks * (look.damage === 2 ? 0.1 : 0.035)) fx.smoulder(pos.wx, pos.wy, wide * 0.28, look.damage === 2);
    }
    const px = TILE_SUBUNITS / TILE_SIZE_PX;
    if (kind === 'refinery' && look.lit && Math.random() < ticks * 0.045) fx.exhaust(pos.wx - 14 * px, pos.wy - 26 * px, 'steam', 4.5, 0.3);
    else if (kind === 'processing_plant' && look.lit && Math.random() < ticks * 0.03) fx.exhaust(pos.wx - 6 * px, pos.wy - 13 * px, 'violet', 3, 0.3);
    else if (kind === 'war_factory' && look.lit && c.production?.current && Math.random() < ticks * 0.05) fx.weldSparks(pos.wx + (Math.random() - 0.5) * 18 * px, pos.wy + 14 * px);
  }

  function drawTroop(e: Entity, kind: string, team: string, interp: WorldPos, prevPos: WorldPos | undefined, sx: number, sy: number, ticks: number): void {
    const pos = e.components.position!;
    const flying = !!e.components.movement?.flying;
    const pose = poseOf(e, interp, prevPos, sprites.hasTurret(kind, team));
    const anim = unitAnim(e, pos, prevPos);
    const rolling = !flying && !ON_FOOT.has(kind) && kind !== 'riftmaw';
    if (anim === 'moving' && rolling) {
      if (Math.random() < ticks * 0.13 && fx.count() < 520) fx.dust(interp.wx, interp.wy, pose.hull, spriteWidth(kind, false));
      if (TRACKED.has(kind) && Math.hypot(interp.wx - pose.trackX, interp.wy - pose.trackY) > TILE_SUBUNITS * 0.3) {
        ground.scar('track', interp.wx, interp.wy, kind === 'super_heavy_tank' ? 26 : 19, pose.hull, 0.2);
        pose.trackX = interp.wx; pose.trackY = interp.wy;
      }
    }
    // The load shows: a full hopper throws violet light.
    const cargo = e.components.harvest?.cargo ?? 0;
    if (cargo > 0) {
      context.globalCompositeOperation = 'lighter';
      const was = context.globalAlpha;
      context.globalAlpha = was * Math.min(0.8, 0.2 + cargo / 700);
      fx.drawGlow(context, '#a06bff', sx, sy, 24 * camera.zoom);
      context.globalAlpha = was;
      context.globalCompositeOperation = 'source-over';
    }
    sprites.drawUnit(context, kind, team, undefined, pose.hull, sx, sy, unitFrame(e.id), camera.zoom, anim, pose.aim, flying ? AIR_LIFT : 0);
    const health = e.components.health;
    if (rolling && health && health.hp < health.maxHp * 0.4 && Math.random() < ticks * 0.05) fx.smoulder(interp.wx, interp.wy, 5, health.hp < health.maxHp * 0.18);
  }

  function drawEntities() {
    const ticks = (animationDtMs * 60) / 1000;
    const viewer = cfg.viewerTeam ?? 'player';
    const flat = silhouetteActive();
    if (flat) context.filter = 'grayscale(1) saturate(0) brightness(0.6) contrast(1.35)';
    for (const e of visible) {
      if (e.components.projectile) continue;
      const pos = e.components.position!;
      const prevPos = simState.prevPositions.get(e.id);
      const interp = interpolated(e, pos);
      const { sx, sy } = worldToScreen(interp, camera);
      // Skip anything fully off screen (the biggest sprites reach ~1.5 tiles past centre).
      if (!onScreen(sx, sy, TILE_SIZE_PX * 2.5 * camera.zoom)) continue;
      const kind = e.components.faction?.faction ?? '';
      if (kind === 'concrete_slab') continue;
      const team = e.components.faction?.team ?? 'neutral';
      // Your own cloaked units render ghosted so you can still command them; the foe's
      // never made it into `visible`.
      const ghosted = e.components.stealth?.cloaked === true && team === viewer;
      if (ghosted) context.globalAlpha = 0.45;
      if (e.components.building) drawStructure(e, kind, team, sx, sy, ticks);
      else drawTroop(e, kind, team, interp, prevPos, sx, sy, ticks);
      if (ghosted) context.globalAlpha = 1;
    }
    if (flat) context.filter = 'none';
  }

  function unitFrame(id: EntityId): number {
    const deadline = firingUntil.get(id) ?? 0;
    return deadline > animTick ? Math.max(0, animTick - (deadline - 24)) : animTick + (id % 17) * 7;
  }

  // What a unit is doing right now, for §0.6 animation-strip selection: firing
  // (window set by the muzzle detector) beats moving (interpolation delta) beats idle.
  function unitAnim(e: Entity, pos: WorldPos, prevPos: WorldPos | undefined): UnitAnim {
    if ((firingUntil.get(e.id) ?? 0) > animTick) return 'firing';
    const moving = !!prevPos && Math.abs(pos.wx - prevPos.wx) + Math.abs(pos.wy - prevPos.wy) > 0.01;
    return moving ? 'moving' : 'idle';
  }

  // Shardstorm (XP-5): violet murk, wind-driven grit, and now and then a flash.
  function drawStorm(): void {
    if (!cfg.isStorm?.()) return;
    context.fillStyle = 'rgba(122,82,210,0.13)';
    context.fillRect(0, 0, stage.w, stage.h);
    if (reducedMotion.matches) return;
    context.lineWidth = 1.2;
    for (let i = 0; i < 70; i++) {
      const speed = 9 + (i % 7) * 2.2;
      const x = ((i * 397 + animTick * speed) % (stage.w + 200)) - 100, y = (i * 211 + animTick * speed * 0.22) % (stage.h + 40);
      context.strokeStyle = i % 3 ? 'rgba(214,190,255,0.2)' : 'rgba(236,224,255,0.34)';
      context.beginPath(); context.moveTo(x, y); context.lineTo(x - 16 - speed * 1.6, y - 5); context.stroke();
    }
    const beat = animTick % 470;
    if (beat < 9) { context.fillStyle = `rgba(226,208,255,${(0.2 * (1 - beat / 9)).toFixed(3)})`; context.fillRect(0, 0, stage.w, stage.h); }
  }

  function render() {
    stage.begin(context);    // pending resize + the logical-to-device transform
    sprites.setPixelRatio(stage.metrics().backingW / stage.w);
    edgeScroll(frameDtMs);   // move mouse to a screen edge → scroll the view (C&C/RA)
    keyScroll(frameDtMs);    // held arrow keys scroll continuously, at any frame rate
    clampCamera();  // keep the view on the map after any pan/zoom
    // Ground nobody has mapped: the fog's own colour, so the map has no visible outside.
    context.fillStyle = 'rgb(7,8,14)';
    context.fillRect(0, 0, stage.w, stage.h);

    // The world, offset by any shake. The HUD below stays perfectly still.
    context.save();
    if (shake > 0.15) {
      context.translate((Math.random() - 0.5) * 2 * shake, (Math.random() - 0.5) * 2 * shake);
      shake *= Math.exp(-frameDtMs / 110);
    } else {
      shake = 0;
    }
    gatherVisible();
    gatherSelected();
    ground.draw(context, camera, stage.w, stage.h, getFog ? fogField.solid : nothingHidden);
    drawSlabs();
    drawCorruption(); // bounded Avarice crack-network alarm, ground layer
    ground.drawCrystals(context, camera, stage.w, stage.h, animTick, reducedMotion.matches);
    drawAprons();
    drawHulks();
    fx.drawGround(context, camera, stage.w, stage.h);
    drawSelectionRings();
    drawWallLinks();
    drawEntities();
    drawProjectiles();
    fx.drawAir(context, camera, stage.w, stage.h);
    drawFog();
    drawMapEdge();
    drawRankChevrons();
    drawTeamShapeMarkers();
    drawOrders();
    drawSelectionMarks();
    drawConfirmationMarkers();
    drawHealthBars();
    context.restore();

    drawBoxSelection();
    drawStorm();
    drawVignette();
    drawPlacementGhost();
    drawVictoryBanner();

    // The mission briefing owns the whole screen — hide the HUD behind it so the
    // COMMAND panel doesn't bleed past the briefing frame.
    const briefing = onboarding?.briefingActive() ?? false;
    if (!briefing) { drawObjectivePointer(); hud.draw(); drawMinimap(); selectionPanel.draw(); }

    const hint = cfg.getCommandHint?.();
    if (!briefing && hint) {
      const field = battlefieldRect();
      const lift = selectionPanel.bottomInset();
      context.save();
      context.font = font(14, 600);
      const w = Math.min(field.w - 212, context.measureText(hint).width + 28);
      const x = Math.max(204, Math.round((field.w - w) / 2)), y = stage.h - 33 - lift;
      chamferedRectPath(context, x, y, w, 27, 6);
      context.fillStyle = 'rgba(10,14,21,0.9)'; context.fill();
      context.strokeStyle = 'rgba(255,208,106,0.55)'; context.lineWidth = 1; context.stroke();
      context.fillStyle = INK.gold;
      context.textAlign = 'center'; context.textBaseline = 'middle';
      context.fillText(hint, x + w / 2, y + 14, w - 16);
      context.restore();
    }

    // Onboarding overlays (briefing + objective banner) sit on top of everything.
    if (onboarding) {
      onboarding.update(simState, confirmationMarkers ?? []);
      onboarding.draw(context, stage.w, stage.h, { fieldW: hud.panelRect().x, bottomInset: selectionPanel.bottomInset() });
    }
  }

  function loop(now: number) {
    if (!running) return;

    const dt = now - lastTime;
    lastTime = now;
    frameDtMs = Math.max(0, Math.min(dt, 100));
    stage.noteFrame(dt);
    const visualScale = onboarding?.briefingActive() || (cfg.canRunTick && !cfg.canRunTick(simState.tick))
      ? 0 : getTimeScale?.() ?? 1;
    animationDtMs = frameDtMs * visualScale;
    animTick += (animationDtMs * 60) / 1000;

    // Pause the sim while the mission briefing is up — the field freezes so the
    // player reads the brief before any unit moves (and the dismiss-click grabs
    // keyboard focus). Rendering continues so the briefing overlay still draws.
    if (onboarding?.briefingActive()) {
      lastTime = now; // don't let paused time pile into a catch-up burst on resume
      accMs = 0;
    } else {
      // Contract fixed-timestep: accumulate() decides how many whole ticks to run;
      // runTick() snapshots prev positions, runs systems in SYSTEM_ORDER, and bumps
      // the tick. The leftover remainder is the interpolation alpha for render().
      // Time scale (FG-1): 0 = paused (render continues, sim frozen), 2 = 2× speed.
      // Scaling wall-time BEFORE accumulate keeps the sim's fixed 20 Hz ticks intact —
      // determinism is untouched; only how many ticks elapse per wall-second changes.
      const scale = getTimeScale?.() ?? 1;
      const { steps, remainderMs } = accumulate(accMs, dt * scale);
      let ran = 0;
      for (let i = 0; i < steps; i += 1) {
        // Lockstep hold (FG-7): don't run past the last confirmed tick; drop the
        // leftover accumulation so the sim doesn't burst-catch-up on release.
        if (cfg.canRunTick && !cfg.canRunTick(simState.tick)) break;
        const tickNow = simState.tick;
        cfg.onBeforeTick?.(tickNow);
        runTick(simState, systems);
        detectCombatFx(); // read sim transitions (deaths, shots) → spawn view FX
        cfg.onAfterTick?.(tickNow);
        ran += 1;
      }
      accMs = ran === steps ? remainderMs : 0;
    }

    stepPan(now);
    fx.step(animationDtMs * 60 / 1000);
    stepRemains(animationDtMs * 60 / 1000);
    ground.settle(animationDtMs);
    render();
    requestAnimationFrame(loop);
  }

  return {
    start() {
      if (running) return;
      running = true;
      lastTime = performance.now();
      requestAnimationFrame(loop);
    },
    stop() {
      running = false;
    },
    getCamera() {
      return camera;
    },
    setCamera(cam: Camera) {
      panAnim = null; // a manual pan/scroll always wins over a scripted glide
      Object.assign(camera, cam);
    },
    /** Center the camera on a world position (mission boot: the player's HQ —
     *  the default map-center start leaves corner-start maps staring at fog). */
    centerOn(wx: number, wy: number) {
      centerOn(wx, wy);
    },
    panTo(wx: number, wy: number) {
      panTo(wx, wy);
    },
    spriteBank: sprites,
    battlefieldRect,
    uiAt: (sx, sy) => selectionPanel.contains(sx, sy),
    zoomFloor,
    hudButtonAt: (sx, sy) => selectionPanel.buttonAt(sx, sy) ?? hud.buttonAt(sx, sy),
    hudAnyButtonAt: (sx, sy) => selectionPanel.buttonAt(sx, sy) ?? hud.anyButtonAt(sx, sy),
    hudDeniedAt: (sx, sy) => hud.deniedAt(sx, sy),
    hudSetTab: (tab) => hud.setTab(tab),
    hudTurnPage: (tab, dir) => hud.turnPage(tab, dir),
    hudButtonRect: (action) => hud.rectOf(action),
    hudOverlaps: () => hud.overlappingActions(),
    latestAttackPing,
    minimapRect,
    minimapJump(sx: number, sy: number): boolean {
      if (onboarding?.briefingActive()) return false;
      if (!viewerHasRadar()) return false; // XP-1: dark radar doesn't navigate
      const r = minimapRect();
      if (sx < r.x || sx > r.x + r.w || sy < r.y || sy > r.y + r.h) return false;
      centerOn(((sx - r.x) / r.w) * worldW, ((sy - r.y) / r.h) * worldH);
      return true;
    },
  };
}
