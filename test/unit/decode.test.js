import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { detectMode, decodeScreenshot } from '../../src/decode.js';
import { prepareTransmission, decodeChunkBlocks } from '../../src/core/codec.js';
import { sha256 } from '../../src/core/compression.js';
import { HEADER_SIZE } from '../../src/core/framing.js';

/**
 * Paint a chunk's blocks into an RGBA buffer the way the overlay looks in a
 * full-viewport screenshot: the data grid on top, then `extraRows` pixel rows
 * of status bar below it (dark background, a lighter border, green text and
 * anti-aliased text edges).
 */
function screenshotWithStatusBar(blocks, cols, rows, blockSize, extraRows) {
  const width = cols * blockSize;
  const height = rows * blockSize + extraRows;
  const px = new Uint8Array(width * height * 4);
  for (let i = 0; i < blocks.length; i++) {
    const x0 = (i % cols) * blockSize;
    const y0 = Math.floor(i / cols) * blockSize;
    for (let dy = 0; dy < blockSize; dy++) {
      for (let dx = 0; dx < blockSize; dx++) {
        const o = ((y0 + dy) * width + x0 + dx) * 4;
        px.set([...blocks[i], 255], o);
      }
    }
  }
  // Status bar. 9 sits 9 away from the nearest 16-level step (0/17), outside
  // the default tolerance of 8, so decoding these pixels as data would throw.
  const palette = [[51, 51, 51], [17, 17, 17], [0, 255, 0], [9, 120, 9]];
  for (let y = rows * blockSize; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const o = (y * width + x) * 4;
      px.set([...palette[(x + y) % palette.length], 255], o);
    }
  }
  return { px, width, height };
}

const CASES = [
  { name: '256-level 1x1', levels: 256, blockSize: 1 },
  { name: '256-level 2x2', levels: 256, blockSize: 2 },
  { name: '16-level 2x2', levels: 16, blockSize: 2 },
];

describe('decoding a full-viewport capture (status bar below the grid)', () => {
  for (const { name, levels, blockSize } of CASES) {
    for (const fill of ['full', 'partial']) {
      it(`${name}, ${fill} chunk: verifies chunkHash and recovers the payload`, async () => {
        const cols = 40;
        const rows = 20;
        // 'full' spans two chunks so chunk 0 fills the grid completely
        // (no zero padding between the data and the status bar).
        const size = fill === 'full' ? 2000 : 100;
        const data = new Uint8Array(size).map((_, i) => (i * 31 + 7) & 0xff);
        const plan = await prepareTransmission(data, cols, rows, { compress: false, levels, blockSize });
        const chunk = plan.chunks[0];

        const { px, width, height } = screenshotWithStatusBar(chunk.blocks, cols, rows, blockSize, 48);
        const mode = detectMode(px, width, height);
        assert.equal(mode.blockSize, blockSize);
        assert.equal(mode.levels, levels);

        const result = await decodeScreenshot(px, width, mode.cols, mode.rows, {
          blockSize, levels, expectedHash: chunk.hash,
        });
        assert.equal(result.verified, true);
        assert.deepEqual(result.payload, data.subarray(0, chunk.payloadBytes));
      });
    }
  }
});

describe('chunk hash covers header + payload only', () => {
  it('equals sha256 of the decoded frame bytes, which exclude zero padding', async () => {
    const data = new Uint8Array([1, 2, 3, 4, 5]);
    const plan = await prepareTransmission(data, 40, 20, { compress: false, levels: 256, blockSize: 2 });
    const chunk = plan.chunks[0];
    const { frameBytes } = decodeChunkBlocks(chunk.blocks, { levels: 256 });
    assert.equal(frameBytes.length, HEADER_SIZE + data.length);
    assert.equal(await sha256(frameBytes), chunk.hash);
  });
});
