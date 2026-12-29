// ── View: type and ink shared by the canvas HUD ───────────────────────────────
// Rajdhani (SIL OFL, public/fonts) is condensed, so labels keep their size in a narrow
// sidebar. Symbols it lacks (◈ ⬡ ✔) fall through to the system face.
const FAMILY = "Rajdhani, 'Segoe UI', 'Helvetica Neue', Arial, sans-serif";

const fonts = new Map<string, string>();
/** A canvas font string. Cached: this runs dozens of times a frame. */
export function font(px: number, weight: 500 | 600 | 700 = 600): string {
  const key = `${weight}|${px}`;
  let f = fonts.get(key);
  if (!f) { f = `${weight} ${px}px ${FAMILY}`; fonts.set(key, f); }
  return f;
}

export const INK = {
  text: '#eef2f6', soft: '#b9c7d4', dim: '#7f8d9c',
  gold: '#ffd06a', cyan: '#5fe3ff', good: '#66d98c', bad: '#ff6a55', violet: '#c9a6ff',
  panel: 'rgba(9,12,18,0.9)', line: 'rgba(160,190,215,0.28)',
} as const;

/** Fetch the faces up front; text drawn before they land uses the fallback. */
export function loadFonts(baseUrl = 'fonts'): void {
  if (typeof FontFace === 'undefined') return;
  for (const weight of [500, 600, 700]) {
    const face = new FontFace('Rajdhani', `url(${baseUrl}/rajdhani-latin-${weight}-normal.woff2)`, { weight: String(weight), display: 'swap' });
    document.fonts.add(face);
    void face.load().catch(() => { /* the fallback face stays */ });
  }
}
