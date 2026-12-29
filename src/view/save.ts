// ── FG-6 save payload: versioned command-log replay ───────────────────────────
// Continue / watch / quickload all go through parseSave so an unknown version
// cannot be replayed as if it were the current format.

export const SAVE_VERSION = 2 as const;

export interface SavePayload {
  version: typeof SAVE_VERSION;
  missionId: string;
  faction?: string;
  difficulty?: string;
  tick: number;
  log: { t: number; i: unknown }[];
  boot?: { bonus?: number; deployment?: { squads: number; credits: number }; choice?: string | null };
}

export function parseSave(raw: string | null | undefined): SavePayload | null {
  if (!raw) return null;
  try {
    const save = JSON.parse(raw) as Partial<SavePayload> & { version?: unknown };
    if (save.version !== SAVE_VERSION) return null;
    if (typeof save.missionId !== 'string' || save.missionId.length === 0) return null;
    if (typeof save.tick !== 'number' || !Number.isFinite(save.tick) || save.tick < 0) return null;
    if (!Array.isArray(save.log)) return null;
    return save as SavePayload;
  } catch {
    return null;
  }
}
