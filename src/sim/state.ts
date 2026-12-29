// ── CONTRACT: SimState — the root of the deterministic world ─────────────────
// The ONLY place the grid / store / rng / map are constructed. Systems receive
// this object; they never build their own (enforced by the systems lint rule).
import { makeEntityStore, type EntityStore } from './store.js';
import { makeGridManager, type GridManager } from './grid.js';
import { generateMap } from './map.js';
import { makeRng, type Rng } from './rng.js';
import { asTick, type Tick } from './ids.js';
import type { WorldPos } from './coords.js';
import { hashInts } from './hash.js';

export interface SimConfig {
  readonly seed: number;
  readonly mapWidth: number;
  readonly mapHeight: number;
  /** Terrain seed override. Missions author their layouts against ONE terrain
   *  (map.seed); harnesses that vary `seed` for run-to-run variance must pin this,
   *  or the mesas move underneath the authored base positions — the difficulty
   *  harness was unknowingly burying the enemy base on 4 of its 5 seeds. */
  readonly terrainSeed?: number;
}

/** A team's researched-refinement ledger (economy depth): completed upgrade ids +
 *  the single in-progress research and its remaining ticks. Deterministic. */
export interface RefinementLedger { done: string[]; researching: string | null; ticksLeft: number }

/** RA-style sidebar structure production (v0.55): ONE structure per team builds
 *  in the sidebar; at ticksLeft 0 it is READY and waits to be placed. Paid
 *  upfront; cancel refunds in full. */
export interface StructureJob { structureId: string; ticksLeft: number; totalTicks: number }

/** Superweapon charge (Phase C3). Keyed `${team}:${structureId}`; `ticksLeft` counts
 *  down to 0 = ready to fire. Authoritative sim state, so it is in `stateHash` and
 *  therefore multiplayer- and replay-safe. */
export interface SuperweaponCharge { ticksLeft: number; totalTicks: number }

/** Delayed orbital / superweapon splash. Lives on SimState so a pending strike
 *  is hashed, saved, and replayed with the rest of the match. */
export interface PendingStrike {
  wx: number;
  wy: number;
  ticksLeft: number;
  radius: number;
  damage: number;
}

export interface SimState {
  /** Current tick (mutable; advanced by runTick). */
  tick: Tick;
  readonly seed: number;
  readonly store: EntityStore;
  readonly grid: GridManager;
  readonly rng: Rng;
  /** Previous-tick positions, for render interpolation (read by the renderer only). */
  readonly prevPositions: Map<number, WorldPos>;
  /** Shard tile density map (mutable; tracks remaining resources per tile). */
  readonly shardDensity: Map<string, number>;
  /** Per-team researched refinements (economy depth). Keyed by team. */
  readonly refinements: Map<string, RefinementLedger>;
  /** RA build flow (v0.55): the per-team sidebar structure job. Keyed by team. */
  readonly structureBuild: Map<string, StructureJob>;
  /** Phase C3: superweapon cooldowns, keyed `${team}:${structureId}`. */
  readonly superweapons: Map<string, SuperweaponCharge>;
  /** In-flight faction strikes and superweapon splashes (command system). */
  readonly pendingStrikes: PendingStrike[];
}

export function makeSimState(cfg: SimConfig): SimState {
  const terrain = generateMap({ seed: cfg.terrainSeed ?? cfg.seed, width: cfg.mapWidth, height: cfg.mapHeight });
  return {
    tick: asTick(0),
    seed: cfg.seed,
    store: makeEntityStore(),
    grid: makeGridManager(terrain),
    rng: makeRng(cfg.seed),
    prevPositions: new Map<number, WorldPos>(),
    shardDensity: new Map<string, number>(),
    refinements: new Map<string, RefinementLedger>(),
    structureBuild: new Map<string, StructureJob>(),
    superweapons: new Map<string, SuperweaponCharge>(),
    pendingStrikes: [],
  };
}

/** Stable small integer for a string (deterministic; for hashing ids). */
function strCode(s: string): number {
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0;
  return h;
}

/**
 * Order-sensitive hash of the DYNAMIC sim state — the substrate of the blocking
 * determinism smoke (`sameSeed + sameCommandLog → identical hash`). Entities are
 * walked in ascending-id order, so any iteration-order nondeterminism changes it.
 */
export function stateHash(state: SimState): number {
  // TP-4 (v0.42): FULL authoritative coverage. The audit found economy, orders,
  // combat state, tech, power, stealth, shields, containers, veterancy, and
  // projectiles all missing — two clients could diverge strategically while
  // reporting identical hashes. Every field folds in with fixed ordering; floats
  // are scaled+rounded so fractional drips hash deterministically.
  const q = (n: number | undefined | null): number => Math.round(((n ?? -1) as number) * 1000);
  const ints: number[] = [state.tick, state.rng.state(), state.store.count()];
  for (const e of state.store.all()) {
    ints.push(e.id);
    const p = e.components.position;
    if (p) ints.push(Math.round(p.wx), Math.round(p.wy));
    const vel = e.components.velocity;
    if (vel) ints.push(q(vel.vx), q(vel.vy));
    const h = e.components.health;
    if (h) ints.push(q(h.hp), h.maxHp);
    const fac = e.components.faction;
    if (fac) ints.push(strCode(fac.team), strCode(fac.faction));
    const eco = e.components.economy;
    if (eco) ints.push(q(eco.credits), eco.cells ?? 0, q(eco.minedTotal), eco.maxStorage, eco.refineryStorage);
    const m = e.components.movement;
    if (m) {
      ints.push(q(m.target?.wx), q(m.target?.wy), m.path.length, m.speed,
        m.flying ? 1 : 0, m.attackMove ? 1 : 0, m.boardTargetId ?? -1,
        m.orderQueue?.length ?? 0, q(m.groupSpeed), q(m.pathGoal?.wx), q(m.pathGoal?.wy));
      for (const wp of m.path) ints.push(q(wp.wx), q(wp.wy));
      for (const w of m.orderQueue ?? []) ints.push(q(w.wx), q(w.wy), w.attackMove ? 1 : 0);
    }
    const c = e.components.combat;
    if (c) ints.push(c.targetId ?? -1, c.cooldownRemaining, c.ammo ?? -1, c.ammoMax ?? -1,
      c.weaponId ? strCode(c.weaponId) : 0,
      c.stance === 'hold' ? 2 : c.stance === 'defensive' ? 1 : 0, c.revealedTicks ?? 0);
    const b = e.components.building;
    if (b) ints.push(q(b.buildProgress), b.powered ? 1 : 0, b.repairing ? 1 : 0,
      b.onSlab ? 1 : 0, b.unfoldFast ? 1 : 0, b.blocksPath ? 1 : 0, b.teamPass ? 1 : 0);
    const t = e.components.tech;
    if (t) ints.push(t.tier, t.upgradingTo ?? -1, t.ticksLeft);
    const st = e.components.stealth;
    if (st) ints.push(st.cloaked ? 1 : 0, st.decloakTicks);
    const sh = e.components.shield;
    if (sh) ints.push(q(sh.hp), sh.max, sh.regenDelay);
    const box = e.components.container;
    if (box) { ints.push(box.capacity, box.stored.length); for (const u of box.stored) ints.push(strCode(u.kind), q(u.hp)); }
    const xp = e.components.experience;
    if (xp) ints.push(xp.kills, xp.rank);
    // W4 hero kit: ability cooldowns (sorted keys) + rally buff are authoritative state.
    const ab = e.components.ability;
    if (ab) { const keys = Object.keys(ab.cooldowns).sort(); ints.push(keys.length); for (const k of keys) ints.push(strCode(k), ab.cooldowns[k] ?? 0); }
    const bf = e.components.buff;
    if (bf) ints.push(q(bf.dmgBonus), bf.dmgUntilTick);
    const prod = e.components.production;
    if (prod) {
      ints.push(prod.queue.length, q(prod.progress), prod.current ? strCode(prod.current) : 0,
        q(prod.rally?.wx), q(prod.rally?.wy));
      for (const k of prod.queue) ints.push(strCode(k));
    }
    const hv = e.components.harvest;
    if (hv) ints.push(q(hv.cargo), hv.state === 'SEEK' ? 0 : hv.state === 'HARVEST' ? 1 : hv.state === 'RETURN' ? 2 : hv.state === 'DOCK' ? 3 : 4,
      hv.targetRefinery ?? -1, hv.targetTile?.tx ?? -1, hv.targetTile?.ty ?? -1);
    const pj = e.components.projectile;
    if (pj) ints.push(pj.target.wx, pj.target.wy, pj.speed, strCode(pj.weaponId), strCode(pj.sourceTeam));
    const pw = e.components.power;
    if (pw) ints.push(pw.powerSupply, pw.powerDemand, pw.powered ? 1 : 0);
    const sel = e.components.selection;
    if (sel) ints.push(sel.selected ? 1 : 0);
    const arm = e.components.armor;
    if (arm) ints.push(strCode(arm.armorClass));
    const con = e.components.construction;
    if (con) {
      ints.push(con.queue.length, q(con.progress), con.currentStructureId ? strCode(con.currentStructureId) : 0);
      for (const id of con.queue) ints.push(strCode(id));
    }
    const res = e.components.resource;
    if (res) ints.push(q(res.cargo), res.capacity);
    const ren = e.components.renderable;
    if (ren) ints.push(strCode(ren.spriteId));
  }
  // RA build flow (v0.55): the sidebar structure jobs are authoritative state.
  for (const team of ['player', 'enemy']) {
    const job = state.structureBuild.get(team);
    ints.push(job ? strCode(job.structureId) : 0, job?.ticksLeft ?? -1, job?.totalTicks ?? -1);
  }
  // Phase C3: superweapon charges are authoritative state too — a desync here would
  // let one seat fire an Ion Cannon the other seat thinks is still charging.
  const swKeys = [...state.superweapons.keys()].sort();
  for (const k of swKeys) {
    const c = state.superweapons.get(k)!;
    ints.push(strCode(k), c.ticksLeft, c.totalTicks);
  }
  ints.push(state.pendingStrikes.length);
  for (const st of state.pendingStrikes) {
    ints.push(Math.round(st.wx), Math.round(st.wy), st.ticksLeft, Math.round(st.radius), st.damage);
  }
  // Shard density is gameplay-critical state (harvesting depletes it; regrowth/blooms
  // will write it) → fold it in, walked in sorted-key order so Map iteration order can't
  // leak nondeterminism into the hash.
  const shardKeys = [...state.shardDensity.keys()].sort();
  for (const k of shardKeys) ints.push(state.shardDensity.get(k)!);
  // Refinements (economy depth): walked in sorted team order; done ids sorted so
  // set-iteration order can't leak into the hash.
  const refTeams = [...state.refinements.keys()].sort();
  for (const team of refTeams) {
    const led = state.refinements.get(team)!;
    ints.push(strCode(team), led.ticksLeft, led.researching ? strCode(led.researching) : -1, led.done.length);
    for (const id of [...led.done].sort()) ints.push(strCode(id));
  }
  return hashInts(ints);
}
