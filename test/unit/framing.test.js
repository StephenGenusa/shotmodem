import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  HEADER_SIZE,
  SYNC,
  chunkCapacity,
  gridNibbleCapacity,
  buildFrame,
  parseFrame,
  readFrameMode,
  sliceIntoChunks,
} from '../../src/core/framing.js';

describe('chunkCapacity', () => {
  it('returns the expected capacity for the reference grid (750 × 347)', () => {
    // 750 × 347 = 260250 blocks, gross = 390375, net = 390375 - 8 = 390367
    assert.equal(chunkCapacity(750, 347), 390367);
  });

  it('returns 0 when the grid is too small for even a header', () => {
    assert.equal(chunkCapacity(1, 1), 0);
    assert.equal(chunkCapacity(2, 1), 0);
    assert.equal(chunkCapacity(3, 1), 0);
    // 4 blocks → gross = 6, still < 8
    assert.equal(chunkCapacity(4, 1), 0);
    // 5 blocks → gross = 7, still < 8
    assert.equal(chunkCapacity(5, 1), 0);
  });

  it('returns correct capacity for a small grid', () => {
    // 6 × 1 = 6 blocks → gross = floor(6 * 1.5) = 9 → net = 1
    assert.equal(chunkCapacity(6, 1), 1);
  });

  it('handles even and odd total block counts', () => {
    // 8 blocks → floor(12) = 12 → net = 4
    assert.equal(chunkCapacity(8, 1), 4);
    // 10 blocks → floor(15) = 15 → net = 7
    assert.equal(chunkCapacity(10, 1), 7);
  });
});

describe('gridNibbleCapacity', () => {
  it('is 3× the block count', () => {
    assert.equal(gridNibbleCapacity(10, 5), 150);
    assert.equal(gridNibbleCapacity(750, 347), 750 * 347 * 3);
  });
});

describe('buildFrame', () => {
  it('writes sync word, mode, and big-endian length followed by payload', () => {
    const payload = new Uint8Array([0xDE, 0xAD, 0xBE, 0xEF]);
    const frame = buildFrame(payload, 20, { blockSize: 2, levels: 16 });
    // Sync word
    assert.equal(frame[0], 0xDA);
    assert.equal(frame[1], 0x7A);
    // Mode
    assert.equal(frame[2], 2); // blockSize
    assert.equal(frame[3], 0); // levels flag: 16 → 0
    // Length prefix: 4 as uint32 BE → [0, 0, 0, 4]
    assert.deepEqual([...frame.subarray(4, 8)], [0, 0, 0, 4]);
    // Payload
    assert.deepEqual([...frame.subarray(8, 12)], [0xDE, 0xAD, 0xBE, 0xEF]);
  });

  it('encodes 256-level flag correctly', () => {
    const frame = buildFrame(new Uint8Array([1]), 16, { blockSize: 1, levels: 256 });
    assert.equal(frame[2], 1); // blockSize
    assert.equal(frame[3], 1); // levels flag: 256 → 1
  });

  it('produces exactly grossCapacity bytes', () => {
    const frame = buildFrame(new Uint8Array([1, 2, 3]), 100);
    assert.equal(frame.length, 100);
  });

  it('handles empty payload', () => {
    const frame = buildFrame(new Uint8Array(0), 16);
    assert.equal(frame.length, 16);
    const view = new DataView(frame.buffer, 4, 4);
    assert.equal(view.getUint32(0, false), 0);
  });

  it('handles payload that fills capacity exactly', () => {
    const payload = new Uint8Array(8);
    payload.fill(0xFF);
    const frame = buildFrame(payload, 16); // 8 header + 8 payload
    assert.equal(frame.length, 16);
    assert.deepEqual([...frame.subarray(8)], Array(8).fill(0xFF));
  });

  it('throws if payload exceeds capacity', () => {
    assert.throws(
      () => buildFrame(new Uint8Array(10), 16), // needs 18, only 16
      /exceeds gross capacity/
    );
  });
});

describe('parseFrame', () => {
  it('extracts the payload from a valid frame', () => {
    const payload = new Uint8Array([0xCA, 0xFE]);
    const frame = buildFrame(payload, 20);
    const recovered = parseFrame(frame);
    assert.deepEqual([...recovered], [0xCA, 0xFE]);
  });

  it('ignores trailing padding', () => {
    const payload = new Uint8Array([42]);
    const frame = buildFrame(payload, 100);
    const recovered = parseFrame(frame);
    assert.equal(recovered.length, 1);
    assert.equal(recovered[0], 42);
  });

  it('handles empty payload', () => {
    const frame = buildFrame(new Uint8Array(0), 16);
    const recovered = parseFrame(frame);
    assert.equal(recovered.length, 0);
  });

  it('throws if frame is shorter than the header', () => {
    assert.throws(() => parseFrame(new Uint8Array(7)), /too short/);
  });

  it('throws on invalid sync word', () => {
    const frame = new Uint8Array(16);
    frame[0] = 0xFF; // wrong sync
    assert.throws(() => parseFrame(frame), /invalid sync word/);
  });

  it('throws if declared length exceeds available data', () => {
    const frame = new Uint8Array(16);
    frame[0] = SYNC[0]; frame[1] = SYNC[1];
    const view = new DataView(frame.buffer);
    view.setUint32(4, 100, false); // claims 100 bytes
    assert.throws(() => parseFrame(frame), /exceeds frame/);
  });

  it('round-trips through buildFrame for arbitrary data', () => {
    const original = new Uint8Array(256);
    for (let i = 0; i < 256; i++) original[i] = i;
    const frame = buildFrame(original, 300);
    const recovered = parseFrame(frame);
    assert.deepEqual([...recovered], [...original]);
  });
});

describe('readFrameMode', () => {
  it('extracts blockSize and levels from a valid frame', () => {
    const frame = buildFrame(new Uint8Array(0), 16, { blockSize: 1, levels: 256 });
    const mode = readFrameMode(frame);
    assert.deepEqual(mode, { blockSize: 1, levels: 256 });
  });

  it('returns 16-level when flag is 0', () => {
    const frame = buildFrame(new Uint8Array(0), 16, { blockSize: 2, levels: 16 });
    const mode = readFrameMode(frame);
    assert.deepEqual(mode, { blockSize: 2, levels: 16 });
  });

  it('returns null for invalid sync word', () => {
    const frame = new Uint8Array(16);
    assert.equal(readFrameMode(frame), null);
  });

  it('returns null for frames shorter than header', () => {
    assert.equal(readFrameMode(new Uint8Array(4)), null);
  });
});

describe('sliceIntoChunks', () => {
  it('splits data into chunks of netCapacity', () => {
    const data = new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
    const chunks = sliceIntoChunks(data, 3);
    assert.equal(chunks.length, 4);
    assert.deepEqual([...chunks[0]], [1, 2, 3]);
    assert.deepEqual([...chunks[1]], [4, 5, 6]);
    assert.deepEqual([...chunks[2]], [7, 8, 9]);
    assert.deepEqual([...chunks[3]], [10]);
  });

  it('returns a single chunk when data fits', () => {
    const data = new Uint8Array([1, 2, 3]);
    const chunks = sliceIntoChunks(data, 100);
    assert.equal(chunks.length, 1);
    assert.deepEqual([...chunks[0]], [1, 2, 3]);
  });

  it('returns one empty chunk for empty data', () => {
    const chunks = sliceIntoChunks(new Uint8Array(0), 10);
    assert.equal(chunks.length, 1);
    assert.equal(chunks[0].length, 0);
  });

  it('throws if netCapacity is zero or negative', () => {
    assert.throws(() => sliceIntoChunks(new Uint8Array(1), 0));
    assert.throws(() => sliceIntoChunks(new Uint8Array(1), -1));
  });
});
