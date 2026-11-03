// ── v0.63 group march: formation orders move at the slowest member's pace ────────
// The 2026-11 playtest: an attack-move strung a mixed army across the whole map; the
// hero (fastest) reached the enemy base alone, died, and the mission failed ~100 s
// after the order. WC3 moves a selected group at its slowest unit's speed; Tempest
// Rising ships it as ALT-move. Here it is the default for every formation order,
// for the player and for the AI's assault waves alike.
// (Packet W5a was drafted by the local coder; rewritten in review — it had the
// runTick/component APIs wrong.)
import { describe, it, expect, beforeEach } from 'vitest';
import { makeSimState, type SimState } from '../../src/sim/state.js';
import { makeCommandSystem } from '../../src/sim/systems/command.js';
import { makeCommandQueue, type CommandQueue } from '../../src/view/input.js';
import { makeMovementSystem } from '../../src/sim/systems/movement.js';
import { makeCombatTargetingSystem } from '../../src/sim/systems/combatTargeting.js';
import { makeDamageSystem } from '../../src/sim/systems/damage.js';
import { makeProductionSystem } from '../../src/sim/systems/production.js';
import { orderSystems, runTick, type SimSystem } from '../../src/sim/loop.js';
import { TILE_SUBUNITS, tileToWorldCenter } from '../../src/sim/coords.js';
import { loadUnits } from '../../src/loaders/units.js';
import { loadStructures } from '../../src/loaders/structures.js';
import { loadWeapons } from '../../src/loaders/loader.js';
import unitsData from '../../data/units.json' with { type: 'json' };
import structuresData from '../../data/structures.json' with { type: 'json' };
import weaponsData from '../../data/weapons.json' with { type: 'json' };

const units = loadUnits(unitsData);
const structures = loadStructures(structuresData);
const weapons = loadWeapons(weaponsData);

function build(): { state: SimState; queue: CommandQueue; systems: SimSystem[] } {
  const state = makeSimState({ seed: 1, mapWidth: 40, mapHeight: 32 });
  const queue = makeCommandQueue();
  const systems = orderSystems([
    makeCommandSystem(queue, structures, ['warden', 'vane'], [], units),
    makeMovementSystem(),
    makeCombatTargetingSystem(weapons),
    makeDamageSystem(weapons),
    makeProductionSystem(units),
  ]);
  return { state, queue, systems };
}
function addSoldier(state: SimState, tx: number, ty: number, selected = true) {
  return state.store.create({
    position: tileToWorldCenter({ tx, ty }),
    health: { hp: 20, maxHp: 20 },
    armor: { armorClass: 'LIGHT' },
    movement: { target: null, path: [], speed: 12 },
    combat: { weaponId: 'rifle', cooldownRemaining: 0, targetId: null },
    faction: { team: 'player', faction: 'infantry' },
    ...(selected ? { selection: { selected: true } } : {}),
  });
}
function addTank(state: SimState, tx: number, ty: number, selected = true) {
  return state.store.create({
    position: tileToWorldCenter({ tx, ty }),
    health: { hp: 200, maxHp: 200 },
    armor: { armorClass: 'HEAVY' },
    movement: { target: null, path: [], speed: 6 },
    combat: { weaponId: 'tank_shell_v', cooldownRemaining: 0, targetId: null },
    faction: { team: 'player', faction: 'assault_tank' },
    ...(selected ? { selection: { selected: true } } : {}),
  });
}
const DEST = tileToWorldCenter({ tx: 36, ty: 10 });
const DEST_TILE = { tx: 36, ty: 10 };

describe('v0.63 — group march', () => {
  let state: SimState; let queue: CommandQueue; let systems: SimSystem[];
  beforeEach(() => { ({ state, queue, systems } = build()); });

  it('a mixed cohort attack-moves at the tank\'s pace and arrives together', () => {
    const inf = addSoldier(state, 4, 10);
    const tank = addTank(state, 4, 11);
    queue.push({ type: 'attack-move', target: DEST, tile: DEST_TILE });
    runTick(state, systems);
    expect(state.store.get(inf)!.components.movement!.groupSpeed).toBe(6);
    expect(state.store.get(tank)!.components.movement!.groupSpeed).toBe(6);
    for (let t = 0; t < 120; t++) runTick(state, systems);
    const pi = state.store.get(inf)!.components.position!;
    const pt = state.store.get(tank)!.components.position!;
    expect(Math.hypot(pi.wx - pt.wx, pi.wy - pt.wy)).toBeLessThan(TILE_SUBUNITS * 2.5);
    // The infantry did NOT run at its own 12/tick: 121 ticks at 6 ≈ 726 world units.
    expect(pi.wx - tileToWorldCenter({ tx: 4, ty: 10 }).wx).toBeLessThan(121 * 7);
  });

  it('control — a lone unit keeps its full speed (no cap)', () => {
    const inf = addSoldier(state, 4, 10);
    queue.push({ type: 'attack-move', target: DEST, tile: DEST_TILE });
    runTick(state, systems);
    expect(state.store.get(inf)!.components.movement!.groupSpeed).toBeUndefined();
    for (let t = 0; t < 40; t++) runTick(state, systems);
    const p = state.store.get(inf)!.components.position!;
    expect(p.wx - tileToWorldCenter({ tx: 4, ty: 10 }).wx).toBeGreaterThanOrEqual(41 * 12 - TILE_SUBUNITS);
  });

  it('stop clears the cap along with the order', () => {
    const inf = addSoldier(state, 4, 10);
    const tank = addTank(state, 4, 11);
    queue.push({ type: 'attack-move', target: DEST, tile: DEST_TILE });
    for (let t = 0; t < 5; t++) runTick(state, systems);
    queue.push({ type: 'stop' });
    runTick(state, systems);
    for (const id of [inf, tank]) {
      const mv = state.store.get(id)!.components.movement!;
      expect(mv.groupSpeed).toBeUndefined();
      expect(mv.target).toBeNull();
    }
  });

  it('a plain right-click move onto open ground matches pace too; a direct enemy target does not', () => {
    const inf = addSoldier(state, 4, 10);
    const tank = addTank(state, 4, 11);
    queue.push({ type: 'order', target: DEST, tile: DEST_TILE });
    runTick(state, systems);
    expect(state.store.get(inf)!.components.movement!.groupSpeed).toBe(6);
    // Right-click ON an enemy: converge at full speed (the classic direct attack).
    const foe = state.store.create({
      position: tileToWorldCenter({ tx: 20, ty: 10 }),
      health: { hp: 300, maxHp: 300 }, armor: { armorClass: 'HEAVY' },
      combat: { weaponId: 'rifle', cooldownRemaining: 0, targetId: null },
      faction: { team: 'enemy', faction: 'assault_tank' },
    });
    const fp = state.store.get(foe)!.components.position!;
    queue.push({ type: 'order', target: fp, tile: { tx: 20, ty: 10 } });
    runTick(state, systems);
    expect(state.store.get(inf)!.components.movement!.groupSpeed).toBeUndefined();
    expect(state.store.get(tank)!.components.movement!.groupSpeed).toBeUndefined();
  });

  it('is deterministic: two identical runs land both units on identical coordinates', () => {
    const runs = [0, 1].map(() => {
      const w = build();
      const inf = addSoldier(w.state, 4, 10);
      const tank = addTank(w.state, 4, 11);
      w.queue.push({ type: 'attack-move', target: DEST, tile: DEST_TILE });
      for (let t = 0; t < 200; t++) runTick(w.state, w.systems);
      const pi = w.state.store.get(inf)!.components.position!;
      const pt = w.state.store.get(tank)!.components.position!;
      return [pi.wx, pi.wy, pt.wx, pt.wy];
    });
    expect(runs[0]).toEqual(runs[1]);
  });
});
