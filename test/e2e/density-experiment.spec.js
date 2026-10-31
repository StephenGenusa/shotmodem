// @ts-check
import { test, expect } from '@playwright/test';

test.use({
  launchOptions: { slowMo: 500 },
});

const MODES = [
  { label: 'safe  (16-level  2×2)', preset: 'safe',     bpb: 1.5 },
  { label: 'balanced (256-level 2×2)', preset: 'balanced', bpb: 3   },
  { label: 'max   (256-level 1×1)', preset: 'max',      bpb: 3   },
];

test.describe('density experiment — 5 MB PRNG, all presets', () => {
  for (const mode of MODES) {
    test(`${mode.label}: 5 MB self-check round-trip`, async ({ page }) => {
      test.setTimeout(300_000);
      await page.goto('http://localhost:3777/');

      const result = await page.evaluate(async (m) => {
        shotmodem.configure(m.preset);

        // 5 MB deterministic PRNG
        let seed = 0xDEADBEEF;
        const SIZE = 5 * 1024 * 1024;
        const data = new Uint8Array(SIZE);
        for (let i = 0; i < SIZE; i++) {
          seed ^= seed << 13;
          seed ^= seed >> 17;
          seed ^= seed << 5;
          data[i] = (seed >>> 0) & 0xFF;
        }

        const plan = await shotmodem.load(data, `density-${m.preset}.bin`);
        const state = shotmodem.getState();

        const checks = [];
        let allOk = true;
        for (let i = 0; i < plan.chunks; i++) {
          shotmodem.go(i);
          await new Promise(r => setTimeout(r, 300));
          try {
            const check = await shotmodem.selfCheck();
            checks.push({ i, ok: check.ok });
            if (!check.ok) allOk = false;
          } catch (e) {
            checks.push({ i, ok: false, error: e.message });
            allOk = false;
          }
        }

        shotmodem.unload();
        shotmodem.configure('safe');

        return {
          chunks: plan.chunks,
          grid: state.grid,
          blocks: state.grid.cols * state.grid.rows,
          blockSize: state.blockSize,
          levels: state.levels,
          allOk,
          failedCount: checks.filter(c => !c.ok).length,
        };
      }, mode);

      console.log(`\n  ${mode.label}`);
      console.log(`    Grid: ${result.grid.cols}×${result.grid.rows} = ${result.blocks} blocks @ ${result.blockSize}×${result.blockSize}px`);
      console.log(`    Capacity/frame: ${(result.blocks * mode.bpb / 1024).toFixed(1)} KB`);
      console.log(`    Chunks: ${result.chunks}`);
      console.log(`    Self-check: ${result.allOk ? 'ALL PASSED' : `FAILED ${result.failedCount}/${result.chunks}`}`);

      expect(result.allOk).toBe(true);
    });
  }

  test('preset API works: string and object forms', async ({ page }) => {
    await page.goto('http://localhost:3777/');

    const result = await page.evaluate(async () => {
      // String preset
      shotmodem.configure('max');
      const s1 = shotmodem._internal.config;

      // Object form
      shotmodem.configure({ levels: 256, blockSize: 1 });
      const s2 = shotmodem._internal.config;

      // Reset
      shotmodem.configure('safe');
      const s3 = shotmodem._internal.config;

      // Invalid preset
      let threw = false;
      try { shotmodem.configure('turbo_nonsense'); } catch { threw = true; }

      return { s1, s2, s3, threw };
    });

    expect(result.s1.levels).toBe(256);
    expect(result.s1.blockSize).toBe(1);
    expect(result.s2.levels).toBe(256);
    expect(result.s2.blockSize).toBe(1);
    expect(result.s3.levels).toBe(16);
    expect(result.s3.blockSize).toBe(2);
    expect(result.threw).toBe(true);
  });
});
