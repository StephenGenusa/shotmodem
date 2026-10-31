/**
 * Codec: the full encode/decode pipeline.
 *
 * Two modes:
 *
 * 16-level (default):
 *   Encode: bytes → gzip → slice → frame → nibbles → quantize (×17) → blocks
 *   Decode: blocks → dequantize (/17) → nibbles → bytes → parseFrame → gunzip
 *
 * 256-level (lossless):
 *   Encode: bytes → gzip → slice → frame → pack 3 bytes per block → blocks
 *   Decode: blocks → unpack 3 bytes per block → parseFrame → gunzip
 *   No quantization step — channel values ARE the byte values.
 */

import { quantize, dequantize } from './quantize.js';
import {
  bytesToNibbles, nibblesToBytes, nibblesToBlocks, blocksToNibbles,
  bytesToBlocksDirect, blocksToBytesDirect,
} from './packing.js';
import { HEADER_SIZE, chunkCapacity, grossCapacity, buildFrame, parseFrame, frameContent, sliceIntoChunks } from './framing.js';
import { fitGrid } from './grid.js';
import { gzipCompress, gzipDecompress, sha256 } from './compression.js';

/** Bytes each block carries at a given level count. */
function bytesPerBlock(levels) {
  return levels === 256 ? 3 : 1.5;
}

/**
 * Encode framed bytes into block RGB values.
 * @param {Uint8Array} frame
 * @param {number} levels - 16 or 256.
 * @returns {Array<[number, number, number]>}
 */
function encodeFrameToBlocks(frame, levels) {
  if (levels === 256) {
    return bytesToBlocksDirect(frame);
  }
  const nibbles = bytesToNibbles(frame);
  const triplets = nibblesToBlocks(nibbles);
  return triplets.map(([r, g, b]) => [quantize(r), quantize(g), quantize(b)]);
}

/**
 * Decode block RGB values back to framed bytes.
 * @param {Array<[number, number, number]>} blocks
 * @param {number} levels - 16 or 256.
 * @param {number} tolerance - For 16-level dequantization.
 * @returns {Uint8Array}
 */
function decodeBlocksToFrame(blocks, levels, tolerance) {
  if (levels === 256) {
    return blocksToBytesDirect(blocks);
  }
  const triplets = blocks.map(([r, g, b]) => [
    dequantize(r, tolerance),
    dequantize(g, tolerance),
    dequantize(b, tolerance),
  ]);
  const nibbles = blocksToNibbles(triplets);
  return nibblesToBytes(nibbles);
}

/**
 * Prepare a full transmission: compress, slice, frame, encode to blocks.
 *
 * @param {Uint8Array} data - Raw bytes to transmit.
 * @param {number} cols - Grid columns (blocks).
 * @param {number} rows - Grid rows (blocks).
 * @param {Object} [opts]
 * @param {boolean} [opts.compress=true] - Whether to gzip the data.
 * @param {number} [opts.levels=16] - Quantization levels: 16 (4-bit) or 256 (8-bit lossless).
 * @param {number} [opts.blockSize=2] - Pixels per block side (embedded in frame header for autodetect).
 * @returns {Promise<TransmissionPlan>}
 */
export async function prepareTransmission(data, cols, rows, opts = {}) {
  const { compress = true, levels = 16, blockSize = 2 } = opts;
  const bpb = bytesPerBlock(levels);

  const totalBytes = data.length;
  const stream = compress ? await gzipCompress(data) : data;
  const compressedBytes = stream.length;
  const streamHash = await sha256(stream);

  const gross = grossCapacity(cols, rows, bpb);
  const netCap = Math.max(0, gross - HEADER_SIZE);
  const payloadSlices = sliceIntoChunks(stream, netCap);

  const chunks = [];
  for (let i = 0; i < payloadSlices.length; i++) {
    const payload = payloadSlices[i];
    const frame = buildFrame(payload, gross, { blockSize, levels });
    const hash = await sha256(frameContent(frame));
    const blocks = encodeFrameToBlocks(frame, levels);
    chunks.push({
      index: i,
      blocks,
      hash,
      payloadBytes: payload.length,
    });
  }

  return {
    chunks,
    streamHash,
    totalBytes,
    compressedBytes,
    grid: { cols, rows },
    levels,
    blockSize,
  };
}

/**
 * Decode one chunk's blocks back to framed bytes.
 *
 * @param {Array<[number, number, number]>} blocks - RGB channel values from canvas.
 * @param {number | Object} [toleranceOrOpts=8] - Tolerance (number, for 16-level backward compat)
 *   or options object { levels?: number, tolerance?: number }.
 * @returns {{ frameBytes: Uint8Array, payload: Uint8Array }} frameBytes is header + payload
 *   (padding stripped), i.e. exactly the bytes the chunk hash covers.
 */
export function decodeChunkBlocks(blocks, toleranceOrOpts = 8) {
  let levels = 16;
  let tolerance = 8;

  if (typeof toleranceOrOpts === 'object' && toleranceOrOpts !== null) {
    levels = toleranceOrOpts.levels ?? 16;
    tolerance = toleranceOrOpts.tolerance ?? (levels === 256 ? 0 : 8);
  } else {
    tolerance = toleranceOrOpts;
  }

  const frameBytes = frameContent(decodeBlocksToFrame(blocks, levels, tolerance));
  const payload = parseFrame(frameBytes);
  return {
    frameBytes: new Uint8Array(frameBytes),
    payload: new Uint8Array(payload),
  };
}

/**
 * Reassemble decoded chunk payloads into the original data.
 *
 * @param {Uint8Array[]} payloads - Ordered chunk payloads.
 * @param {Object} [opts]
 * @param {boolean} [opts.compressed=true] - Whether the stream is gzipped.
 * @returns {Promise<Uint8Array>}
 */
export async function reassemble(payloads, opts = {}) {
  const { compressed = true } = opts;

  let totalLength = 0;
  for (const p of payloads) totalLength += p.length;
  const stream = new Uint8Array(totalLength);
  let offset = 0;
  for (const p of payloads) {
    stream.set(p, offset);
    offset += p.length;
  }

  return compressed ? gzipDecompress(stream) : stream;
}

/**
 * Verify a chunk's SHA-256 hash matches its framed bytes.
 *
 * @param {Uint8Array} frameBytes
 * @param {string} expectedHash
 * @returns {Promise<boolean>}
 */
export async function verifyChunkHash(frameBytes, expectedHash) {
  const actualHash = await sha256(frameBytes);
  return actualHash === expectedHash;
}

/**
 * Verify the reassembled stream's SHA-256 hash.
 *
 * @param {Uint8Array[]} payloads - Ordered chunk payloads.
 * @param {string} expectedStreamHash
 * @returns {Promise<boolean>}
 */
export async function verifyStreamHash(payloads, expectedStreamHash) {
  let totalLength = 0;
  for (const p of payloads) totalLength += p.length;
  const stream = new Uint8Array(totalLength);
  let offset = 0;
  for (const p of payloads) {
    stream.set(p, offset);
    offset += p.length;
  }
  const actualHash = await sha256(stream);
  return actualHash === expectedStreamHash;
}
