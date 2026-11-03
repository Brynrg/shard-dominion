// ── v0.63 gate: an army attack-move reaches the enemy TOGETHER and the hero survives ──
// Reproduces the 2026-11-02 playtest regression: in M18 a Q → A → click into the enemy
// base strung the army across the map, the hero (fastest) arrived alone and died, and
// the mission ended in DEFEAT ~100 s after the order. With group march the cohort
// stays within a few tiles and the hero is still alive when the fight is joined.
import { test, expect } from '@playwright/test';

type Unit = { wx: number; wy: number; kind: string; hp: number };
type W = Window & {
  __debugSelectedUnits?: () => Unit[];
  __debugHero?: () => { kind: string; hp: number } | null;
  __debugVictory?: () => { over: boolean };
  __debugSetSpeed?: (s: number) => void;
  __debugTick?: () => number;
  __debugEva?: () => { last: string };
};

test('M18: Q/A attack-move marches as one cohort; the hero does not die alone', async ({ page }) => {
  await page.goto('/?mission=m18_act4_ruins');
  await page.waitForSelector('#game-canvas', { timeout: 10000 });
  const canvas = page.locator('#game-canvas');
  await canvas.click({ position: { x: 400, y: 300 } }); // take command
  await page.waitForTimeout(300);
  await canvas.click({ position: { x: 163, y: 533 } }); // radar jump: south-east (enemy base)
  await page.keyboard.press('q');
  await page.keyboard.press('a');
  await canvas.click({ position: { x: 300, y: 300 } }); // attack-move into the base area
  await page.evaluate(() => (window as W).__debugSetSpeed?.(6));

  const tick0 = await page.evaluate(() => (window as W).__debugTick?.() ?? 0);
  let maxSpread = 0;
  for (let i = 0; i < 14; i++) {
    await page.waitForTimeout(1000);
    const s = await page.evaluate(() => {
      const w = window as W;
      const u = w.__debugSelectedUnits?.() ?? [];
      const xs = u.map(a => a.wx), ys = u.map(a => a.wy);
      const spread = u.length > 1 ? Math.max(...xs) - Math.min(...xs) + Math.max(...ys) - Math.min(...ys) : 0;
      return { spread, hero: w.__debugHero?.(), over: w.__debugVictory?.()?.over ?? false, tick: w.__debugTick?.() ?? 0 };
    });
    maxSpread = Math.max(maxSpread, s.spread);
    expect(s.over, `mission ended at tick ${s.tick} (hero death = defeat)`).toBe(false);
    expect(s.hero, 'the hero must still be alive').not.toBeNull();
  }
  const tick1 = await page.evaluate(() => (window as W).__debugTick?.() ?? 0);
  expect(tick1 - tick0, 'the sim actually advanced').toBeGreaterThan(400);
  // Before v0.63 the spread hit ~9700 world units (~38 tiles). A cohort marching at the
  // tank's pace stays inside ~10 tiles even while members stop to fight.
  expect(maxSpread).toBeLessThan(256 * 10);
});
