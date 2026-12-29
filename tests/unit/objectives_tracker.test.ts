import { describe, it, expect } from 'vitest';
import { makeSimState } from '../../src/sim/state.js';
import { makeObjectivesSystem } from '../../src/sim/systems/objectives.js';
import { tileToWorldCenter } from '../../src/sim/coords.js';

function addYard(state: ReturnType<typeof makeSimState>, team: 'player' | 'enemy') {
  state.store.create({
    position: tileToWorldCenter({ tx: 8, ty: 8 }),
    building: { onSlab: true, buildProgress: 100, powered: true },
    faction: { team, faction: 'construction_yard' },
    health: { hp: 2000, maxHp: 2000 },
    production: { queue: [], progress: 0 },
    tech: { tier: 1, upgradingTo: null, ticksLeft: 0 },
  });
}

describe('objectives defeat tracker isolation', () => {
  it('a later mission does not inherit ever-had-a-base from an earlier system', () => {
    const first = makeSimState({ seed: 1, mapWidth: 16, mapHeight: 16 });
    addYard(first, 'player');
    addYard(first, 'enemy');
    const sysA = makeObjectivesSystem(
      [{ type: 'eliminate', team: 'enemy', primary: true, text: 'wipe' }],
      [{ type: 'defeated', team: 'player' }],
    );
    sysA.run(first);

    // Fresh mission: enemy never fielded a base, only a rifleman. The RA
    // "lost the yard" rule must NOT fire just because a previous system saw a base.
    const second = makeSimState({ seed: 2, mapWidth: 16, mapHeight: 16 });
    second.store.create({
      position: tileToWorldCenter({ tx: 4, ty: 4 }),
      faction: { team: 'enemy', faction: 'infantry' },
      health: { hp: 20, maxHp: 20 },
      combat: { weaponId: 'rifle', cooldownRemaining: 0, targetId: null },
      movement: { target: null, path: [], speed: 10 },
    });
    const sysB = makeObjectivesSystem(
      [{ type: 'eliminate', team: 'enemy', primary: true, text: 'wipe' }],
    );
    sysB.run(second);
    expect(sysB.result.won).toBe(false);
  });
});
