import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  bytesToBlocksDirect,
  blocksToBytesDirect,
} from '../../src/core/packing.js';

describe('bytesToBlocksDirect (256-level mode)', () => {
  it('groups every 3 bytes into one RGB block', () => {
    const bytes = new Uint8Array([10, 20, 30, 40, 50, 60]);
    const blocks = bytesToBlocksDirect(bytes);
    assert.deepEqual(blocks, [[10, 20, 30], [40, 50, 60]]);
  });

  it('zero-pads when byte count is not a multiple of 3', () => {
    const bytes = new Uint8Array([100, 200]);
    const blocks = bytesToBlocksDirect(bytes);
    assert.deepEqual(blocks, [[100, 200, 0]]);
  });

  it('zero-pads a single trailing byte', () => {
    const bytes = new Uint8Array([255]);
    const blocks = bytesToBlocksDirect(bytes);
    assert.deepEqual(blocks, [[255, 0, 0]]);
  });

  it('returns empty for empty input', () => {
    const blocks = bytesToBlocksDirect(new Uint8Array(0));
    assert.equal(blocks.length, 0);
  });

  it('handles all 256 byte values', () => {
    // 256 bytes → ceil(256/3) = 86 blocks, last block padded
    const bytes = new Uint8Array(256);
    for (let i = 0; i < 256; i++) bytes[i] = i;
    const blocks = bytesToBlocksDirect(bytes);
    assert.equal(blocks.length, 86);
    assert.deepEqual(blocks[0], [0, 1, 2]);
    assert.deepEqual(blocks[85], [255, 0, 0]); // last byte + 2 padding zeros
  });
});

describe('blocksToBytesDirect (256-level mode)', () => {
  it('flattens RGB blocks into a byte stream', () => {
    const blocks = [[10, 20, 30], [40, 50, 60]];
    const bytes = blocksToBytesDirect(blocks);
    assert.deepEqual([...bytes], [10, 20, 30, 40, 50, 60]);
  });

  it('returns empty for empty input', () => {
    const bytes = blocksToBytesDirect([]);
    assert.equal(bytes.length, 0);
  });

  it('round-trips through bytesToBlocksDirect when length is a multiple of 3', () => {
    const original = new Uint8Array([0, 127, 255, 1, 2, 3, 100, 200, 50]);
    const recovered = blocksToBytesDirect(bytesToBlocksDirect(original));
    assert.deepEqual([...recovered], [...original]);
  });

  it('round-trips with trimming when length is not a multiple of 3', () => {
    const original = new Uint8Array([10, 20, 30, 40, 50]);
    const blocks = bytesToBlocksDirect(original);
    const recovered = blocksToBytesDirect(blocks);
    // recovered has 6 bytes (2 blocks × 3), trim to original length
    const trimmed = recovered.slice(0, original.length);
    assert.deepEqual([...trimmed], [...original]);
  });
});
