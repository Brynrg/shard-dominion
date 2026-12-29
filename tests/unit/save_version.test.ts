import { describe, it, expect } from 'vitest';
import { parseSave, SAVE_VERSION } from '../../src/view/save.js';

describe('save version gate', () => {
  const valid = {
    version: SAVE_VERSION,
    missionId: 'skirmish',
    tick: 12,
    log: [{ t: 3, i: { type: 'stop' } }],
  };

  it('accepts the current save version', () => {
    expect(parseSave(JSON.stringify(valid))?.missionId).toBe('skirmish');
  });

  it('rejects an unknown version', () => {
    expect(parseSave(JSON.stringify({ ...valid, version: 1 }))).toBeNull();
    expect(parseSave(JSON.stringify({ ...valid, version: 99 }))).toBeNull();
    expect(parseSave(JSON.stringify({ ...valid, version: undefined }))).toBeNull();
  });

  it('rejects corrupt payloads', () => {
    expect(parseSave('not-json')).toBeNull();
    expect(parseSave(JSON.stringify({ version: SAVE_VERSION, missionId: 'skirmish' }))).toBeNull();
  });
});
