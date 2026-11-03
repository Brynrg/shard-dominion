// ── v0.64 gates: the display layer is real at sizes other than 800×600 ───────────
// The legacy gates run at exactly 800×600 CSS, which by design maps 1:1 and cannot see
// any of this. These convert through the stage's logical scale, as the game itself does.
import { test, expect, type Page } from '@playwright/test';

type Stage = { w: number; h: number; cssW: number; cssH: number; scale: number; backingW: number; backingH: number };
type Hooks = Window & {
  __debugStage?: () => Stage;
  __debugSelection?: () => number;
  __debugButtonRect?: (a: string) => { x: number; y: number; w: number; h: number } | null;
  __debugConYardScreenPos?: () => { x: number; y: number } | null;
  __debugStructureJob?: () => { structureId: string } | null;
  __debugBattlefieldRect?: () => { x: number; y: number; w: number; h: number };
  __debugCamera?: () => { x: number; y: number; zoom: number };
};
const hook = <T,>(page: Page, fn: (w: Hooks) => T): Promise<T> => page.evaluate(`(${fn.toString()})(window)`) as Promise<T>;

async function boot(page: Page, mission = 'skirmish'): Promise<void> {
  await page.goto(`/?mission=${mission}`);
  await page.waitForSelector('#game-canvas');
  await page.locator('#game-canvas').click({ position: { x: 200, y: 200 } }); // take command
  await page.waitForTimeout(150);
}
/** Stage (logical) coords → a viewport point, the way a real cursor would reach them. */
async function toViewport(page: Page, lx: number, ly: number): Promise<{ x: number; y: number }> {
  const box = (await page.locator('#game-canvas').boundingBox())!;
  const s = (await hook(page, w => w.__debugStage!()))!;
  return { x: box.x + lx * (box.width / s.w), y: box.y + ly * (box.height / s.h) };
}

test.describe('widescreen + high-DPI', () => {
  test.use({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 2 });

  test('fills the window with real device pixels and more battlefield', async ({ page }) => {
    await boot(page);
    const box = (await page.locator('#game-canvas').boundingBox())!;
    expect(box.width).toBe(1920);
    expect(box.height).toBe(1080);
    const s = (await hook(page, w => w.__debugStage!()))!;
    expect(s).toMatchObject({ w: 1280, h: 720, backingW: 3840, backingH: 2160 });
    const size = await page.evaluate(() => {
      const c = document.getElementById('game-canvas') as HTMLCanvasElement;
      return { w: c.width, h: c.height };
    });
    expect(size).toEqual({ w: 3840, h: 2160 });
    // The extra width is field, not stretched UI: the sidebar keeps its logical size.
    const field = (await hook(page, w => w.__debugBattlefieldRect!()))!;
    expect(field.w).toBeGreaterThan(1000);
  });

  test('clicks land on the right thing at a non-1:1 scale', async ({ page }) => {
    await boot(page);
    const r = (await hook(page, w => w.__debugButtonRect!('build:barracks')))!;
    expect(r).not.toBeNull();
    const at = await toViewport(page, r.x + r.w / 2, r.y + r.h / 2);
    await page.mouse.click(at.x, at.y);
    await expect.poll(() => hook(page, w => w.__debugStructureJob!()?.structureId ?? null)).toBe('barracks');
  });

  test('selection panel appears, and clicks on it stay off the field', async ({ page }) => {
    await boot(page);
    await page.keyboard.press('q'); // select the army
    await expect.poll(() => hook(page, w => w.__debugSelection!())).toBeGreaterThan(0);
    const before = (await hook(page, w => w.__debugSelection!()))!;
    await page.waitForTimeout(100);
    // Panel background, below the unit cells: must not deselect by clicking "through" it.
    // At this stage the panel's left edge sits at logical x≈324 (between radar and sidebar).
    const s = (await hook(page, w => w.__debugStage!()))!;
    const at = await toViewport(page, 324 + 60, s.h - 13);
    await page.mouse.click(at.x, at.y);
    await page.waitForTimeout(150);
    expect(await hook(page, w => w.__debugSelection!())).toBe(before);
    await page.screenshot({ path: test.info().outputPath('widescreen-selection.png') });
  });

  test('resizing keeps input mapped and the layout valid', async ({ page }) => {
    await boot(page);
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.waitForTimeout(150);
    const s = (await hook(page, w => w.__debugStage!()))!;
    expect(s.cssW).toBe(1280);
    expect(s.cssH).toBe(800);
    expect(s.h).toBe(720);
    const overlaps = await page.evaluate(() => (window as unknown as { __debugRectOverlaps?: () => unknown[] }).__debugRectOverlaps?.());
    expect(overlaps).toEqual([]);
  });
});

test.describe('a small map on a wide window', () => {
  test.use({ viewport: { width: 1920, height: 1080 } });

  test('the map fills the view, its east edge can clear the sidebar, and zooming out does not slide it', async ({ page }) => {
    await boot(page, 'm1_first_light');
    const cam = () => hook(page, w => w.__debugCamera!());
    const zoom = (await cam()).zoom;
    expect(zoom).toBeGreaterThan(1); // a 32-wide map would otherwise sit in a black void

    // Zooming out at the floor is a no-op, not a drift.
    const before = await cam();
    const mid = await toViewport(page, 500, 360);
    await page.mouse.move(mid.x, mid.y);
    await page.mouse.wheel(0, 300);
    await page.waitForTimeout(120);
    const after = await cam();
    expect(after.zoom).toBeCloseTo(before.zoom, 5);
    expect(Math.abs(after.y - before.y)).toBeLessThan(1);

    // Hold east until it stops: the last map column must be left of the sidebar.
    await page.keyboard.down('ArrowRight');
    await page.waitForTimeout(1200);
    await page.keyboard.up('ArrowRight');
    await page.waitForTimeout(60);
    const end = await cam();
    const panelLeft = (await hook(page, w => w.__debugBattlefieldRect!())).w;
    const mapEastScreen = ((32 * 256 - end.x) / 8) * end.zoom;
    expect(mapEastScreen).toBeLessThanOrEqual(panelLeft + 8);
  });
});

test.describe('box selection', () => {
  test.use({ viewport: { width: 1600, height: 900 } });

  test('a drag released over the selection panel still selects', async ({ page }) => {
    await boot(page);
    const h = await page.evaluate(() => (window as unknown as { __debugHarvesterScreenPos: () => { x: number; y: number } }).__debugHarvesterScreenPos());
    const s = await hook(page, w => w.__debugStage!());
    await page.keyboard.press('q'); // some selection, so the panel is up
    await page.waitForTimeout(120);
    const from = await toViewport(page, h.x - 40, h.y - 40);
    const to = await toViewport(page, Math.max(h.x + 40, 400), s.h - 20);
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move((from.x + to.x) / 2, (from.y + to.y) / 2);
    await page.mouse.move(to.x, to.y);
    await page.mouse.up();
    await expect.poll(() => hook(page, w => w.__debugSelection!())).toBeGreaterThan(0);
    const picked = await page.evaluate(() => (window as unknown as { __debugSelectedUnits: () => { kind: string }[] }).__debugSelectedUnits().map(u => u.kind));
    expect(picked).toContain('harvester');
  });
});

test('the classic window size is exactly unchanged', async ({ page }) => {
  await page.setViewportSize({ width: 800, height: 640 });
  await boot(page);
  const s = (await hook(page, w => w.__debugStage!()))!;
  expect(s).toMatchObject({ w: 800, h: 600, cssW: 800, cssH: 600, scale: 1, backingW: 800, backingH: 600 });
});

test('fog keeps its secrets: a hurt enemy under fog draws no health bar', async ({ page }) => {
  // Count fills in the health-bar colours; the sidebar and panels use none with nothing selected.
  await page.addInitScript(() => {
    const original = CanvasRenderingContext2D.prototype.fillRect;
    const counts = { bars: 0 };
    (window as unknown as { __barFills: typeof counts }).__barFills = counts;
    CanvasRenderingContext2D.prototype.fillRect = function (x: number, y: number, w: number, h: number) {
      if (['#5fe08a', '#ffc94d', '#ff5a4a'].includes(String(this.fillStyle))) counts.bars += 1;
      return original.call(this, x, y, w, h);
    };
  });
  await boot(page);
  const barsAfter = async (team: 'player' | 'enemy'): Promise<number> => page.evaluate(async (t) => {
    const w = window as unknown as { __debugHurt: (team: string) => number; __barFills: { bars: number } };
    if (w.__debugHurt(t) === 0) throw new Error(`no ${t} units to hurt`);
    await new Promise(r => requestAnimationFrame(r));
    w.__barFills.bars = 0;
    await new Promise(r => setTimeout(r, 200));
    return w.__barFills.bars;
  }, team);
  // Under fog at boot: the enemy base is out of sight.
  expect(await barsAfter('enemy')).toBe(0);
  // Positive control: the same damage on our own side does draw bars.
  expect(await barsAfter('player')).toBeGreaterThan(0);
});

test('art ships as WebP with baked alpha, and the PNG masters stay out of the build', async ({ page }) => {
  await boot(page);
  // (The preview server answers unknown paths with index.html, so check what came back.)
  const png = await page.request.get('/art/units/infantry__player__walk.png');
  expect(png.headers()['content-type'] ?? '').not.toContain('image/png');
  const corners = await page.evaluate(async () => {
    const results: Record<string, number> = {};
    for (const sheet of ['buildings/barracks__player__idle', 'buildings/defense_turret__emberhand__idle', 'units/assault_tank__player__move']) {
      const img = new Image();
      img.src = `art/${sheet}.webp`;
      await img.decode();
      const c = document.createElement('canvas');
      c.width = img.naturalWidth; c.height = img.naturalHeight;
      const x = c.getContext('2d')!;
      x.drawImage(img, 0, 0);
      results[sheet] = x.getImageData(1, 1, 1, 1).data[3]!;
    }
    return results;
  });
  expect(Object.values(corners)).toEqual([0, 0, 0]);
});

test('a slow sheet never blocks the mission: it starts on procedural art and streams in', async ({ page }) => {
  await page.route('**/art/units/*.webp', r => setTimeout(() => void r.continue(), 6000));
  const started = Date.now();
  await boot(page);
  await page.keyboard.press('q');
  await expect.poll(() => hook(page, w => w.__debugSelection!())).toBeGreaterThan(0);
  expect(Date.now() - started).toBeLessThan(5500);
  const sheets = () => page.evaluate(() => (window as unknown as { __debugSprites: { loadedSheetCount(): number } }).__debugSprites.loadedSheetCount());
  const early = await sheets();
  await expect.poll(sheets, { timeout: 20000 }).toBeGreaterThan(early);
});
