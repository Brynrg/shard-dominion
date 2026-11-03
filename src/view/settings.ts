// ── View: persisted player settings ─────────────────────────────────────────────
// Display, camera, and control preferences. View-only: nothing here reaches the sim,
// so a setting can never change a replay or desync a lockstep match. Audio, EVA voice,
// and team-shape preferences keep their existing storage keys and owners.
import type { ResolutionMode, UiScale } from './stage.js';
import type { KeyBindings } from './keymap.js';

export interface GameSettings {
  uiScale: UiScale;
  resolution: ResolutionMode;
  screenShake: boolean;
  edgeScroll: boolean;
  /** Camera speed multiplier for edge and keyboard scrolling. */
  scrollSpeed: number;
  keys: KeyBindings;
}

export const DEFAULT_SETTINGS: GameSettings = {
  uiScale: 'default',
  resolution: 'auto',
  screenShake: true,
  edgeScroll: true,
  scrollSpeed: 1,
  keys: {},
};

const STORE_KEY = 'shardDominion.settings';

/** Merge stored JSON over the defaults, dropping anything malformed. */
export function parseSettings(raw: string | null): GameSettings {
  if (!raw) return { ...DEFAULT_SETTINGS, keys: {} };
  try {
    const p = JSON.parse(raw) as Partial<GameSettings>;
    return {
      uiScale: p.uiScale === 'small' || p.uiScale === 'large' ? p.uiScale : 'default',
      resolution: p.resolution === 'native' || p.resolution === 'performance' ? p.resolution : 'auto',
      screenShake: p.screenShake !== false,
      edgeScroll: p.edgeScroll !== false,
      scrollSpeed: typeof p.scrollSpeed === 'number' && p.scrollSpeed >= 0.5 && p.scrollSpeed <= 2 ? p.scrollSpeed : 1,
      keys: p.keys && typeof p.keys === 'object' ? { ...p.keys } : {},
    };
  } catch {
    return { ...DEFAULT_SETTINGS, keys: {} };
  }
}

export interface SettingsStore {
  get(): GameSettings;
  update(patch: Partial<GameSettings>): void;
  subscribe(fn: (s: GameSettings) => void): void;
}

export function makeSettings(): SettingsStore {
  let raw: string | null = null;
  try { raw = localStorage.getItem(STORE_KEY); } catch { /* storage unavailable */ }
  let current = parseSettings(raw);
  const listeners: ((s: GameSettings) => void)[] = [];
  return {
    get: () => current,
    update(patch) {
      current = { ...current, ...patch };
      try { localStorage.setItem(STORE_KEY, JSON.stringify(current)); } catch { /* storage unavailable */ }
      for (const fn of listeners) fn(current);
    },
    subscribe(fn) { listeners.push(fn); },
  };
}
