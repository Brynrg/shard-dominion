// Hash coverage: every ECS component and the previously omitted movement /
// selection / pending-strike fields must move stateHash. Positions stay integer.
import { describe, it, expect } from 'vitest';
import { makeSimState, stateHash, type SimState } from '../../src/sim/state.js';
import type { ComponentKey, Components } from '../../src/sim/components.js';
import { tileToWorldCenter } from '../../src/sim/coords.js';
import { makeCommandSystem } from '../../src/sim/systems/command.js';
import { makeCommandQueue } from '../../src/view/input.js';
import { makeMovementSystem } from '../../src/sim/systems/movement.js';
import { orderSystems, runTick } from '../../src/sim/loop.js';
import { loadStructures } from '../../src/loaders/structures.js';
import structuresData from '../../data/structures.json' with { type: 'json' };

const structures = loadStructures(structuresData);

function seeded(): SimState {
  const state = makeSimState({ seed: 3, mapWidth: 32, mapHeight: 32 });
  state.store.create({
    position: tileToWorldCenter({ tx: 8, ty: 8 }),
    velocity: { vx: 0, vy: 0 },
    health: { hp: 20, maxHp: 20 },
    faction: { team: 'player', faction: 'infantry' },
    movement: {
      target: { wx: 3000, wy: 3000 },
      path: [{ wx: 2200, wy: 2200 }, { wx: 3000, wy: 3000 }],
      pathGoal: { wx: 3000, wy: 3000 },
      speed: 12,
      groupSpeed: 8,
      orderQueue: [],
    },
    resource: { cargo: 0, capacity: 10 },
    combat: { weaponId: 'rifle', cooldownRemaining: 0, targetId: null, ammo: 4, ammoMax: 4 },
    experience: { kills: 0, rank: 0 },
    renderable: { spriteId: 'infantry' },
    building: { onSlab: true, buildProgress: 100, powered: true },
    production: { queue: [], progress: 0, current: null, rally: null },
    economy: { credits: 100, refineryStorage: 0, maxStorage: 2000, cells: 0, minedTotal: 0 },
    harvest: { state: 'IDLE', targetTile: null, targetRefinery: null, cargo: 0 },
    selection: { selected: false },
    armor: { armorClass: 'LIGHT' },
    construction: { queue: [], progress: 0, currentStructureId: null },
    power: { powerSupply: 10, powerDemand: 4, powered: true },
    projectile: { weaponId: 'cannon', sourceTeam: 'player', target: { wx: 100, wy: 100 }, speed: 20 },
    tech: { tier: 1, upgradingTo: null, ticksLeft: 0 },
    stealth: { cloaked: false, decloakTicks: 0 },
    container: { capacity: 4, stored: [] },
    shield: { hp: 10, max: 10, regenDelay: 0 },
    ability: { cooldowns: { blink: 0 } },
    buff: { dmgBonus: 0, dmgUntilTick: 0 },
  });
  return state;
}

const mutators: Record<ComponentKey, (c: Components) => void> = {
  position: c => { c.position = { wx: (c.position?.wx ?? 0) + 1, wy: c.position?.wy ?? 0 }; },
  velocity: c => { c.velocity = { vx: 1, vy: 0 }; },
  health: c => { c.health = { hp: (c.health?.hp ?? 1) - 1, maxHp: c.health?.maxHp ?? 1 }; },
  faction: c => { c.faction = { team: 'enemy', faction: c.faction?.faction ?? 'infantry' }; },
  movement: c => { c.movement = { ...c.movement!, groupSpeed: 3 }; },
  resource: c => { c.resource = { cargo: 2, capacity: c.resource?.capacity ?? 10 }; },
  combat: c => { c.combat = { ...c.combat!, cooldownRemaining: 4 }; },
  experience: c => { c.experience = { kills: 2, rank: 1 }; },
  renderable: c => { c.renderable = { spriteId: 'tank' }; },
  building: c => { c.building = { ...c.building!, repairing: true }; },
  production: c => { c.production = { ...c.production!, queue: ['infantry'] }; },
  economy: c => { c.economy = { ...c.economy!, credits: (c.economy?.credits ?? 0) + 1 }; },
  harvest: c => { c.harvest = { ...c.harvest!, cargo: 5 }; },
  selection: c => { c.selection = { selected: true }; },
  armor: c => { c.armor = { armorClass: 'HEAVY' }; },
  construction: c => { c.construction = { queue: ['barracks'], progress: 10, currentStructureId: 'barracks' }; },
  power: c => { c.power = { ...c.power!, powered: false }; },
  projectile: c => { c.projectile = { ...c.projectile!, speed: 9 }; },
  tech: c => { c.tech = { ...c.tech!, tier: 2 }; },
  stealth: c => { c.stealth = { cloaked: true, decloakTicks: 3 }; },
  container: c => { c.container = { capacity: 4, stored: [{ kind: 'infantry', hp: 10 }] }; },
  shield: c => { c.shield = { ...c.shield!, hp: 1 }; },
  ability: c => { c.ability = { cooldowns: { blink: 7 } }; },
  buff: c => { c.buff = { dmgBonus: 0.2, dmgUntilTick: 40 }; },
};

describe('stateHash coverage', () => {
  it('changes when any component is mutated', () => {
    for (const key of Object.keys(mutators) as ComponentKey[]) {
      const state = seeded();
      const before = stateHash(state);
      mutators[key](state.store.all()[0]!.components);
      expect(stateHash(state), `${key} must be in the hash`).not.toBe(before);
    }
  });

  it('hashes path waypoints, pathGoal, groupSpeed, and selection', () => {
    const state = seeded();
    const mv = state.store.all()[0]!.components.movement!;
    const base = stateHash(state);
    mv.path = [{ wx: 1, wy: 1 }, { wx: 3000, wy: 3000 }];
    expect(stateHash(state)).not.toBe(base);
    const afterPath = stateHash(state);
    mv.pathGoal = { wx: 9, wy: 9 };
    expect(stateHash(state)).not.toBe(afterPath);
    const afterGoal = stateHash(state);
    mv.groupSpeed = 1;
    expect(stateHash(state)).not.toBe(afterGoal);
    const afterPace = stateHash(state);
    state.store.all()[0]!.components.selection = { selected: true };
    expect(stateHash(state)).not.toBe(afterPace);
  });

  it('hashes pending strikes on SimState', () => {
    const state = seeded();
    const before = stateHash(state);
    state.pendingStrikes.push({ wx: 100, wy: 100, ticksLeft: 12, radius: 640, damage: 250 });
    expect(stateHash(state)).not.toBe(before);
  });

  it('keeps mover positions on the integer lattice', () => {
    const state = makeSimState({ seed: 4, mapWidth: 32, mapHeight: 32 });
    const queue = makeCommandQueue();
    const systems = orderSystems([
      makeCommandSystem(queue, structures),
      makeMovementSystem(),
    ]);
    const id = state.store.create({
      position: tileToWorldCenter({ tx: 6, ty: 6 }),
      movement: { target: null, path: [], speed: 11 },
      faction: { team: 'player', faction: 'infantry' },
      health: { hp: 20, maxHp: 20 },
      selection: { selected: true },
    });
    state.store.create({
      position: tileToWorldCenter({ tx: 6, ty: 6 }),
      movement: { target: null, path: [], speed: 11 },
      faction: { team: 'player', faction: 'infantry' },
      health: { hp: 20, maxHp: 20 },
      selection: { selected: true },
    });
    queue.push({ type: 'move', target: tileToWorldCenter({ tx: 14, ty: 10 }) });
    for (let t = 0; t < 40; t++) runTick(state, systems);
    for (const e of state.store.all()) {
      const p = e.components.position;
      if (!p) continue;
      expect(Number.isInteger(p.wx), `wx ${p.wx}`).toBe(true);
      expect(Number.isInteger(p.wy), `wy ${p.wy}`).toBe(true);
    }
    expect(state.store.get(id)?.components.position).toBeTruthy();
  });
});
