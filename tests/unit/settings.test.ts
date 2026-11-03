// Stored settings are untrusted input: a corrupt or stale value must fall back cleanly.
import { describe, it, expect } from 'vitest';
import { DEFAULT_SETTINGS, parseSettings } from '../../src/view/settings.js';

describe('parseSettings', () => {
  it('returns defaults for nothing stored or broken JSON', () => {
    expect(parseSettings(null)).toEqual(DEFAULT_SETTINGS);
    expect(parseSettings('{not json')).toEqual(DEFAULT_SETTINGS);
  });

  it('keeps valid values', () => {
    const s = parseSettings(JSON.stringify({ uiScale: 'large', resolution: 'performance', screenShake: false, edgeScroll: false, scrollSpeed: 1.5, keys: { attack: 'z' } }));
    expect(s).toEqual({ uiScale: 'large', resolution: 'performance', screenShake: false, edgeScroll: false, scrollSpeed: 1.5, keys: { attack: 'z' } });
  });

  it('rejects out-of-range and wrong-typed values field by field', () => {
    const s = parseSettings(JSON.stringify({ uiScale: 'huge', resolution: 8, scrollSpeed: 99, keys: 'nope' }));
    expect(s).toEqual(DEFAULT_SETTINGS);
  });

  it('never shares the default key table with a caller', () => {
    parseSettings(null).keys.attack = 'z';
    expect(DEFAULT_SETTINGS.keys).toEqual({});
  });
});
