// @ts-check
import { test, expect } from '@playwright/test';

test.describe('256-level mode (lossless, 8-bit per channel)', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('http://localhost:3777/');
  });

  test('self-check passes at 256 levels', async ({ page }) => {
    const result = await page.evaluate(async () => {
      shotmodem.configure({ levels: 256 });
      const data = new TextEncoder().encode('256-level self-check');
      await shotmodem.load(data, 'lv256.txt');
      const check = await shotmodem.selfCheck();
      const state = shotmodem.getState();
      shotmodem.unload();
      shotmodem.configure({ levels: 16 }); // reset
      return { check, levels: state.levels };
    });

    expect(result.check.ok).toBe(true);
    expect(result.levels).toBe(256);
  });

  test('screenshot round-trip works at 256 levels', async ({ page }) => {
    const originalText = '256-level screenshot round-trip!';

    const plan = await page.evaluate(async (text) => {
      shotmodem.configure({ levels: 256 });
      const data = new TextEncoder().encode(text);
      return await shotmodem.load(data, 'lv256-ss.txt');
    }, originalText);

    const chunkResults = [];

    for (let i = 0; i < plan.chunks; i++) {
      if (i > 0) {
        await page.evaluate((idx) => shotmodem.go(idx), i);
      }

      const canvasHandle = await page.$('#shotmodem-canvas');
      const screenshotBuf = await canvasHandle.screenshot({ type: 'png' });
      const base64 = screenshotBuf.toString('base64');

      const result = await page.evaluate(async (base64Png) => {
        const img = new Image();
        const blob = await fetch(`data:image/png;base64,${base64Png}`).then(r => r.blob());
        const url = URL.createObjectURL(blob);
        await new Promise((resolve, reject) => {
          img.onload = resolve;
          img.onerror = reject;
          img.src = url;
        });
        URL.revokeObjectURL(url);

        const cv = document.createElement('canvas');
        cv.width = img.naturalWidth;
        cv.height = img.naturalHeight;
        const c = cv.getContext('2d');
        c.drawImage(img, 0, 0);

        const state = shotmodem.getState();
        const blocks = shotmodem._internal.readBlocks(c, state.grid.cols, state.grid.rows, state.blockSize);
        const { frameBytes, payload } = shotmodem._internal.decodeChunkBlocks(blocks, {
          levels: state.levels,
          tolerance: 0,
        });
        const hash = await shotmodem._internal.sha256(frameBytes);

        return {
          hashMatch: hash === state.chunkHash,
          payload: Array.from(payload),
        };
      }, base64);

      expect(result.hashMatch).toBe(true);
      chunkResults.push(result);
    }

    // Reassemble
    const recovered = await page.evaluate(async (chunks) => {
      const payloads = chunks.map(c => new Uint8Array(c.payload));
      const data = await shotmodem._internal.reassemble(payloads);
      return new TextDecoder().decode(data);
    }, chunkResults);

    expect(recovered).toBe(originalText);

    await page.evaluate(() => {
      shotmodem.unload();
      shotmodem.configure({ levels: 16 });
    });
  });

  test('256-level mode carries more data per chunk than 16-level', async ({ page }) => {
    const result = await page.evaluate(async () => {
      const data = new Uint8Array(500000);
      for (let i = 0; i < data.length; i++) data[i] = i & 0xFF;

      shotmodem.configure({ levels: 16 });
      const plan16 = await shotmodem.load(data, 'cmp16.bin', { compress: false });
      const cap16 = plan16.chunks;
      shotmodem.unload();

      shotmodem.configure({ levels: 256 });
      const plan256 = await shotmodem.load(data, 'cmp256.bin', { compress: false });
      const cap256 = plan256.chunks;
      shotmodem.unload();

      shotmodem.configure({ levels: 16 }); // reset
      return {
        chunks16: cap16,
        chunks256: cap256,
      };
    });

    // 256-level should need fewer chunks (roughly half)
    expect(result.chunks256).toBeLessThan(result.chunks16);
    console.log(`\n  Capacity comparison (500KB uncompressed):`);
    console.log(`    16-level:  ${result.chunks16} chunks`);
    console.log(`    256-level: ${result.chunks256} chunks`);
    console.log(`    Ratio: ${(result.chunks16 / result.chunks256).toFixed(1)}×`);
  });

  test('status bar shows 256-level', async ({ page }) => {
    const status = await page.evaluate(async () => {
      shotmodem.configure({ levels: 256 });
      const data = new TextEncoder().encode('level check');
      await shotmodem.load(data, 'lvl.txt');
      const s = shotmodem.status();
      shotmodem.unload();
      shotmodem.configure({ levels: 16 });
      return s;
    });

    expect(status).toContain('256-level');
  });

  test('self-check passes on every chunk of a multi-chunk 256-level payload', async ({ page }) => {
    const results = await page.evaluate(async () => {
      shotmodem.configure({ levels: 256 });
      // Force multi-chunk by using enough data
      const data = new Uint8Array(100000);
      for (let i = 0; i < data.length; i++) data[i] = i & 0xFF;
      await shotmodem.load(data, 'multi256.bin');

      const state = shotmodem.getState();
      const checks = [];
      for (let i = 0; i < state.totalChunks; i++) {
        shotmodem.go(i);
        const check = await shotmodem.selfCheck();
        checks.push({ index: i, ok: check.ok });
      }
      shotmodem.unload();
      shotmodem.configure({ levels: 16 });
      return checks;
    });

    for (const check of results) {
      expect(check.ok).toBe(true);
    }
    expect(results.length).toBeGreaterThan(0);
  });
});
