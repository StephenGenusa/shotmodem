// @ts-check
import { test, expect } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));

/**
 * These tests verify the full screenshot pipeline:
 * 1. Encode data in the browser
 * 2. Take a real Playwright screenshot (lossless PNG)
 * 3. Load the screenshot back into a canvas in the browser
 * 4. Decode and verify using shotmodem's own internals
 *
 * The decode happens in-browser to avoid the massive overhead of
 * transferring raw pixel data (millions of numbers) through page.evaluate.
 */

test.describe('screenshot round-trip (Playwright captures → browser decodes)', () => {
  test('encodes, screenshots, decodes, and recovers original text', async ({ page }) => {
    await page.goto('http://localhost:3777/');

    const originalText = 'Screenshot round-trip test payload!';

    // Load data in the browser
    const plan = await page.evaluate(async (text) => {
      const data = new TextEncoder().encode(text);
      const result = await shotmodem.load(data, 'test.txt');
      return { ...result, state: shotmodem.getState() };
    }, originalText);

    expect(plan.chunks).toBeGreaterThanOrEqual(1);

    // For each chunk: screenshot the canvas, load it back, decode in-browser
    const chunkHashes = [];

    for (let i = 0; i < plan.chunks; i++) {
      if (i > 0) {
        await page.evaluate((idx) => shotmodem.go(idx), i);
      }

      const canvasHandle = await page.$('#shotmodem-canvas');
      expect(canvasHandle).not.toBeNull();
      const screenshotBuf = await canvasHandle.screenshot({ type: 'png' });
      const base64 = screenshotBuf.toString('base64');

      // Decode the screenshot in-browser
      const chunkResult = await page.evaluate(async (args) => {
        const { base64Png, chunkIndex } = args;

        // Load the screenshot PNG into an image
        const img = new Image();
        const blob = await fetch(`data:image/png;base64,${base64Png}`).then(r => r.blob());
        const url = URL.createObjectURL(blob);
        await new Promise((resolve, reject) => {
          img.onload = resolve;
          img.onerror = reject;
          img.src = url;
        });
        URL.revokeObjectURL(url);

        // Draw onto a temp canvas and read pixels
        const cv = document.createElement('canvas');
        cv.width = img.naturalWidth;
        cv.height = img.naturalHeight;
        const c = cv.getContext('2d');
        c.drawImage(img, 0, 0);

        // Read blocks from the screenshot pixels
        const state = shotmodem.getState();
        const { cols, rows } = state.grid;
        const blocks = shotmodem._internal.readBlocks(c, cols, rows, state.blockSize);

        const { frameBytes, payload } = shotmodem._internal.decodeChunkBlocks(blocks, 8);

        const hash = await shotmodem._internal.sha256(frameBytes);
        const expectedHash = state.chunkHash;

        return {
          hashMatch: hash === expectedHash,
          actualHash: hash,
          expectedHash,
          payloadLength: payload.length,
          // Return payload as an array for reassembly
          payload: Array.from(payload),
        };
      }, { base64Png: base64, chunkIndex: i });

      expect(chunkResult.hashMatch).toBe(true);
      chunkHashes.push(chunkResult);
    }

    // Reassemble in-browser and verify
    const finalResult = await page.evaluate(async (chunkPayloads) => {
      const payloads = chunkPayloads.map(c => new Uint8Array(c.payload));
      const data = await shotmodem._internal.reassemble(payloads);
      return new TextDecoder().decode(data);
    }, chunkHashes);

    expect(finalResult).toBe(originalText);
  });

  test('encodes, screenshots, decodes binary data with all 256 byte values', async ({ page }) => {
    await page.goto('http://localhost:3777/');

    const plan = await page.evaluate(async () => {
      const data = new Uint8Array(256);
      for (let i = 0; i < 256; i++) data[i] = i;
      return await shotmodem.load(data, 'bytes.bin');
    });

    const chunkPayloads = [];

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
        const { frameBytes, payload } = shotmodem._internal.decodeChunkBlocks(blocks, 8);
        const hash = await shotmodem._internal.sha256(frameBytes);

        return {
          hashMatch: hash === state.chunkHash,
          payload: Array.from(payload),
        };
      }, base64);

      expect(result.hashMatch).toBe(true);
      chunkPayloads.push(result.payload);
    }

    // Reassemble and verify all 256 byte values
    const recovered = await page.evaluate(async (payloads) => {
      const bufs = payloads.map(p => new Uint8Array(p));
      const data = await shotmodem._internal.reassemble(bufs);
      return Array.from(data);
    }, chunkPayloads);

    expect(recovered.length).toBe(256);
    for (let i = 0; i < 256; i++) {
      expect(recovered[i]).toBe(i);
    }
  });
});
