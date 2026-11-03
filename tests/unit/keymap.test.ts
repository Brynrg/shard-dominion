// Rebindable command keys: pure translation rules (drafted by the local coder lane,
// which ran out of output budget mid-file; completed in review).
import { describe, it, expect } from 'vitest';
import { COMMANDS, keyFor, isReservedKey, translateKey, rebind } from '../../src/view/keymap.js';

describe('keymap', () => {
  it('passes keys through unchanged when nothing is rebound', () => {
    expect(translateKey('a', {})).toBe('a');
    expect(translateKey('A', {})).toBe('A');
    expect(translateKey('k', {})).toBe('k');
  });

  it('routes a bound key to the command and releases its old key', () => {
    const b = { attack: 'z' };
    expect(translateKey('z', b)).toBe('a');
    expect(translateKey('Z', b)).toBe('a');
    expect(translateKey('a', b)).toBeNull();
    expect(translateKey('s', b)).toBe('s');
  });

  it('reports the live key for a command', () => {
    expect(keyFor('attack', {})).toBe('a');
    expect(keyFor('attack', { attack: 'z' })).toBe('z');
  });

  it('knows which keys are fixed', () => {
    for (const k of ['1', '9', 'p', 'M', 'F1', 'ArrowLeft', 'Escape', 'Home', '+', '-']) expect(isReservedKey(k)).toBe(true);
    for (const k of ['z', 'k']) expect(isReservedKey(k)).toBe(false);
  });

  it('refuses reserved keys', () => {
    expect(rebind('attack', '1', {})).toBeNull();
    expect(rebind('attack', 'F2', {})).toBeNull();
    expect(rebind('attack', 'Dead', {})).toBeNull();
  });

  it('normalises case when binding', () => {
    expect(rebind('attack', 'Z', {})).toEqual({ attack: 'z' });
  });

  it('swaps on a clash so no command becomes unreachable', () => {
    const b = rebind('attack', 's', {})!;
    expect(b.attack).toBe('s');
    expect(b.stop).toBe('a');
    expect(translateKey('s', b)).toBe('a');
    expect(translateKey('a', b)).toBe('s');
  });

  it('ships a sane default table', () => {
    expect(COMMANDS).toHaveLength(8);
    expect(new Set(COMMANDS.map(c => c.key)).size).toBe(8);
    for (const c of COMMANDS) expect(isReservedKey(c.key)).toBe(false);
  });
});
