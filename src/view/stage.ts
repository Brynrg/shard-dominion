// ── View: the stage — logical layout size vs. real display pixels ───────────────
// The game used to draw into a fixed 800×600 backing store and let CSS stretch it,
// so a 1080p or Retina display showed blurred, pillarboxed 4:3. Now there are three
// separate sizes:
//   LOGICAL  (w, h): what every layout and hit-test works in. Height targets 720, so a
//                    bigger display shows MORE battlefield, not just bigger pixels.
//   CSS      (cssW, cssH): the on-screen box, letterboxed only past 4:3 and ultrawide.
//   BACKING  (backingW, backingH): real device pixels, capped so 4K stays affordable.
// A window of 800×600 CSS px at DPR 1 resolves to exactly 800×600 at every level, so
// classic-size play and the fixed-coordinate browser gates are unchanged.
export type UiScale = 'small' | 'default' | 'large';
export type ResolutionMode = 'auto' | 'native' | 'performance';

export const MIN_LOGICAL_W = 800;
export const MIN_LOGICAL_H = 600;
const MIN_ASPECT = 4 / 3;
// "21:9" monitors are really 2.39 (3440×1440) to 2.4 (3840×1600). Past that: pillarbox.
const MAX_ASPECT = 2.4;
/** Logical height once the window is tall enough. Smaller UI = more field. */
const TARGET_H: Record<UiScale, number> = { small: 880, default: 720, large: MIN_LOGICAL_H };
/** Roughly 4K. Canvas 2D fill cost scales with pixels; past this it is wasted work. */
const MAX_BACKING_PIXELS = 3840 * 2160;

export interface StageInput {
  viewW: number;
  viewH: number;
  dpr: number;
  uiScale?: UiScale;
  mode?: ResolutionMode;
  /** Adaptive multiplier in (0, 1]: `auto` lowers it when frames run long. */
  quality?: number;
}

export interface StageMetrics {
  /** Logical layout size. */
  w: number;
  h: number;
  /** On-screen CSS box. */
  cssW: number;
  cssH: number;
  /** CSS px per logical px. */
  scale: number;
  /** Real canvas size. */
  backingW: number;
  backingH: number;
}

/** Pure layout maths: no DOM, so every case is unit-testable. */
export function computeStage(input: StageInput): StageMetrics {
  const viewW = Math.max(1, input.viewW);
  const viewH = Math.max(1, input.viewH);
  const aspect = viewW / viewH;
  // Fill rules: below the classic 4:3 floor the box stays 4:3 wide (the one letterbox
  // case); past ultrawide the box caps at 2.4:1 (pillarbox). In between, a TALL
  // window (e.g. 390×844 phone portrait) fills its height exactly — so a 720-tall
  // desktop window draws 1280×720 with NO black side margins — while a SHORT wide
  // window keeps its 4:3-shaped box at full width instead of overflowing above the
  // viewport. Integer-friendly sizes (800×600, 1920×1080, …) resolve to whole ratios.
  let cssW = viewW;
  let cssH = viewH;
  if (aspect < MIN_ASPECT) cssH = viewW / MIN_ASPECT;
  else if (aspect > MAX_ASPECT) cssW = viewH * MAX_ASPECT;
  else if (aspect < 800 / MIN_LOGICAL_H) cssH = viewH;
  cssW = Math.max(1, Math.floor(cssW));
  cssH = Math.max(1, Math.floor(cssH));

  const target = TARGET_H[input.uiScale ?? 'default'];
  // Below the minimum: shrink to fit. Between minimum and target: 1:1 (extra height is
  // extra field). Past the target: scale up, keeping the UI a sensible physical size.
  const scale = cssH <= MIN_LOGICAL_H ? cssH / MIN_LOGICAL_H
    : cssH < target ? 1
    : cssH / target;
  const w = Math.max(MIN_LOGICAL_W, Math.round(cssW / scale));
  const h = Math.max(MIN_LOGICAL_H, Math.round(cssH / scale));

  const dpr = Math.max(0.5, input.dpr || 1);
  // Never render below one backing pixel per logical pixel (unless the display
  // itself has fewer): text and 1px rules fall apart under that.
  const floor = Math.min(1 / scale, dpr);
  const mode = input.mode ?? 'auto';
  let ratio = mode === 'performance' ? floor : Math.max(floor, dpr * (input.quality ?? 1));
  const pixels = cssW * cssH * ratio * ratio;
  if (pixels > MAX_BACKING_PIXELS) ratio = Math.max(floor, ratio * Math.sqrt(MAX_BACKING_PIXELS / pixels));
  return {
    w, h, cssW, cssH, scale,
    backingW: Math.max(1, Math.round(cssW * ratio)),
    backingH: Math.max(1, Math.round(cssH * ratio)),
  };
}

export interface Stage {
  readonly w: number;
  readonly h: number;
  metrics(): StageMetrics;
  /** Call at the top of each frame: applies a pending resize and the base transform. */
  begin(ctx: CanvasRenderingContext2D): void;
  /** Feed the frame time; `auto` mode trades resolution for frame rate when needed. */
  noteFrame(dtMs: number): void;
  configure(opts: { uiScale?: UiScale; mode?: ResolutionMode }): void;
  /** True when the current mode wants cheaper rendering (fewer post effects). */
  lowFidelity(): boolean;
}

const SLOW_FRAME_MS = 28;
const SLOW_FRAMES_BEFORE_DROP = 90;
const WARMUP_FRAMES = 120;

export function makeStage(canvas: HTMLCanvasElement, initial: { uiScale?: UiScale; mode?: ResolutionMode } = {}): Stage {
  let uiScale = initial.uiScale ?? 'default';
  let mode = initial.mode ?? 'auto';
  let quality = 1;
  let frames = 0;
  let slowRun = 0;
  let ema = 16;
  let needsApply = true;

  const measure = (): StageMetrics => computeStage({
    viewW: window.innerWidth, viewH: window.innerHeight,
    dpr: window.devicePixelRatio || 1, uiScale, mode, quality,
  });
  let m = measure();

  function refresh(): void {
    m = measure();
    canvas.style.width = `${m.cssW}px`;
    canvas.style.height = `${m.cssH}px`;
    needsApply = true; // the backing store resizes at the next frame boundary (no flash)
  }
  function applyBacking(): void {
    if (canvas.width !== m.backingW) canvas.width = m.backingW;
    if (canvas.height !== m.backingH) canvas.height = m.backingH;
    needsApply = false;
  }
  refresh();
  applyBacking();
  window.addEventListener('resize', refresh);
  document.addEventListener('fullscreenchange', refresh);
  // Dragging the window to a monitor with a different pixel density fires no resize.
  const watchDensity = (): void => {
    window.matchMedia(`(resolution: ${window.devicePixelRatio || 1}dppx)`)
      .addEventListener('change', () => { refresh(); watchDensity(); }, { once: true });
  };
  watchDensity();

  return {
    get w() { return m.w; },
    get h() { return m.h; },
    metrics: () => m,
    begin(ctx) {
      if (needsApply) applyBacking();
      ctx.setTransform(m.backingW / m.w, 0, 0, m.backingH / m.h, 0, 0);
      ctx.imageSmoothingEnabled = true;
      // Sheets ship near display size, so bilinear holds up. 'high' cost 4× the frame
      // rate on a CPU rasteriser for a difference only visible when zoomed far out.
      ctx.imageSmoothingQuality = mode === 'native' ? 'medium' : 'low';
    },
    noteFrame(dtMs) {
      if (mode !== 'auto' || document.hidden) return;
      frames += 1;
      ema += (dtMs - ema) * 0.05;
      if (frames < WARMUP_FRAMES) return;
      slowRun = ema > SLOW_FRAME_MS ? slowRun + 1 : 0;
      if (slowRun < SLOW_FRAMES_BEFORE_DROP || quality <= 0.5) return;
      slowRun = 0;
      frames = 0;
      ema = 16;
      quality = Math.max(0.5, quality * 0.8);
      refresh();
    },
    configure(opts) {
      if (opts.uiScale) uiScale = opts.uiScale;
      if (opts.mode) mode = opts.mode;
      quality = 1;
      frames = 0;
      slowRun = 0;
      refresh();
    },
    lowFidelity: () => mode === 'performance',
  };
}

/** Enter/leave fullscreen. Resolves false where the browser or an iframe refuses. */
export async function toggleFullscreen(): Promise<boolean> {
  try {
    if (document.fullscreenElement) await document.exitFullscreen();
    else await document.documentElement.requestFullscreen();
    return true;
  } catch {
    return false;
  }
}
