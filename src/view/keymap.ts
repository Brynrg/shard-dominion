// ── View: rebindable command keys ───────────────────────────────────────────────
// Pure key translation, so input.ts keeps one switch over the canonical keys and the
// rules below stay unit-testable. Only the field commands are rebindable. Number keys
// (control groups), arrows, F-keys, and the match keys stay fixed by convention.
export type CommandId = 'attack' | 'stop' | 'army' | 'idle' | 'hero' | 'stance' | 'unload' | 'deploy';
export type KeyBindings = Partial<Record<CommandId, string>>;

export const COMMANDS: readonly { id: CommandId; label: string; key: string }[] = [
  { id: 'attack', label: 'Attack-move', key: 'a' },
  { id: 'stop', label: 'Stop', key: 's' },
  { id: 'army', label: 'Select army', key: 'q' },
  { id: 'idle', label: 'Next idle harvester', key: 'i' },
  { id: 'hero', label: 'Select hero', key: 'o' },
  { id: 'stance', label: 'Cycle stance', key: 'x' },
  { id: 'unload', label: 'Unload transport', key: 'u' },
  { id: 'deploy', label: 'Deploy MCV', key: 'd' },
];

const DEFAULTS = new Map(COMMANDS.map(c => [c.id, c.key]));
const RESERVED = new Set(['p', 'm', '+', '=', '-', ' ', ',', '.', 'tab', 'enter', 'escape', 'home', 'shift', 'control', 'alt', 'meta']);

/** The key a command currently answers to. */
export function keyFor(id: CommandId, bindings: KeyBindings): string {
  return bindings[id] ?? DEFAULTS.get(id) ?? '';
}

/** True when a key can never be bound (fixed by other systems, or not a single key). */
export function isReservedKey(key: string): boolean {
  const k = key.toLowerCase();
  return RESERVED.has(k) || /^[0-9]$/.test(k) || /^f\d+$/.test(k) || k.startsWith('arrow');
}

/**
 * What a raw key press means to the command switch.
 * - A bound key returns the command's canonical default key.
 * - A default key whose command moved elsewhere returns null, so it no longer fires
 *   that command and can fall through to the data-driven build hotkeys.
 * - Anything else returns unchanged.
 */
export function translateKey(raw: string, bindings: KeyBindings): string | null {
  const lower = raw.toLowerCase();
  for (const c of COMMANDS) {
    const bound = bindings[c.id];
    if (bound && bound === lower) return c.key;
  }
  for (const c of COMMANDS) {
    if (c.key === lower && bindings[c.id] && bindings[c.id] !== c.key) return null;
  }
  return raw;
}

/**
 * Bind `key` to `id`. Returns the new bindings, or null when the key is reserved.
 * A key held by another command swaps with it, so no command is ever left unreachable.
 */
export function rebind(id: CommandId, key: string, bindings: KeyBindings): KeyBindings | null {
  const k = key.toLowerCase();
  if (isReservedKey(k) || k.length !== 1) return null;
  const next: KeyBindings = { ...bindings };
  const previous = keyFor(id, bindings);
  for (const c of COMMANDS) {
    if (c.id !== id && keyFor(c.id, bindings) === k) next[c.id] = previous;
  }
  next[id] = k;
  return next;
}
