// @ts-check
import { test, expect } from '@playwright/test';

/**
 * JPEG degradation test: measures the actual quality floor where
 * decoding starts failing, replacing "empirically fine" with a number.
 *
 * For each JPEG quality level (100 down to 10):
 *   1. Paint a chunk to the canvas
 *   2. Export as lossless PNG
 *   3. Re-encode as JPEG at that quality
 *   4. Decode the JPEG back to a canvas
 *   5. Read blocks and attempt to dequantize
 *   6. Report pass/fail per quality level
 */

test.describe('JPEG tolerance measurement', () => {
  test('finds the quality floor where block decoding fails', async ({ page }) => {
    await page.goto('http://localhost:3777/');

    const results = await page.evaluate(async () => {
      // Load data with varied byte values to exercise all quantization levels
      const data = new Uint8Array(512);
      for (let i = 0; i < data.length; i++) data[i] = i & 0xFF;
      await shotmodem.load(data, 'jpeg-test.bin');

      const state = shotmodem.getState();
      const { cols, rows } = state.grid;
      const blockSize = state.blockSize;

      // Get the current chunk's expected blocks for comparison
      const expectedBlocks = shotmodem._internal.readBlocks(
        shotmodem._internal.ctx, cols, rows, blockSize
      );

      const pngBlob = await new Promise(resolve =>
        shotmodem._internal.canvas.toBlob(resolve, 'image/png')
      );
      const pngUrl = URL.createObjectURL(pngBlob);

      const qualityResults = [];

      // Test JPEG qualities from 100 down to 10
      for (let q = 100; q >= 10; q -= 5) {
        try {
          const jpegBlob = await new Promise(resolve =>
            shotmodem._internal.canvas.toBlob(resolve, 'image/jpeg', q / 100)
          );

          // Load the JPEG into a new canvas
          const img = new Image();
          const jpegUrl = URL.createObjectURL(jpegBlob);
          await new Promise((resolve, reject) => {
            img.onload = resolve;
            img.onerror = reject;
            img.src = jpegUrl;
          });
          URL.revokeObjectURL(jpegUrl);

          const cv = document.createElement('canvas');
          cv.width = img.naturalWidth;
          cv.height = img.naturalHeight;
          const c = cv.getContext('2d');
          c.drawImage(img, 0, 0);

          // Read blocks from the JPEG-degraded canvas
          const jpegBlocks = shotmodem._internal.readBlocks(c, cols, rows, blockSize);

          // Measure channel error across all blocks
          let maxError = 0;
          let totalError = 0;
          let blockCount = 0;

          for (let i = 0; i < jpegBlocks.length; i++) {
            for (let ch = 0; ch < 3; ch++) {
              const err = Math.abs(jpegBlocks[i][ch] - expectedBlocks[i][ch]);
              maxError = Math.max(maxError, err);
              totalError += err;
              blockCount++;
            }
          }

          const avgError = totalError / blockCount;

          // Try to decode with default tolerance (8)
          let decodeOk = true;
          let hashOk = false;
          try {
            const { frameBytes } = shotmodem._internal.decodeChunkBlocks(jpegBlocks, 8);
            const hash = await shotmodem._internal.sha256(frameBytes);
            hashOk = hash === state.chunkHash;
            decodeOk = hashOk;
          } catch {
            decodeOk = false;
          }

          qualityResults.push({
            quality: q,
            maxError,
            avgError: Math.round(avgError * 100) / 100,
            decodeOk,
            hashOk,
            jpegSize: jpegBlob.size,
          });

        } catch (err) {
          qualityResults.push({
            quality: q,
            error: err.message,
            decodeOk: false,
            hashOk: false,
          });
        }
      }

      URL.revokeObjectURL(pngUrl);
      return qualityResults;
    });

    // Print the results as a table
    console.log('\n  JPEG Quality Tolerance Results:');
    console.log('  ┌─────────┬──────────┬──────────┬────────┬────────┬──────────┐');
    console.log('  │ Quality │ Max Err  │ Avg Err  │ Decode │  Hash  │ JPEG KB  │');
    console.log('  ├─────────┼──────────┼──────────┼────────┼────────┼──────────┤');

    let qualityFloor = null;

    for (const r of results) {
      if (r.error) {
        console.log(`  │  ${String(r.quality).padStart(3)}    │  ERROR   │  ERROR   │   ✗    │   ✗    │    -     │`);
      } else {
        const decode = r.decodeOk ? '  ✓   ' : '  ✗   ';
        const hash = r.hashOk ? '  ✓   ' : '  ✗   ';
        const kb = (r.jpegSize / 1024).toFixed(1).padStart(6);
        console.log(`  │  ${String(r.quality).padStart(3)}    │  ${String(r.maxError).padStart(4)}    │  ${String(r.avgError).padStart(5)}  │ ${decode} │ ${hash} │ ${kb}  │`);

        if (r.decodeOk && (qualityFloor === null || r.quality < qualityFloor)) {
          qualityFloor = r.quality;
        }
      }
    }

    console.log('  └─────────┴──────────┴──────────┴────────┴────────┴──────────┘');
    console.log(`\n  Quality floor (lowest passing): ${qualityFloor ?? 'none passed'}`);

    // Verify at least quality 100 works (lossless-ish JPEG)
    const q100 = results.find(r => r.quality === 100);
    expect(q100.decodeOk).toBe(true);
    expect(q100.hashOk).toBe(true);

    // Verify that a reasonable range works (the analysis claims ±8 tolerance holds)
    // We expect at least quality 75 to pass — if it doesn't, flag it
    const q75 = results.find(r => r.quality === 75);
    if (q75 && !q75.decodeOk) {
      console.log('  ⚠ Quality 75 failed — tolerance margin is tighter than expected');
    }
  });
});
