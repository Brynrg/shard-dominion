import { describe, it, expect } from 'vitest';
import { computeStage, MIN_LOGICAL_W, MIN_LOGICAL_H } from '../../src/view/stage.js';

describe('computeStage', () => {
  it('should return native dimensions for 800x600 dpr 1', () => {
    const res = computeStage({ viewW: 800, viewH: 600, dpr: 1 });
    expect(res.w).toBe(800);
    expect(res.h).toBe(600);
    expect(res.cssW).toBe(800);
    expect(res.cssH).toBe(600);
    expect(res.scale).toBe(1);
    expect(res.backingW).toBe(800);
    expect(res.backingH).toBe(600);
  });

  it('should letterbox narrower than 4:3 (800x640)', () => {
    const res = computeStage({ viewW: 800, viewH: 640, dpr: 1 });
    expect(res.cssW).toBe(800);
    expect(res.cssH).toBe(600);
    expect(res.w).toBe(800);
    expect(res.h).toBe(600);
    expect(res.backingW).toBe(800);
    expect(res.backingH).toBe(600);
  });

  it('should scale up for 1920x1080 dpr 1', () => {
    const res = computeStage({ viewW: 1920, viewH: 1080, dpr: 1 });
    expect(res.h).toBe(720);
    expect(res.w).toBe(1280);
    expect(res.scale).toBe(1.5);
    expect(res.cssW).toBe(1920);
    expect(res.cssH).toBe(1080);
    expect(res.backingW).toBe(1920);
    expect(res.backingH).toBe(1080);
  });

  it('should handle 1920x1080 dpr 2', () => {
    const res = computeStage({ viewW: 1920, viewH: 1080, dpr: 2 });
    expect(res.w).toBe(1280);
    expect(res.h).toBe(720);
    expect(res.backingW).toBe(3840);
    expect(res.backingH).toBe(2160);
  });

  it('should cap backing pixels for 3840x2160 dpr 2', () => {
    const res = computeStage({ viewW: 3840, viewH: 2160, dpr: 2 });
    const totalBacking = res.backingW * res.backingH;
    const maxBacking = 3840 * 2160 * 1.01;
    expect(totalBacking).toBeLessThanOrEqual(maxBacking);
    expect(res.w).toBe(1280);
    expect(res.h).toBe(720);
  });

  it('should handle 3440x1440 dpr 1 (21.5:9)', () => {
    const res = computeStage({ viewW: 3440, viewH: 1440, dpr: 1 });
    expect(res.h).toBe(720);
    expect(res.w).toBe(1720);
  });

  it('pillarboxes past the ultrawide limit: 5120x1440', () => {
    const res = computeStage({ viewW: 5120, viewH: 1440, dpr: 1 });
    expect(res.cssH).toBe(1440);
    expect(res.cssW).toBe(3456); // 2.4:1
    expect(res.h).toBe(720);
    expect(res.w).toBe(1728);
  });

  it('should handle uiScale large', () => {
    const res = computeStage({ viewW: 1920, viewH: 1080, dpr: 1, uiScale: 'large' });
    expect(res.h).toBe(600);
    expect(res.w).toBe(1067);
  });

  it('should handle uiScale small', () => {
    const res = computeStage({ viewW: 1920, viewH: 1080, dpr: 1, uiScale: 'small' });
    expect(res.h).toBe(880);
  });

  it('should handle performance mode', () => {
    const res = computeStage({ viewW: 1920, viewH: 1080, dpr: 2, mode: 'performance' });
    expect(res.backingW).toBe(1280);
    expect(res.backingH).toBe(720);
  });

  it('should never render below logical size with quality 0.1', () => {
    const res = computeStage({ viewW: 1920, viewH: 1080, dpr: 2, quality: 0.1 });
    expect(res.backingW).toBeGreaterThanOrEqual(res.w);
    expect(res.backingH).toBeGreaterThanOrEqual(res.h);
  });

  it('should meet MIN_LOGICAL constraints for various viewports', () => {
    const viewports = [
      [390, 844],
      [844, 390],
      [1024, 768],
      [1366, 768],
      [2560, 1440],
    ];

    for (const [vw, vh] of viewports) {
      const res = computeStage({ viewW: vw!, viewH: vh!, dpr: 1 });
      expect(res.w).toBeGreaterThanOrEqual(MIN_LOGICAL_W);
      expect(res.h).toBeGreaterThanOrEqual(MIN_LOGICAL_H);
    }
  });
});
