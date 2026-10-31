import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { gzipCompress, gzipDecompress, sha256 } from '../../src/core/compression.js';

describe('gzip round-trip', () => {
  it('compresses and decompresses to the original bytes', async () => {
    const original = new TextEncoder().encode('Hello, shotmodem!');
    const compressed = await gzipCompress(original);
    const decompressed = await gzipDecompress(compressed);
    assert.deepEqual([...decompressed], [...original]);
  });

  it('produces compressed output shorter than the input for compressible data', async () => {
    // 1000 repeated bytes should compress well
    const original = new Uint8Array(1000).fill(42);
    const compressed = await gzipCompress(original);
    assert.ok(compressed.length < original.length,
      `Expected compressed (${compressed.length}) < original (${original.length})`);
  });

  it('round-trips empty data', async () => {
    const original = new Uint8Array(0);
    const compressed = await gzipCompress(original);
    const decompressed = await gzipDecompress(compressed);
    assert.equal(decompressed.length, 0);
  });

  it('round-trips binary data with all byte values', async () => {
    const original = new Uint8Array(256);
    for (let i = 0; i < 256; i++) original[i] = i;
    const compressed = await gzipCompress(original);
    const decompressed = await gzipDecompress(compressed);
    assert.deepEqual([...decompressed], [...original]);
  });
});

describe('sha256', () => {
  it('produces a 64-character lowercase hex string', async () => {
    const hash = await sha256(new Uint8Array(0));
    assert.equal(hash.length, 64);
    assert.match(hash, /^[0-9a-f]{64}$/);
  });

  it('matches the known SHA-256 of empty input', async () => {
    // SHA-256("") = e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855
    const hash = await sha256(new Uint8Array(0));
    assert.equal(hash, 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
  });

  it('matches the known SHA-256 of "abc"', async () => {
    // SHA-256("abc") = ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad
    const data = new TextEncoder().encode('abc');
    const hash = await sha256(data);
    assert.equal(hash, 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  });

  it('produces different hashes for different inputs', async () => {
    const h1 = await sha256(new Uint8Array([1]));
    const h2 = await sha256(new Uint8Array([2]));
    assert.notEqual(h1, h2);
  });
});
