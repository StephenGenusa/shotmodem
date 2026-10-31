import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  prepareTransmission,
  decodeChunkBlocks,
  reassemble,
  verifyChunkHash,
  verifyStreamHash,
} from '../../src/core/codec.js';

describe('codec round-trip', () => {
  it('encodes and decodes a small payload through the full pipeline', async () => {
    const original = new TextEncoder().encode('Hello, shotmodem!');
    // Use a modest grid: 20×10 = 200 blocks → gross 300 bytes → net 296
    const plan = await prepareTransmission(original, 20, 10);

    assert.equal(plan.totalBytes, original.length);
    assert.ok(plan.chunks.length >= 1);
    assert.equal(plan.grid.cols, 20);
    assert.equal(plan.grid.rows, 10);
    assert.ok(plan.streamHash.length === 64);

    // Decode each chunk's blocks
    const payloads = [];
    for (const chunk of plan.chunks) {
      const { frameBytes, payload } = decodeChunkBlocks(chunk.blocks);
      // Verify chunk hash
      const hashOk = await verifyChunkHash(frameBytes, chunk.hash);
      assert.ok(hashOk, `Chunk ${chunk.index} hash mismatch`);
      payloads.push(payload);
    }

    // Verify stream hash
    const streamOk = await verifyStreamHash(payloads, plan.streamHash);
    assert.ok(streamOk, 'Stream hash mismatch');

    // Reassemble
    const recovered = await reassemble(payloads);
    assert.deepEqual([...recovered], [...original]);
  });

  it('round-trips binary data with all 256 byte values', async () => {
    const original = new Uint8Array(256);
    for (let i = 0; i < 256; i++) original[i] = i;

    const plan = await prepareTransmission(original, 30, 20);
    const payloads = [];
    for (const chunk of plan.chunks) {
      const { payload } = decodeChunkBlocks(chunk.blocks);
      payloads.push(payload);
    }
    const recovered = await reassemble(payloads);
    assert.deepEqual([...recovered], [...original]);
  });

  it('round-trips with compression disabled', async () => {
    const original = new TextEncoder().encode('no compression');
    const plan = await prepareTransmission(original, 20, 10, { compress: false });
    const payloads = [];
    for (const chunk of plan.chunks) {
      const { payload } = decodeChunkBlocks(chunk.blocks);
      payloads.push(payload);
    }
    const recovered = await reassemble(payloads, { compressed: false });
    assert.deepEqual([...recovered], [...original]);
  });

  it('handles multi-chunk data', async () => {
    // Use a tiny grid so data spans multiple chunks
    // 4×3 = 12 blocks → gross = floor(12 * 3 / 2) = 18 → net = 14
    const original = new Uint8Array(100);
    for (let i = 0; i < 100; i++) original[i] = i;

    const plan = await prepareTransmission(original, 4, 3, { compress: false });
    assert.ok(plan.chunks.length > 1, `Expected multiple chunks, got ${plan.chunks.length}`);

    const payloads = [];
    for (const chunk of plan.chunks) {
      const { payload } = decodeChunkBlocks(chunk.blocks);
      payloads.push(payload);
    }
    const recovered = await reassemble(payloads, { compressed: false });
    assert.deepEqual([...recovered], [...original]);
  });

  it('handles empty data', async () => {
    const original = new Uint8Array(0);
    const plan = await prepareTransmission(original, 20, 10, { compress: false });
    assert.equal(plan.totalBytes, 0);
    assert.ok(plan.chunks.length >= 1);

    const payloads = [];
    for (const chunk of plan.chunks) {
      const { payload } = decodeChunkBlocks(chunk.blocks);
      payloads.push(payload);
    }
    const recovered = await reassemble(payloads, { compressed: false });
    assert.equal(recovered.length, 0);
  });

  it('each chunk block array has exactly cols×rows entries', async () => {
    const cols = 15;
    const rows = 8;
    const original = new Uint8Array(50);
    original.fill(0xAB);

    const plan = await prepareTransmission(original, cols, rows, { compress: false });
    for (const chunk of plan.chunks) {
      assert.equal(chunk.blocks.length, cols * rows,
        `Chunk ${chunk.index}: expected ${cols * rows} blocks, got ${chunk.blocks.length}`);
    }
  });

  it('each block RGB value is a valid quantized level', async () => {
    const original = new Uint8Array(200);
    for (let i = 0; i < 200; i++) original[i] = i & 0xFF;

    const plan = await prepareTransmission(original, 20, 10);
    const validLevels = new Set();
    for (let n = 0; n < 16; n++) validLevels.add(n * 17);

    for (const chunk of plan.chunks) {
      for (const [r, g, b] of chunk.blocks) {
        assert.ok(validLevels.has(r), `Invalid R value: ${r}`);
        assert.ok(validLevels.has(g), `Invalid G value: ${g}`);
        assert.ok(validLevels.has(b), `Invalid B value: ${b}`);
      }
    }
  });
});

describe('decodeChunkBlocks with tolerance', () => {
  it('recovers data when channel values are perturbed within tolerance', async () => {
    const original = new TextEncoder().encode('tolerance test');
    const plan = await prepareTransmission(original, 20, 10, { compress: false });

    // Perturb each channel value by up to ±7 (within default tolerance of 8)
    let seed = 12345;
    function nextPseudoRandom() {
      seed = (seed * 1103515245 + 12345) & 0x7FFFFFFF;
      return seed;
    }

    for (const chunk of plan.chunks) {
      const perturbedBlocks = chunk.blocks.map(([r, g, b]) => [
        Math.max(0, Math.min(255, r + (nextPseudoRandom() % 15) - 7)),
        Math.max(0, Math.min(255, g + (nextPseudoRandom() % 15) - 7)),
        Math.max(0, Math.min(255, b + (nextPseudoRandom() % 15) - 7)),
      ]);

      const { payload } = decodeChunkBlocks(perturbedBlocks, 8);
      // Should match the original chunk payload
      const { payload: cleanPayload } = decodeChunkBlocks(chunk.blocks);
      assert.deepEqual([...payload], [...cleanPayload]);
    }
  });
});
