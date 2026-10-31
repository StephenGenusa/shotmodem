/**
 * Node.js reference decoder for shotmodem screenshots.
 *
 * Two usage modes:
 *
 * 1. Easy mode — pass the state object from modem.getState():
 *    const { payload } = await decodeScreenshot(pixels, width, state);
 *
 * 2. Manual mode — pass cols, rows, and options:
 *    const { payload } = await decodeScreenshot(pixels, width, cols, rows, opts);
 *
 * The frame header embeds the encoding mode (blockSize, levels),
 * so the decoder validates that the settings match.
 */

import { dequantize } from './core/quantize.js';
import {
  blocksToNibbles, nibblesToBytes, blocksToBytesDirect,
} from './core/packing.js';
import { HEADER_SIZE, parseFrame, readFrameMode } from './core/framing.js';
import { sha256, gzipDecompress } from './core/compression.js';
import { readBlocksFromPixels } from './core/canvas.js';
import { blockCenter } from './core/grid.js';

/**
 * Decode a single screenshot's pixel data into a chunk payload.
 *
 * @param {Uint8Array} pixelData - Raw RGBA pixel data (e.g., from PNG).
 * @param {number} imageWidth - Width of the source image in pixels.
 * @param {number | Object} colsOrState - Grid columns (number) or state object from modem.getState().
 * @param {number} [rows] - Grid rows (when colsOrState is a number).
 * @param {Object} [opts] - Options (when colsOrState is a number).
 * @param {number} [opts.blockSize=2]
 * @param {number} [opts.levels=16]
 * @param {number} [opts.tolerance=8]
 * @param {string} [opts.expectedHash]
 * @returns {Promise<{ payload: Uint8Array, frameBytes: Uint8Array, hash: string, verified: boolean | null, mode: { blockSize: number, levels: number } | null }>}
 */
export async function decodeScreenshot(pixelData, imageWidth, colsOrState, rows, opts = {}) {
  let cols, blockSize, levels, tolerance, expectedHash;

  if (typeof colsOrState === 'object' && colsOrState !== null && colsOrState.grid) {
    // State object from modem.getState()
    cols = colsOrState.grid.cols;
    rows = colsOrState.grid.rows;
    blockSize = colsOrState.blockSize;
    levels = colsOrState.levels;
    tolerance = colsOrState.tolerance ?? (levels === 256 ? 0 : 8);
    expectedHash = colsOrState.chunkHash ?? null;
  } else {
    cols = colsOrState;
    blockSize = opts.blockSize ?? 2;
    levels = opts.levels ?? 16;
    tolerance = opts.tolerance ?? (levels === 256 ? 0 : 8);
    expectedHash = opts.expectedHash ?? null;
  }

  // Read the header first, then only the blocks the declared payload occupies.
  // Anything below the frame (zero padding, or rows of a status bar when the
  // capture is taller than the grid) is never decoded or hashed.
  const read = (byteCount) => {
    const count = blocksForBytes(byteCount, levels);
    const blocks = readBlocksFromPixels(pixelData, imageWidth, cols, rows, blockSize, count);
    return blocksToFrameBytes(blocks, levels, tolerance).subarray(0, byteCount);
  };
  const header = read(HEADER_SIZE);
  const payloadLength = new DataView(header.buffer, header.byteOffset, HEADER_SIZE).getUint32(4, false);
  const frameBytes = read(HEADER_SIZE + payloadLength);

  const mode = readFrameMode(frameBytes);
  const payload = new Uint8Array(parseFrame(frameBytes));
  const hash = await sha256(frameBytes);

  let verified = null;
  if (expectedHash) {
    verified = hash === expectedHash;
  }

  return { payload, frameBytes: new Uint8Array(frameBytes), hash, verified, mode };
}

/** Number of blocks needed to carry `byteCount` bytes. */
function blocksForBytes(byteCount, levels) {
  return levels === 256 ? Math.ceil(byteCount / 3) : Math.ceil((byteCount * 2) / 3);
}

/** Convert block RGB values to bytes for the given level count. */
function blocksToFrameBytes(blocks, levels, tolerance) {
  if (levels === 256) return blocksToBytesDirect(blocks);
  const nibbleTriplets = blocks.map(([r, g, b]) => [
    dequantize(r, tolerance),
    dequantize(g, tolerance),
    dequantize(b, tolerance),
  ]);
  return nibblesToBytes(blocksToNibbles(nibbleTriplets));
}

/**
 * Autodetect the encoding mode from raw pixel data alone.
 * Tries blockSize 1, 2, 3 at 256-level, then 16-level.
 *
 * @param {Uint8Array} pixelData - Raw RGBA pixel data.
 * @param {number} imageWidth - Width of the source image in pixels.
 * @param {number} imageHeight - Height of the source image in pixels.
 * @returns {{ blockSize: number, levels: number, cols: number, rows: number } | null}
 */
export function detectMode(pixelData, imageWidth, imageHeight) {
  for (const bs of [1, 2, 3]) {
    const cols = Math.floor(imageWidth / bs);
    const rows = Math.floor(imageHeight / bs);
    if (cols < 3 || rows < 1) continue;

    // Read first 3 blocks (9 bytes covers the 8-byte header)
    const firstBytes = new Uint8Array(9);
    for (let i = 0; i < 3; i++) {
      const col = i % cols;
      const row = Math.floor(i / cols);
      const cx = col * bs + Math.floor(bs / 2);
      const cy = row * bs + Math.floor(bs / 2);
      const offset = (cy * imageWidth + cx) * 4;
      firstBytes[i * 3] = pixelData[offset];
      firstBytes[i * 3 + 1] = pixelData[offset + 1];
      firstBytes[i * 3 + 2] = pixelData[offset + 2];
    }

    // Check 256-level: sync word appears as raw byte values
    if (firstBytes[0] === 0xDA && firstBytes[1] === 0x7A) {
      const headerBlockSize = firstBytes[2];
      const headerLevels = firstBytes[3] === 1 ? 256 : 16;
      if (headerBlockSize === bs) {
        return { blockSize: bs, levels: headerLevels, cols, rows };
      }
    }
  }

  // Try 16-level: dequantize first 3 blocks, check sync
  for (const bs of [2, 3]) {
    const cols = Math.floor(imageWidth / bs);
    const rows = Math.floor(imageHeight / bs);
    if (cols < 3 || rows < 1) continue;

    try {
      const nibbles = [];
      for (let i = 0; i < 3; i++) {
        const col = i % cols;
        const row = Math.floor(i / cols);
        const cx = col * bs + Math.floor(bs / 2);
        const cy = row * bs + Math.floor(bs / 2);
        const offset = (cy * imageWidth + cx) * 4;
        nibbles.push(dequantize(pixelData[offset], 8));
        nibbles.push(dequantize(pixelData[offset + 1], 8));
        nibbles.push(dequantize(pixelData[offset + 2], 8));
      }
      // 9 nibbles → 4.5 bytes → first 4 bytes are [sync_hi, sync_lo, blockSize, flags]
      const byte0 = (nibbles[0] << 4) | nibbles[1];
      const byte1 = (nibbles[2] << 4) | nibbles[3];
      if (byte0 === 0xDA && byte1 === 0x7A) {
        const byte2 = (nibbles[4] << 4) | nibbles[5];
        const byte3 = (nibbles[6] << 4) | nibbles[7];
        if (byte2 === bs) {
          return { blockSize: bs, levels: byte3 === 1 ? 256 : 16, cols, rows };
        }
      }
    } catch {
      // dequantize threw — wrong mode, try next
    }
  }

  return null;
}

/**
 * Reassemble ordered chunk payloads into the original data.
 *
 * @param {Uint8Array[]} payloads - Ordered chunk payloads.
 * @param {Object} [opts]
 * @param {boolean} [opts.compressed=true] - Whether the stream was gzipped.
 * @param {string} [opts.expectedStreamHash] - If provided, verify the reassembled stream hash.
 * @returns {Promise<{ data: Uint8Array, streamHash: string, verified: boolean | null }>}
 */
export async function reassembleChunks(payloads, opts = {}) {
  const { compressed = true, expectedStreamHash = null } = opts;

  let totalLength = 0;
  for (const p of payloads) totalLength += p.length;
  const stream = new Uint8Array(totalLength);
  let offset = 0;
  for (const p of payloads) {
    stream.set(p, offset);
    offset += p.length;
  }

  const streamHash = await sha256(stream);
  let verified = null;
  if (expectedStreamHash) {
    verified = streamHash === expectedStreamHash;
  }

  const data = compressed ? await gzipDecompress(stream) : stream;
  return { data, streamHash, verified };
}

export { dequantize, readBlocksFromPixels, sha256, gzipDecompress, blockCenter, readFrameMode };
