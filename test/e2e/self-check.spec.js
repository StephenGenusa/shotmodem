// @ts-check
import { test, expect } from '@playwright/test';

test.describe('shotmodem self-check (real browser canvas round-trip)', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('http://localhost:3777/');
    const hasModem = await page.evaluate(() => typeof window.shotmodem === 'object');
    expect(hasModem).toBe(true);
  });

  test('loads data, paints, reads back, and self-check passes', async ({ page }) => {
    const result = await page.evaluate(async () => {
      const data = new TextEncoder().encode('Hello from Playwright self-check!');
      await shotmodem.load(data, 'test.txt');
      const check = await shotmodem.selfCheck();
      return check;
    });

    expect(result.ok).toBe(true);
  });

  test('self-check passes for every chunk of a multi-chunk payload', async ({ page }) => {
    const results = await page.evaluate(async () => {
      // Small grid forces multiple chunks
      shotmodem.configure({ uiVisible: true });
      const data = new Uint8Array(2000);
      for (let i = 0; i < data.length; i++) data[i] = i & 0xFF;
      await shotmodem.load(data, 'multi-chunk.bin');

      const state = shotmodem.getState();
      const checks = [];

      for (let i = 0; i < state.totalChunks; i++) {
        shotmodem.go(i);
        const check = await shotmodem.selfCheck();
        checks.push(check);
      }
      return checks;
    });

    for (const check of results) {
      expect(check.ok).toBe(true);
    }
    expect(results.length).toBeGreaterThan(0);
  });

  test('getState returns correct metadata', async ({ page }) => {
    const state = await page.evaluate(async () => {
      const data = new TextEncoder().encode('state test');
      await shotmodem.load(data, 'state.txt');
      return shotmodem.getState();
    });

    expect(state.loaded).toBe(true);
    expect(state.chunkIndex).toBe(0);
    expect(state.totalChunks).toBeGreaterThanOrEqual(1);
    expect(state.name).toBe('state.txt');
    expect(state.streamHash).toMatch(/^[0-9a-f]{64}$/);
    expect(state.grid.cols).toBeGreaterThan(0);
    expect(state.grid.rows).toBeGreaterThan(0);
  });

  test('next/prev navigation works correctly', async ({ page }) => {
    const results = await page.evaluate(async () => {
      // Incompressible and uncompressed, sized well past one frame's capacity
      // at any preset, so there are always at least two chunks to move between.
      const data = new Uint8Array(1_000_000);
      let x = 12345;
      for (let i = 0; i < data.length; i++) data[i] = (x = (x * 1103515245 + 12345) >>> 0) >>> 24;
      await shotmodem.load(data, 'nav.bin', { compress: false });

      const initial = shotmodem.getState();
      const atStartPrev = shotmodem.prev();
      shotmodem.next();
      const stateAfterNext = shotmodem.getState();
      shotmodem.prev();
      const stateAfterPrev = shotmodem.getState();
      shotmodem.go(initial.totalChunks - 1);
      const atEndNext = shotmodem.next();
      const stateAtEnd = shotmodem.getState();

      return {
        totalChunks: initial.totalChunks,
        initialIndex: initial.chunkIndex,
        atStartPrev,
        afterNextIndex: stateAfterNext.chunkIndex,
        afterPrevIndex: stateAfterPrev.chunkIndex,
        atEndNext,
        endIndex: stateAtEnd.chunkIndex,
      };
    });

    expect(results.totalChunks).toBeGreaterThanOrEqual(2);
    expect(results.initialIndex).toBe(0);
    expect(results.atStartPrev).toBeNull();
    expect(results.afterNextIndex).toBe(1);
    expect(results.afterPrevIndex).toBe(0);
    expect(results.atEndNext).toBeNull();
    expect(results.endIndex).toBe(results.totalChunks - 1);
  });

  test('status() returns a human-readable string', async ({ page }) => {
    const status = await page.evaluate(async () => {
      const data = new TextEncoder().encode('status test');
      await shotmodem.load(data, 'status.txt');
      return shotmodem.status();
    });

    expect(status).toContain('chunk 1/');
    expect(status).toContain('hash:');
    expect(status).toContain('stream:');
    expect(status).toContain('status.txt');
  });

  test('unload removes the overlay', async ({ page }) => {
    await page.evaluate(async () => {
      const data = new TextEncoder().encode('unload test');
      await shotmodem.load(data, 'unload.txt');
    });

    let overlay = await page.$('#shotmodem-overlay');
    expect(overlay).not.toBeNull();

    await page.evaluate(() => shotmodem.unload());

    overlay = await page.$('#shotmodem-overlay');
    expect(overlay).toBeNull();

    const state = await page.evaluate(() => shotmodem.getState());
    expect(state.loaded).toBe(false);
  });
});
