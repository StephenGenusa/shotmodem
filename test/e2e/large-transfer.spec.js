// @ts-check
import { test, expect } from '@playwright/test';

test.describe('large binary transfer (1 MB)', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('http://localhost:3777/');
  });

  for (const levels of [16, 256]) {
    test(`1 MB round-trip at ${levels}-level mode via screenshot`, async ({ page }) => {
      test.setTimeout(120_000);

      // Generate 1MB of pseudo-random data and hash it, all in-browser
      const setup = await page.evaluate(async (lvl) => {
        shotmodem.configure({ levels: lvl });

        // Deterministic PRNG (xorshift32) so the data is reproducible but incompressible
        let seed = 0xDEADBEEF;
        const data = new Uint8Array(1024 * 1024);
        for (let i = 0; i < data.length; i++) {
          seed ^= seed << 13;
          seed ^= seed >> 17;
          seed ^= seed << 5;
          data[i] = (seed >>> 0) & 0xFF;
        }

        const originalHash = await shotmodem._internal.sha256(data);
        const plan = await shotmodem.load(data, 'large-1mb.bin');

        return {
          chunks: plan.chunks,
          streamHash: plan.streamHash,
          originalHash,
          totalBytes: plan.totalBytes,
          compressedBytes: plan.compressedBytes,
        };
      }, levels);

      console.log(`\n  ${levels}-level: ${setup.chunks} chunks for 1 MB`);
      console.log(`    compressed: ${setup.compressedBytes} bytes`);

      // Accumulate chunk payloads in-browser by storing them in a global array
      await page.evaluate(() => {
        globalThis.__chunkPayloads = [];
      });

      for (let i = 0; i < setup.chunks; i++) {
        if (i > 0) {
          await page.evaluate((idx) => shotmodem.go(idx), i);
        }

        // Screenshot the canvas element (lossless PNG)
        const canvasHandle = await page.$('#shotmodem-canvas');
        const screenshotBuf = await canvasHandle.screenshot({ type: 'png' });
        const base64 = screenshotBuf.toString('base64');

        // Decode the screenshot in-browser and stash the payload there
        const chunkOk = await page.evaluate(async (args) => {
          const { b64, idx, lvl } = args;

          const img = new Image();
          const blob = await fetch(`data:image/png;base64,${b64}`).then(r => r.blob());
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
            levels: lvl,
            tolerance: lvl === 256 ? 0 : 8,
          });
          const hash = await shotmodem._internal.sha256(frameBytes);

          globalThis.__chunkPayloads[idx] = payload;
          return hash === state.chunkHash;
        }, { b64: base64, idx: i, lvl: levels });

        expect(chunkOk).toBe(true);
      }

      // Reassemble in-browser and compare hashes (no megabyte transfer through evaluate)
      const result = await page.evaluate(async (origHash) => {
        const payloads = globalThis.__chunkPayloads;
        const data = await shotmodem._internal.reassemble(payloads);
        const recoveredHash = await shotmodem._internal.sha256(data);
        delete globalThis.__chunkPayloads;
        shotmodem.unload();
        shotmodem.configure({ levels: 16 }); // reset
        return {
          recoveredHash,
          match: recoveredHash === origHash,
          recoveredBytes: data.length,
        };
      }, setup.originalHash);

      console.log(`    recovered: ${result.recoveredBytes} bytes, hash match: ${result.match}`);

      expect(result.recoveredBytes).toBe(1024 * 1024);
      expect(result.match).toBe(true);
    });
  }
});
