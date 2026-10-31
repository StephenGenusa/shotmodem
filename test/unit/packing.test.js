import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  bytesToNibbles,
  nibblesToBytes,
  nibblesToBlocks,
  blocksToNibbles,
} from '../../src/core/packing.js';

describe('bytesToNibbles', () => {
  it('splits each byte into high then low nibble', () => {
    const bytes = new Uint8Array([0xAB, 0xCD]);
    const nibbles = bytesToNibbles(bytes);
    assert.deepEqual([...nibbles], [0xA, 0xB, 0xC, 0xD]);
  });

  it('handles 0x00 and 0xFF', () => {
    const nibbles = bytesToNibbles(new Uint8Array([0x00, 0xFF]));
    assert.deepEqual([...nibbles], [0, 0, 15, 15]);
  });

  it('returns empty for empty input', () => {
    const nibbles = bytesToNibbles(new Uint8Array(0));
    assert.equal(nibbles.length, 0);
  });

  it('produces exactly 2× the byte count', () => {
    const bytes = new Uint8Array(100);
    assert.equal(bytesToNibbles(bytes).length, 200);
  });
});

describe('nibblesToBytes', () => {
  it('recombines high and low nibbles', () => {
    const nibbles = new Uint8Array([0xA, 0xB, 0xC, 0xD]);
    const bytes = nibblesToBytes(nibbles);
    assert.deepEqual([...bytes], [0xAB, 0xCD]);
  });

  it('pads an odd trailing nibble into the high half', () => {
    const nibbles = new Uint8Array([0xA, 0xB, 0xC]);
    const bytes = nibblesToBytes(nibbles);
    // 3 nibbles → 2 bytes: [0xAB, 0xC0]
    assert.deepEqual([...bytes], [0xAB, 0xC0]);
  });

  it('returns empty for empty input', () => {
    const bytes = nibblesToBytes(new Uint8Array(0));
    assert.equal(bytes.length, 0);
  });

  it('round-trips through bytesToNibbles for even-length data', () => {
    const original = new Uint8Array([0, 1, 127, 128, 254, 255]);
    const recovered = nibblesToBytes(bytesToNibbles(original));
    assert.deepEqual([...recovered], [...original]);
  });
});

describe('nibblesToBlocks', () => {
  it('groups nibbles into RGB triplets', () => {
    const nibbles = new Uint8Array([1, 2, 3, 4, 5, 6]);
    const blocks = nibblesToBlocks(nibbles);
    assert.deepEqual(blocks, [[1, 2, 3], [4, 5, 6]]);
  });

  it('zero-pads incomplete trailing block', () => {
    // 4 nibbles → 2 blocks, second block has 1 real + 2 zeros
    const nibbles = new Uint8Array([1, 2, 3, 4]);
    const blocks = nibblesToBlocks(nibbles);
    assert.deepEqual(blocks, [[1, 2, 3], [4, 0, 0]]);
  });

  it('zero-pads a single trailing nibble', () => {
    const nibbles = new Uint8Array([7]);
    const blocks = nibblesToBlocks(nibbles);
    assert.deepEqual(blocks, [[7, 0, 0]]);
  });

  it('returns empty for empty input', () => {
    const blocks = nibblesToBlocks(new Uint8Array(0));
    assert.equal(blocks.length, 0);
  });
});

describe('blocksToNibbles', () => {
  it('flattens RGB triplets into nibble stream', () => {
    const blocks = [[1, 2, 3], [4, 5, 6]];
    const nibbles = blocksToNibbles(blocks);
    assert.deepEqual([...nibbles], [1, 2, 3, 4, 5, 6]);
  });

  it('returns empty for empty input', () => {
    const nibbles = blocksToNibbles([]);
    assert.equal(nibbles.length, 0);
  });

  it('round-trips through nibblesToBlocks when nibble count is a multiple of 3', () => {
    const original = new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8, 9]);
    const recovered = blocksToNibbles(nibblesToBlocks(original));
    assert.deepEqual([...recovered], [...original]);
  });
});

describe('full byte → nibble → block → nibble → byte round-trip', () => {
  it('recovers the original bytes when byte count is a multiple of 3', () => {
    // 3 bytes = 6 nibbles = 2 blocks, no padding in either direction
    const original = new Uint8Array([0xDE, 0xAD, 0xBE]);
    const nibbles = bytesToNibbles(original);
    const blocks = nibblesToBlocks(nibbles);
    const recoveredNibbles = blocksToNibbles(blocks);
    // Trim to original nibble count before converting back
    const trimmed = recoveredNibbles.slice(0, original.length * 2);
    const recovered = nibblesToBytes(trimmed);
    assert.deepEqual([...recovered], [...original]);
  });

  it('recovers the original bytes for non-multiple-of-3 byte counts', () => {
    // 5 bytes = 10 nibbles → 4 blocks (12 nibbles with 2 padding)
    const original = new Uint8Array([0x01, 0x23, 0x45, 0x67, 0x89]);
    const nibbles = bytesToNibbles(original);
    const blocks = nibblesToBlocks(nibbles);
    const recoveredNibbles = blocksToNibbles(blocks);
    const trimmed = recoveredNibbles.slice(0, original.length * 2);
    const recovered = nibblesToBytes(trimmed);
    assert.deepEqual([...recovered], [...original]);
  });
});
