import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  chunkCapacity,
  buildFrame,
  parseFrame,
  sliceIntoChunks,
} from '../../src/core/framing.js';

describe('chunkCapacity with 256-level mode (3 bytes/block)', () => {
  it('returns double the 16-level capacity for the reference grid', () => {
    // 16-level: floor(750*347 * 1.5) - 8 = 390367
    // 256-level: 750*347 * 3 - 8 = 780742
    const cap16 = chunkCapacity(750, 347);
    const cap256 = chunkCapacity(750, 347, 3);
    assert.equal(cap256, 750 * 347 * 3 - 8);
    assert.ok(Math.abs(cap256 / cap16 - 2) < 0.01);
  });

  it('returns correct capacity for a small grid', () => {
    // 4 × 1 = 4 blocks → gross = 12 → net = 12 - 8 = 4
    assert.equal(chunkCapacity(4, 1, 3), 4);
  });

  it('returns 0 when grid is too small for a header', () => {
    // 1 block → gross = 3, less than header (8)
    assert.equal(chunkCapacity(1, 1, 3), 0);
    // 2 blocks → gross = 6 < 8
    assert.equal(chunkCapacity(2, 1, 3), 0);
  });

  it('defaults to 1.5 bytes/block (16-level mode) when not specified', () => {
    // 6 blocks → gross = 9 → net = 1
    assert.equal(chunkCapacity(6, 1), 1);
    // 8 blocks → gross = 12 → net = 4
    assert.equal(chunkCapacity(8, 1), 4);
  });
});

describe('buildFrame + parseFrame round-trip at 256-level gross capacity', () => {
  it('frames and parses correctly with 3 bytes/block gross capacity', () => {
    // 10 blocks × 3 bytes/block = 30 gross bytes
    const grossCapacity = 30;
    const payload = new Uint8Array(22); // 30 - 8 header = 22 net
    for (let i = 0; i < 22; i++) payload[i] = i + 100;

    const frame = buildFrame(payload, grossCapacity);
    assert.equal(frame.length, 30);

    const recovered = parseFrame(frame);
    assert.deepEqual([...recovered], [...payload]);
  });
});

describe('sliceIntoChunks at 256-level capacity', () => {
  it('slices correctly for the larger net capacity', () => {
    // 4 blocks at 3 bytes/block → gross 12, net 4
    const data = new Uint8Array(10);
    for (let i = 0; i < 10; i++) data[i] = i;
    const chunks = sliceIntoChunks(data, 4);
    assert.equal(chunks.length, 3); // 4, 4, 2
    assert.deepEqual([...chunks[0]], [0, 1, 2, 3]);
    assert.deepEqual([...chunks[2]], [8, 9]);
  });
});
