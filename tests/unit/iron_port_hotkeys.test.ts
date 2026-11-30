// iron-meridian port: Space last-event jump, ','/'.' camera bookmark, F5/F9 quicksave.
// Pure node run: input.ts wants `window`, which the node test environment lacks, so the
// harness installs a tiny EventTarget-shaped stub and dispatches keydowns through it.
import { describe, expect, it } from 'vitest';
import { makeInputHandlers, makeCommandQueue } from '../../src/view/input.js';
import type { Camera } from '../../src/sim/coords.js';
import { makeSimState } from '../../src/sim/state.js';
import { tileToWorldCenter, screenToWorld, TILE_SUBUNITS, TILE_SIZE_PX } from '../../src/sim/coords.js';

interface FakeKeyEvent {
  key: string;
  target: unknown;
  repeat: boolean;
  defaultPrevented: boolean;
  preventDefault: () => void;
}

const g = globalThis as unknown as { window?: FakeWindow; HTMLElement?: unknown };
g.HTMLElement ??= class {};

// A minimal listener registry shaped like the DOM's window object.
function makeWindowStub() {
  const sets = new Map<string, Set<(e: FakeKeyEvent) => void>>();
  return {
    addEventListener(type: string, h: (e: FakeKeyEvent) => void): void {
      const s = sets.get(type) ?? new Set<(e: FakeKeyEvent) => void>();
      s.add(h); sets.set(type, s);
    },
    removeEventListener(type: string, h: (e: FakeKeyEvent) => void): void { sets.get(type)?.delete(h); },
    dispatch(type: string, key: string): void {
      sets.get(type)?.forEach((h) => h({ key, target: {}, repeat: false, defaultPrevented: false, preventDefault: () => undefined }));
    },
  };
}
type FakeWindow = ReturnType<typeof makeWindowStub>;

const WPP = TILE_SUBUNITS / TILE_SIZE_PX; // world units per screen px at zoom 1
const CENTRE = { sx: 160, sy: 100 };      // centre of the 320×200 fake stage

function harness(ping: { wx: number; wy: number } | null = null) {
  const win = makeWindowStub();
  g.window = win;
  const calls = { save: 0, load: 0 };
  const canvas = { width: 320, height: 200, addEventListener: () => undefined, removeEventListener: () => undefined };
  const camera: Camera = { x: 100, y: 100, zoom: 1 };
  const state = makeSimState({ seed: 1, mapWidth: 32, mapHeight: 32 });
  const handlers = makeInputHandlers(
    canvas as unknown as HTMLCanvasElement, camera, makeCommandQueue(),
    (dx, dy) => { Object.assign(camera, { x: camera.x + dx, y: camera.y + dy }); },
    [],
    { active: () => false, dismiss: () => undefined },
    { jump: () => false },
    undefined, undefined, 'player', undefined, undefined, undefined, undefined,
    { enabled: () => true, battlefield: () => ({ x: 0, y: 0, w: 320, h: 200 }) },
    { pingAt: () => ping, quickSave: () => { calls.save++; }, quickLoad: () => { calls.load++; } },
  );
  handlers.setSimState(state);
  handlers.start();
  const press = (key: string) => win.dispatch('keydown', key);
  return { camera, state, calls, press, done: () => handlers.stop() };
}

/** The world point the camera currently centres on (inverse of the view's own math). */
const centred = (camera: Camera) => screenToWorld(CENTRE, camera);

describe('iron-meridian port hotkeys', () => {
  it("',' stores the view, '.' returns to it after any scroll", () => {
    const h = harness();
    const before = { ...h.camera };
    h.press(',');
    Object.assign(h.camera, { x: h.camera.x + 500, y: h.camera.y - 400 }); // any pan/scroll between the taps
    h.press('.');
    expect([h.camera.x, h.camera.y]).toEqual([before.x, before.y]);
    expect(h.camera.x).toBeCloseTo(100, 6); // sanity: the stored centre round-trips
    h.done();
  });

  it("'.' before the first bookmark behaves like Home (centres the base)", () => {
    const h = harness();
    const base = tileToWorldCenter({ tx: 4, ty: 8 });
    h.state.store.create({ position: base, faction: { team: 'player', faction: 'construction_yard' } });
    h.press('.');
    expect(centred(h.camera).wx).toBeCloseTo(base.wx, 6);
    expect(centred(h.camera).wy).toBeCloseTo(base.wy, 6);
    h.done();
  });

  it("Space jumps to the freshest radar ping", () => {
    const h = harness({ wx: 250, wy: 120 });
    h.press(' ');
    expect(centred(h.camera).wx).toBeCloseTo(250, 6);
    expect(centred(h.camera).wy).toBeCloseTo(120, 6);
    expect(h.camera.x).toBeCloseTo(250 - CENTRE.sx * WPP, 6); // zoom untouched, exact form
    h.done();
  });

  it("Space with a quiet radar falls back to the selection, then to the base", () => {
    const h = harness(null);
    const sel = tileToWorldCenter({ tx: 6, ty: 8 });
    const selId = h.state.store.create({ position: sel, faction: { team: 'player', faction: 'infantry' }, selection: { selected: true } });
    h.press(' ');
    expect(centred(h.camera).wx).toBeCloseTo(sel.wx, 6);
    // nothing selected anymore ⇒ the Home fallback takes over
    h.state.store.get(selId)!.components.selection!.selected = false;
    const base = tileToWorldCenter({ tx: 4, ty: 8 });
    h.state.store.create({ position: base, faction: { team: 'player', faction: 'construction_yard' } });
    h.press(' ');
    expect(centred(h.camera).wy).toBeCloseTo(base.wy, 6);
    h.done();
  });

  it('F5 quicksaves and F9 quickloads through the view hooks', () => {
    const h = harness(null);
    h.press('F5');
    expect(h.calls.save).toBe(1);
    h.press('F9');
    expect(h.calls.load).toBe(1);
    expect(h.calls.save).toBe(1); // F9 must not double-write
    h.done();
  });
});
