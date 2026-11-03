// ── v0.63 counter-aware targeting: pick what your weapon is GOOD against ─────────
// The 2026-11 review: attack-move groups that engage "whatever is nearest" is the
// complaint every RTS review raises. Target score is now distance × threat class ÷
// weapon effectiveness against the candidate's armour (clamped), so a rifleman in
// range of both a tank and infantry shoots the infantry, and a rocket trooper the tank.
import { describe, it, expect } from 'vitest';
import { makeSimState } from '../../src/sim/state.js';
import { orderSystems, runTick } from '../../src/sim/loop.js';
import { makeCombatTargetingSystem } from '../../src/sim/systems/combatTargeting.js';
import { tileToWorldCenter } from '../../src/sim/coords.js';
import { loadWeapons } from '../../src/loaders/loader.js';
import weaponsData from '../../data/weapons.json' with { type: 'json' };
import type { EntityId } from '../../src/sim/ids.js';

const weapons = loadWeapons(weaponsData);

function unit(state: ReturnType<typeof makeSimState>, tx: number, ty: number, team: 'player' | 'enemy', weaponId: string, armorClass: 'LIGHT' | 'HEAVY', hp = 100): EntityId {
  return state.store.create({
    position: tileToWorldCenter({ tx, ty }),
    health: { hp, maxHp: hp },
    armor: { armorClass },
    combat: { weaponId, cooldownRemaining: 0, targetId: null },
    faction: { team, faction: armorClass === 'HEAVY' ? 'assault_tank' : 'infantry' },
  });
}

describe('v0.63 — counter-aware targeting', () => {
  it('a rifleman prefers infantry over a NEARER tank (bullets barely scratch HEAVY armour)', () => {
    const state = makeSimState({ seed: 1, mapWidth: 32, mapHeight: 32 });
    const rifle = unit(state, 10, 10, 'player', 'rifle', 'LIGHT');
    const tank = unit(state, 12, 10, 'enemy', 'tank_shell_v', 'HEAVY');  // 2 tiles away
    const grunt = unit(state, 13, 10, 'enemy', 'rifle', 'LIGHT');        // 3 tiles away, in rifle range (4)
    // Keep the enemies from shooting back — targeting only.
    runTick(state, orderSystems([makeCombatTargetingSystem(weapons)]));
    expect(state.store.get(rifle)!.components.combat!.targetId).toBe(grunt);
    expect(state.store.get(tank)!.components.combat!.targetId).toBe(rifle); // nearest + only option
  });

  it('a poor matchup is still engaged when it is the only thing in range', () => {
    const state = makeSimState({ seed: 2, mapWidth: 32, mapHeight: 32 });
    const rifle = unit(state, 10, 10, 'player', 'rifle', 'LIGHT');
    const tank = unit(state, 12, 10, 'enemy', 'tank_shell_v', 'HEAVY');
    runTick(state, orderSystems([makeCombatTargetingSystem(weapons)]));
    expect(state.store.get(rifle)!.components.combat!.targetId).toBe(tank);
  });

  it('distance still decides between equal matchups (nearest wins)', () => {
    const state = makeSimState({ seed: 3, mapWidth: 32, mapHeight: 32 });
    const rifle = unit(state, 10, 10, 'player', 'rifle', 'LIGHT');
    const near = unit(state, 12, 10, 'enemy', 'rifle', 'LIGHT');
    unit(state, 13, 10, 'enemy', 'rifle', 'LIGHT');
    runTick(state, orderSystems([makeCombatTargetingSystem(weapons)]));
    expect(state.store.get(rifle)!.components.combat!.targetId).toBe(near);
  });
});
