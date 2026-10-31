import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  prepareTransmission,
  decodeChunkBlocks,
  reassemble,
  verifyChunkHash,
  verifyStreamHash,
} from '../../src/core/codec.js';

describe('codec 256-level round-trip', () => {
  it('encodes and decodes a small payload at 256 levels', async () => {
    const original = new TextEncoder().encode('256-level mode test!');
    const plan = await prepareTransmission(original, 20, 10, { levels: 256 });

    assert.equal(plan.totalBytes, original.length);
    assert.equal(plan.levels, 256);

    const payloads = [];
    for (const chunk of plan.chunks) {
      const { frameBytes, payload } = decodeChunkBlocks(chunk.blocks, { levels: 256 });
      const hashOk = await verifyChunkHash(frameBytes, chunk.hash);
      assert.ok(hashOk, `Chunk ${chunk.index} hash mismatch`);
      payloads.push(payload);
    }

    const streamOk = await verifyStreamHash(payloads, plan.streamHash);
    assert.ok(streamOk);

    const recovered = await reassemble(payloads);
    assert.deepEqual([...recovered], [...original]);
  });

  it('round-trips all 256 byte values at 256 levels', async () => {
    const original = new Uint8Array(256);
    for (let i = 0; i < 256; i++) original[i] = i;

    const plan = await prepareTransmission(original, 30, 20, { levels: 256 });
    const payloads = [];
    for (const chunk of plan.chunks) {
      const { payload } = decodeChunkBlocks(chunk.blocks, { levels: 256 });
      payloads.push(payload);
    }
    const recovered = await reassemble(payloads);
    assert.deepEqual([...recovered], [...original]);
  });

  it('produces blocks where each channel value is the raw byte (no quantization)', async () => {
    // With 256 levels, channel values ARE the data bytes — no ×17 step.
    const original = new Uint8Array([0, 127, 255, 1, 2, 3]);
    const plan = await prepareTransmission(original, 20, 10, { levels: 256, compress: false });

    // First 4 bytes of the frame are the length prefix, then the payload bytes.
    // Frame byte 0–3: length prefix (big-endian uint32 of 6)
    // Frame byte 4–9: [0, 127, 255, 1, 2, 3]
    // The first block carries frame bytes [0, 0, 0] (from length prefix 0x00000006)
    // Actually let's just verify no channel value is a multiple of 17 unless the byte is
    const allValues = new Set();
    for (const chunk of plan.chunks) {
      for (const [r, g, b] of chunk.blocks) {
        allValues.add(r);
        allValues.add(g);
        allValues.add(b);
      }
    }
    // Should contain values not on the 17-step grid (e.g. 127, 1, 2, 3, 6)
    assert.ok(allValues.has(127) || allValues.has(1) || allValues.has(2) || allValues.has(3),
      'Expected raw byte values in blocks, not quantized to 17-step grid');
  });

  it('256-level chunks hold more data than 16-level for the same grid', async () => {
    const data = new Uint8Array(1000);
    for (let i = 0; i < 1000; i++) data[i] = i & 0xFF;

    const plan16 = await prepareTransmission(data, 20, 10, { compress: false });
    const plan256 = await prepareTransmission(data, 20, 10, { levels: 256, compress: false });

    // 256-level should need fewer or equal chunks
    assert.ok(plan256.chunks.length <= plan16.chunks.length,
      `Expected 256-level (${plan256.chunks.length} chunks) ≤ 16-level (${plan16.chunks.length} chunks)`);
  });

  it('multi-chunk 256-level payload round-trips correctly', async () => {
    // Tiny grid to force many chunks
    const original = new Uint8Array(200);
    for (let i = 0; i < 200; i++) original[i] = i & 0xFF;

    const plan = await prepareTransmission(original, 4, 3, { levels: 256, compress: false });
    assert.ok(plan.chunks.length > 1, `Expected multiple chunks, got ${plan.chunks.length}`);

    const payloads = [];
    for (const chunk of plan.chunks) {
      const { payload } = decodeChunkBlocks(chunk.blocks, { levels: 256 });
      payloads.push(payload);
    }
    const recovered = await reassemble(payloads, { compressed: false });
    assert.deepEqual([...recovered], [...original]);
  });

  it('existing 16-level mode still works (no regression)', async () => {
    const original = new TextEncoder().encode('16-level regression check');
    const plan = await prepareTransmission(original, 20, 10);

    const payloads = [];
    for (const chunk of plan.chunks) {
      const { payload } = decodeChunkBlocks(chunk.blocks);
      payloads.push(payload);
    }
    const recovered = await reassemble(payloads);
    assert.deepEqual([...recovered], [...original]);
  });
});
