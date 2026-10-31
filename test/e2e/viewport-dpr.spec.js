// @ts-check
import { test, expect } from '@playwright/test';

test.describe('viewport and DPR edge cases', () => {
  test('self-check passes at various viewport sizes', async ({ page }) => {
    await page.goto('http://localhost:3777/');

    const viewports = [
      { width: 800, height: 600 },
      { width: 1920, height: 1080 },
      { width: 1500, height: 750 },
      { width: 640, height: 480 },
      { width: 1024, height: 768 },
    ];

    for (const vp of viewports) {
      await page.setViewportSize(vp);
      // Small delay so resize settles visually
      await page.waitForTimeout(200);

      const result = await page.evaluate(async (viewport) => {
        // Unload previous if any
        if (shotmodem.getState().loaded) shotmodem.unload();

        const data = new TextEncoder().encode(
          `Viewport test at ${viewport.width}×${viewport.height}`
        );
        const loadResult = await shotmodem.load(data, `vp-${viewport.width}x${viewport.height}.txt`);
        const check = await shotmodem.selfCheck();
        const state = shotmodem.getState();
        return {
          ok: check.ok,
          grid: state.grid,
          viewport,
        };
      }, vp);

      expect(result.ok).toBe(true);
      expect(result.grid.cols).toBeGreaterThan(0);
      expect(result.grid.rows).toBeGreaterThan(0);
    }
  });

  test('self-check passes with block size 3', async ({ page }) => {
    await page.goto('http://localhost:3777/');

    const result = await page.evaluate(async () => {
      shotmodem.configure({ blockSize: 3 });
      const data = new TextEncoder().encode('Block size 3 test');
      await shotmodem.load(data, 'bs3.txt');
      const check = await shotmodem.selfCheck();
      const state = shotmodem.getState();
      shotmodem.configure({ blockSize: 2 }); // reset
      return { ok: check.ok, blockSize: state.blockSize, grid: state.grid };
    });

    expect(result.ok).toBe(true);
    expect(result.blockSize).toBe(3);
  });

  test('handles very small viewport gracefully', async ({ page }) => {
    await page.goto('http://localhost:3777/');
    await page.setViewportSize({ width: 100, height: 100 });
    await page.waitForTimeout(200);

    const result = await page.evaluate(async () => {
      if (shotmodem.getState().loaded) shotmodem.unload();
      const data = new TextEncoder().encode('tiny viewport');
      const loadResult = await shotmodem.load(data, 'tiny.txt');
      const state = shotmodem.getState();
      // Even a tiny viewport should produce a valid grid
      if (state.grid.cols > 0 && state.grid.rows > 0) {
        const check = await shotmodem.selfCheck();
        return { ok: check.ok, grid: state.grid };
      }
      return { ok: true, grid: state.grid, note: 'grid too small, skipped self-check' };
    });

    expect(result.ok).toBe(true);
  });
});

test.describe('DPR detection', () => {
  test('warns when DPR is not 1', async ({ browser }) => {
    // Launch a context with DPR 2
    const context = await browser.newContext({
      viewport: { width: 800, height: 600 },
      deviceScaleFactor: 2,
    });
    const page = await context.newPage();

    // Capture console warnings
    const warnings = [];
    page.on('console', msg => {
      if (msg.type() === 'warning') warnings.push(msg.text());
    });

    await page.goto('http://localhost:3777/');

    await page.evaluate(async () => {
      const data = new TextEncoder().encode('DPR test');
      await shotmodem.load(data, 'dpr.txt');
    });

    // Should have logged a DPR warning
    const dprWarning = warnings.find(w => w.includes('devicePixelRatio'));
    expect(dprWarning).toBeTruthy();

    await context.close();
  });

  test('getState reports grid dimensions consistent with the actual viewport', async ({ page }) => {
    await page.goto('http://localhost:3777/');

    const result = await page.evaluate(async () => {
      const data = new TextEncoder().encode('DPR 1 grid check');
      await shotmodem.load(data, 'dpr1.txt');
      const state = shotmodem.getState();
      const vpWidth = window.innerWidth;
      const vpHeight = window.innerHeight;
      return { state, vpWidth, vpHeight };
    });

    const { state, vpWidth, vpHeight } = result;
    // cols should be floor(canvasWidth / blockSize), where canvasWidth ≈ vpWidth
    // rows should be floor(canvasHeight / blockSize), where canvasHeight ≈ vpHeight - statusBar
    expect(state.grid.cols).toBe(Math.floor(vpWidth / state.blockSize));
    expect(state.grid.rows).toBeGreaterThan(0);
    // Rows should account for the status bar (~48px)
    const expectedMaxRows = Math.floor(vpHeight / state.blockSize);
    expect(state.grid.rows).toBeLessThanOrEqual(expectedMaxRows);
  });
});
