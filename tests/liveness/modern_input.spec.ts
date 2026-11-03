// ── v0.64 gates: touch input, settings, and rebindable keys ──────────────────────
import { test, expect, type CDPSession, type Page } from '@playwright/test';

type Hooks = Window & {
  __debugSelection?: () => number;
  __debugSelectedUnits?: () => { x: number; y: number; wx: number; wy: number }[];
  __debugUnitScreenPos?: (kind: string) => { x: number; y: number } | null;
  __debugCamera?: () => { x: number; y: number; zoom: number };
  __debugBriefing?: () => boolean;
};
const hook = <T,>(page: Page, fn: (w: Hooks) => T): Promise<T> => page.evaluate(`(${fn.toString()})(window)`) as Promise<T>;

async function touch(cdp: CDPSession, type: 'touchStart' | 'touchMove' | 'touchEnd', points: { x: number; y: number }[]): Promise<void> {
  await cdp.send('Input.dispatchTouchEvent', { type, touchPoints: points.map((p, id) => ({ ...p, id })) });
}

test.describe('touch', () => {
  test.use({ viewport: { width: 1024, height: 768 }, hasTouch: true });

  async function setup(page: Page): Promise<{ cdp: CDPSession; box: { x: number; y: number; width: number; height: number } }> {
    await page.goto('/?mission=skirmish');
    await page.waitForSelector('#game-canvas');
    const cdp = await page.context().newCDPSession(page);
    const box = (await page.locator('#game-canvas').boundingBox())!;
    return { cdp, box };
  }
  const tap = async (cdp: CDPSession, x: number, y: number) => {
    await touch(cdp, 'touchStart', [{ x, y }]);
    await touch(cdp, 'touchEnd', []);
  };

  test('tap dismisses the briefing and selects; tap on ground then orders', async ({ page }) => {
    const { cdp, box } = await setup(page);
    await tap(cdp, box.x + 300, box.y + 300);
    await expect.poll(() => hook(page, w => w.__debugBriefing!())).toBe(false);
    await page.waitForTimeout(150);
    const harvester = (await page.evaluate(() => (window as unknown as { __debugHarvesterScreenPos?: () => { x: number; y: number } | null }).__debugHarvesterScreenPos?.() ?? null))!;
    expect(harvester).not.toBeNull();
    // Debug hooks report LOGICAL stage coords; a finger lands in CSS px.
    const k = box.width / (await page.evaluate(() => (window as unknown as { __debugStage: () => { w: number } }).__debugStage().w));
    await tap(cdp, box.x + harvester.x * k, box.y + harvester.y * k);
    await expect.poll(() => hook(page, w => w.__debugSelection!())).toBeGreaterThan(0);
    const selected = (await hook(page, w => w.__debugSelection!()))!;
    // A tap on open ground with units selected is an ORDER, not a deselect.
    await tap(cdp, box.x + 120, box.y + harvester.y * k + 90);
    await page.waitForTimeout(200);
    expect(await hook(page, w => w.__debugSelection!())).toBe(selected);
  });

  test('two fingers pan and pinch-zoom without issuing any order', async ({ page }) => {
    const { cdp, box } = await setup(page);
    await tap(cdp, box.x + 300, box.y + 300);
    await page.waitForTimeout(150);
    const before = (await hook(page, w => w.__debugCamera!()))!;
    const c = { x: box.x + 300, y: box.y + 340 };
    await touch(cdp, 'touchStart', [{ x: c.x - 60, y: c.y }, { x: c.x + 60, y: c.y }]);
    for (let d = 60; d <= 150; d += 15) {
      await touch(cdp, 'touchMove', [{ x: c.x - d, y: c.y }, { x: c.x + d, y: c.y }]);
      await page.waitForTimeout(16);
    }
    await touch(cdp, 'touchEnd', []);
    await page.waitForTimeout(80);
    const after = (await hook(page, w => w.__debugCamera!()))!;
    expect(after.zoom).toBeGreaterThan(before.zoom * 1.5);
    expect(await hook(page, w => w.__debugSelection!())).toBe(0);
  });

  test('one-finger drag box-selects', async ({ page }) => {
    const { cdp, box } = await setup(page);
    await tap(cdp, box.x + 300, box.y + 300);
    await page.waitForTimeout(150);
    const h = (await page.evaluate(() => (window as unknown as { __debugHarvesterScreenPos?: () => { x: number; y: number } | null }).__debugHarvesterScreenPos?.() ?? null))!;
    const k = box.width / (await page.evaluate(() => (window as unknown as { __debugStage: () => { w: number } }).__debugStage().w));
    const a = { x: box.x + h.x * k - 50, y: box.y + h.y * k - 50 };
    await touch(cdp, 'touchStart', [a]);
    await touch(cdp, 'touchMove', [{ x: a.x + 50, y: a.y + 50 }]);
    await touch(cdp, 'touchMove', [{ x: a.x + 100, y: a.y + 100 }]);
    await touch(cdp, 'touchEnd', []);
    await expect.poll(() => hook(page, w => w.__debugSelection!())).toBeGreaterThan(0);
  });
});

test.describe('settings', () => {
  test.use({ viewport: { width: 1280, height: 800 } });

  test('opens from the title menu and persists across a reload', async ({ page }) => {
    await page.goto('/');
    await page.getByRole('button', { name: /SETTINGS/ }).click();
    const dialog = page.getByRole('dialog', { name: 'Settings' });
    await expect(dialog).toBeVisible();
    await dialog.getByRole('group', { name: 'Interface size' }).getByRole('button', { name: 'LARGE' }).click();
    await dialog.getByRole('button', { name: 'DONE' }).click();
    await expect(dialog).toBeHidden();
    await page.goto('/?mission=skirmish');
    await page.waitForSelector('#game-canvas');
    const h = await page.evaluate(() => (window as unknown as { __debugStage: () => { h: number } }).__debugStage().h);
    expect(h).toBe(600);
  });

  test('a rebound key drives the command, the old key stops, and Esc leaves pause alone', async ({ page }) => {
    await page.goto('/?mission=skirmish');
    await page.waitForSelector('#game-canvas');
    await page.locator('#game-canvas').click({ position: { x: 300, y: 300 } });
    await page.waitForTimeout(100);

    await page.keyboard.press('p');
    await page.getByRole('button', { name: /SETTINGS/ }).click();
    const dialog = page.getByRole('dialog', { name: 'Settings' });
    await dialog.locator('[data-command="army"]').click();
    await page.keyboard.press('1'); // reserved: refused, with the reason shown
    await expect(dialog.locator('.sd-set-notice')).toContainText('fixed');
    await page.keyboard.press('Alt+k'); // a modified key could never fire: refused
    await expect(dialog.locator('.sd-set-notice')).toContainText('on its own');
    await page.keyboard.press('g');
    await expect(dialog.locator('[data-command="army"]')).toHaveText('G');
    await page.keyboard.press('Escape'); // closes settings only
    await expect(dialog).toBeHidden();
    await expect(page.getByRole('button', { name: /RESUME/ })).toBeVisible();
    await page.getByRole('button', { name: /RESUME/ }).click();
    await page.locator('#game-canvas').focus();

    await page.keyboard.press('q'); // the old key no longer selects the army
    await page.waitForTimeout(150);
    expect(await hook(page, w => w.__debugSelection!())).toBe(0);
    await page.keyboard.press('g');
    await expect.poll(() => hook(page, w => w.__debugSelection!())).toBeGreaterThan(0);
  });

  test('turning edge scrolling off stops the camera at the screen edge', async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem('shardDominion.settings', JSON.stringify({ edgeScroll: false })));
    await page.goto('/?mission=skirmish');
    await page.waitForSelector('#game-canvas');
    await page.locator('#game-canvas').click({ position: { x: 300, y: 300 } });
    await page.waitForTimeout(100);
    const box = (await page.locator('#game-canvas').boundingBox())!;
    const before = (await hook(page, w => w.__debugCamera!()))!;
    await page.mouse.move(box.x + 4, box.y + box.height / 2);
    await page.waitForTimeout(700);
    expect((await hook(page, w => w.__debugCamera!()))!.x).toBe(before.x);
  });

  test('holding an arrow key scrolls continuously', async ({ page }) => {
    await page.goto('/?mission=skirmish');
    await page.waitForSelector('#game-canvas');
    await page.locator('#game-canvas').click({ position: { x: 300, y: 300 } });
    await page.waitForTimeout(100);
    const before = (await hook(page, w => w.__debugCamera!()))!;
    await page.keyboard.down('ArrowLeft');
    await page.waitForTimeout(400);
    await page.keyboard.up('ArrowLeft');
    const moved = (await hook(page, w => w.__debugCamera!()))!;
    expect(before.x - moved.x).toBeGreaterThan(300); // far beyond the single 64-unit step
    await page.waitForTimeout(100);
    const settled = (await hook(page, w => w.__debugCamera!()))!;
    await page.waitForTimeout(150);
    expect((await hook(page, w => w.__debugCamera!()))!.x).toBe(settled.x); // and it stops
  });
});
