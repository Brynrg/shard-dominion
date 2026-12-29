import { describe, expect, it } from 'vitest';
import weapons from '../../data/weapons.json';
import { fogTarget } from '../../src/view/fog';
import { shotStyle } from '../../src/view/fx';
import { tileHash, valueNoise } from '../../src/view/noise';
import { paragraphsOf } from '../../src/view/onboarding';
import { paintsFor } from '../../src/view/spritebank';

describe('paintsFor', () => {
  it('never gives both sides of a battle the same paint', () => {
    const factions = ['concord', 'emberhand', 'shardborn', undefined];
    for (const own of factions) for (const foe of factions) {
      const paint = paintsFor(own, foe);
      expect(paint.own, `${own} against ${foe}`).not.toBe(paint.foe);
    }
  });
});

describe('fogTarget', () => {
  it('goes from clear to remembered to hidden', () => {
    expect(fogTarget(true, true)).toBe(0);
    expect(fogTarget(false, true)).toBeGreaterThan(0);
    expect(fogTarget(false, false)).toBeGreaterThan(fogTarget(false, true));
  });
});

describe('shotStyle', () => {
  it('draws every weapon in a style that suits its type', () => {
    const allowed: Record<string, string[]> = {
      BULLET: ['tracer', 'laser'], ROCKET: ['rocket'], SHELL: ['cannon'], SIEGE: ['cannon'],
      SONIC: ['sonic', 'repair'], FLAME: ['flame'], EXPLOSIVE: ['charge'],
    };
    for (const [id, weapon] of Object.entries(weapons.weapons)) {
      expect(allowed[weapon.type], id).toContain(shotStyle(id, weapon.type).style);
    }
  });
  it('falls back to the weapon type for a weapon it has no style for', () => {
    expect(shotStyle('not_yet_drawn', 'ROCKET').style).toBe('rocket');
    expect(shotStyle(null, undefined).style).toBe('tracer');
  });
});

describe('ground noise', () => {
  it('is repeatable and stays in range', () => {
    for (let i = 0; i < 200; i++) {
      const hash = tileHash(i, i * 7, 3), noise = valueNoise(i * 0.37, i * 0.91, 3);
      expect(hash).toBe(tileHash(i, i * 7, 3));
      expect(hash).toBeGreaterThanOrEqual(0);
      expect(hash).toBeLessThan(1);
      expect(noise).toBeGreaterThanOrEqual(0);
      expect(noise).toBeLessThan(1);
    }
  });
});

describe('paragraphsOf', () => {
  it('rejoins hand-wrapped lines and names the speaker', () => {
    expect(paragraphsOf(['The ridge', 'is ours.', '', 'Vance: "Hold it', 'until dawn."'])).toEqual([
      { speaker: '', text: 'The ridge is ours.' },
      { speaker: 'Vance', text: '"Hold it until dawn."' },
    ]);
  });
});
