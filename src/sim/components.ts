// ── CONTRACT: the ONE entity shape ───────────────────────────────────────────
// An entity is `{ id, components }` with EXACTLY one nesting level under
// `components` — `entity.components.<componentKey>`, never a wrapper and never
// `entity.components.components`. A component's own fields (e.g. position.wx)
// are not "deeper nesting"; the banned thing is re-wrapping the bag. The store
// (store.ts) assigns the id — callers never pass one. This kills the
// double-nesting bug (`create({ id, components })`) by construction.
import type { WorldPos } from './coords.js';
import type { EntityId } from './ids.js';

/** Faction component carries a team (for friendly-fire / targeting) + faction id. */
export type Team = 'player' | 'enemy' | 'neutral';

export type PositionComponent = WorldPos; // { wx, wy } in WORLD fixed-point
export interface VelocityComponent { vx: number; vy: number } // world units / tick
export interface HealthComponent { hp: number; maxHp: number }
export interface FactionComponent { team: Team; faction: string }
export interface MovementComponent {
  target: WorldPos | null;
  path: readonly WorldPos[];
  speed: number;
  /** The target the current `path` was computed for — movement recomputes the path
   *  when target no longer matches (orders can retarget at any time). Additive (FG-1). */
  pathGoal?: WorldPos | null;
  /** Attack-move: while set, the unit HOLDS to fight whatever combatTargeting
   *  acquires en route, resuming toward `target` when the target dies/leaves.
   *  A plain move order clears it (forced move). Additive (FG-1). */
  attackMove?: boolean;
  boardTargetId?: import('./ids.js').EntityId | null;
  /** XP-5: flyers skip pathfinding, walls, and ground collision. */
  flying?: boolean;
  /** v0.63 group march: for a formation order the cohort moves at its SLOWEST
   *  member's pace (WC3 group movement), so a mixed army arrives together instead
   *  of the hero/scouts reaching the enemy alone. Step length = min(speed, groupSpeed).
   *  Cleared by stop and by single-unit / direct-target orders. Additive. */
  groupSpeed?: number;
  /** Shift-queued follow-up orders (v0.51): on arrival the next waypoint becomes
   *  the live target (carrying its attack-move flag). Additive; in stateHash. */
  orderQueue?: { wx: number; wy: number; attackMove?: boolean }[];
}
export interface ResourceComponent { cargo: number; capacity: number } // harvester
// XP-4 additive combat fields: stance (targeting posture) + revealedTicks
// (counter-battery: siege fire pings the minimap through fog).
export interface CombatComponent {
  weaponId: string | null;
  cooldownRemaining: number;
  targetId: EntityId | null;
  stance?: 'aggressive' | 'defensive' | 'hold';
  revealedTicks?: number;
  /** XP-5 air ammo: shots left this sortie; 0 = hold fire until rearmed. */
  ammo?: number;
  ammoMax?: number;
}
export interface ExperienceComponent { kills: number; rank: number } // veterancy (dormant by default)
export interface RenderableComponent { spriteId: string }
export interface BuildingComponent {
  /** RA build flow (v0.55): site placed from a READY sidebar job — unfolds in ~3s
   *  instead of serving the full build time on the field. */
  unfoldFast?: boolean;
  onSlab: boolean;
  buildProgress: number;
  powered: boolean;
  /** Repair toggle (FG-2): while set and damaged, hp regenerates and credits drain
   *  (construction system). Cleared automatically at full hp / empty bank. Additive. */
  repairing?: boolean;
  /** Walls (XP-1): units path around this building while it stands. Additive. */
  blocksPath?: boolean;
  /** Gates (XP-4): the owner's units pass through despite blocksPath. Additive. */
  teamPass?: boolean;
}
export interface ProductionComponent {
  queue: readonly string[];
  progress: number;
  current?: string | null;
  /** Rally point: freshly-produced combat units move here (harvesters auto-mine
   *  instead, C&C-style). Set by right-clicking ground with the producer selected.
   *  Additive (FG-1). */
  rally?: WorldPos | null;
}

/** Economy component for credits and storage. */
export interface EconomyComponent {
  credits: number;
  refineryStorage: number;
  maxStorage: number;
  /** Refined Cells (XP-2): the elite-systems charge currency. Capped low; lives on
   *  the side's bank alongside credits. Additive. */
  cells?: number;
  /** Resonance ledger (XP-2): cumulative Shard this side has mined — the planet
   *  watches. Additive; deterministic; folded into the state hash via economy. */
  minedTotal?: number;
}

/** Harvest component for FSM state. IDLE = FSM suspended (e.g. by a manual move order). */
export interface HarvestComponent {
  state: 'SEEK' | 'HARVEST' | 'RETURN' | 'DOCK' | 'IDLE';
  targetTile: { tx: number; ty: number } | null;
  targetRefinery: EntityId | null;
  cargo: number;
}

/** Selection component - additive field on entities. */
export interface SelectionComponent {
  selected: boolean;
}

/** Armor component - additive field on entities. */
export interface ArmorComponent {
  armorClass: import('./combat-types.js').ArmorClass;
}

/** Construction component for build queue and progress. */
export interface ConstructionComponent {
  queue: readonly string[]; // structure IDs to build
  progress: number; // 0 to 100
  currentStructureId: string | null;
}

/** Projectile (FG-3): a shell in flight. Spawned by damage.ts for SHELL/SIEGE
 *  weapons; moved + detonated by the projectile system (splash at impact). */
export interface ProjectileComponent {
  weaponId: string;
  sourceTeam: Team;
  /** Impact point captured at fire time (dumb ballistic — dodgeable by moving). */
  target: WorldPos;
  /** World units per tick. */
  speed: number;
}

/** Power component for supply/demand tracking. */
export interface PowerComponent {
  powerSupply: number;
  powerDemand: number;
  powered: boolean;
}

/** The component bag. All optional: an entity has only the components it needs. */
/** HQ tech level (XP-1). Lives on the Construction Yard; a team's tier is its
 *  highest conyard tier. `upgradingTo` + `ticksLeft` track an upgrade in progress. */
export interface TechComponent { tier: number; upgradingTo: number | null; ticksLeft: number }

/** Stealth (XP-3): cloaked units can't be TARGETED; firing decloaks for a window;
 *  detectors (radar 8t, scouts 5t, anything 1.5t) reveal. Additive. */
export interface StealthComponent { cloaked: boolean; decloakTicks: number }

/** Garrison/transport (XP-4): stored passengers as respawnable snapshots. */
export interface ContainerComponent { capacity: number; stored: { kind: string; hp: number }[] }

/** Concord shields (XP-5): an absorb pool hit before hp; regenerates out of combat. */
export interface ShieldComponent { hp: number; max: number; regenDelay: number }

/** W4 hero kit: per-entity ability cooldowns (abilityId → ticks left; 0 = ready). */
export interface AbilityComponent { cooldowns: Record<string, number> }
/** W4 hero kit: a timed damage buff (Rally Surge) — +dmgBonus while tick < dmgUntilTick. */
export interface BuffComponent { dmgBonus: number; dmgUntilTick: number }

export interface Components {
  position?: PositionComponent;
  velocity?: VelocityComponent;
  health?: HealthComponent;
  faction?: FactionComponent;
  movement?: MovementComponent;
  resource?: ResourceComponent;
  combat?: CombatComponent;
  experience?: ExperienceComponent;
  renderable?: RenderableComponent;
  building?: BuildingComponent;
  production?: ProductionComponent;
  economy?: EconomyComponent;
  harvest?: HarvestComponent;
  selection?: SelectionComponent;
  armor?: ArmorComponent;
  construction?: ConstructionComponent;
  power?: PowerComponent;
  projectile?: ProjectileComponent;
  tech?: TechComponent;
  stealth?: StealthComponent;
  container?: ContainerComponent;
  shield?: ShieldComponent;
  ability?: AbilityComponent;
  buff?: BuffComponent;
}

export type ComponentKey = keyof Components;

export interface Entity {
  readonly id: EntityId;
  readonly components: Components;
}
