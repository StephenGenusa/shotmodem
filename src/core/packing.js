/**
 * Packing: converts between byte arrays and block color triplets.
 *
 * Two modes:
 *
 * 16-level (4-bit, nibble-based):
 *   Each byte → two nibbles (high, low).
 *   Each block consumes three nibbles → one RGB color (4 bits/channel).
 *   Two blocks carry exactly 3 bytes (6 nibbles). 1.5 bytes/block.
 *
 * 256-level (8-bit, direct):
 *   Each block consumes three bytes → one RGB color (8 bits/channel).
 *   3 bytes/block. No nibble intermediary.
 */

/**
 * Split a byte array into nibbles (high nibble first).
 * @param {Uint8Array} bytes
 * @returns {Uint8Array} Nibble array (length = bytes.length × 2).
 */
export function bytesToNibbles(bytes) {
  const nibbles = new Uint8Array(bytes.length * 2);
  for (let i = 0; i < bytes.length; i++) {
    nibbles[i * 2] = (bytes[i] >> 4) & 0x0F;
    nibbles[i * 2 + 1] = bytes[i] & 0x0F;
  }
  return nibbles;
}

/**
 * Reassemble nibbles into bytes.
 * If the nibble count is odd, the trailing nibble occupies the high
 * half of the last byte (low half zero).
 * @param {Uint8Array} nibbles
 * @returns {Uint8Array} Byte array (length = ceil(nibbles.length / 2)).
 */
export function nibblesToBytes(nibbles) {
  const byteLen = Math.ceil(nibbles.length / 2);
  const bytes = new Uint8Array(byteLen);
  for (let i = 0; i < nibbles.length; i += 2) {
    const high = nibbles[i];
    const low = i + 1 < nibbles.length ? nibbles[i + 1] : 0;
    bytes[i >> 1] = (high << 4) | low;
  }
  return bytes;
}

/**
 * Group a nibble stream into RGB triplets (one per block).
 * If the nibble count isn't a multiple of 3, the trailing nibbles
 * are zero-padded to complete the last triplet.
 * @param {Uint8Array} nibbles
 * @returns {Array<[number, number, number]>} Array of [rNibble, gNibble, bNibble].
 */
export function nibblesToBlocks(nibbles) {
  const blockCount = Math.ceil(nibbles.length / 3);
  const blocks = new Array(blockCount);
  for (let i = 0; i < blockCount; i++) {
    const off = i * 3;
    blocks[i] = [
      nibbles[off] ?? 0,
      nibbles[off + 1] ?? 0,
      nibbles[off + 2] ?? 0,
    ];
  }
  return blocks;
}

/**
 * Flatten RGB triplets back into a nibble stream.
 * @param {Array<[number, number, number]>} blocks
 * @returns {Uint8Array} Nibble array (length = blocks.length × 3).
 */
export function blocksToNibbles(blocks) {
  const nibbles = new Uint8Array(blocks.length * 3);
  for (let i = 0; i < blocks.length; i++) {
    nibbles[i * 3] = blocks[i][0];
    nibbles[i * 3 + 1] = blocks[i][1];
    nibbles[i * 3 + 2] = blocks[i][2];
  }
  return nibbles;
}

// ── 256-level (8-bit direct) packing ───────────────────────────

/**
 * Pack bytes directly into RGB blocks: every 3 bytes → one [R, G, B].
 * If the byte count isn't a multiple of 3, the last block is zero-padded.
 * @param {Uint8Array} bytes
 * @returns {Array<[number, number, number]>}
 */
export function bytesToBlocksDirect(bytes) {
  const blockCount = Math.ceil(bytes.length / 3);
  const blocks = new Array(blockCount);
  for (let i = 0; i < blockCount; i++) {
    const off = i * 3;
    blocks[i] = [
      bytes[off] ?? 0,
      bytes[off + 1] ?? 0,
      bytes[off + 2] ?? 0,
    ];
  }
  return blocks;
}

/**
 * Unpack RGB blocks back to bytes: each [R, G, B] → 3 bytes.
 * @param {Array<[number, number, number]>} blocks
 * @returns {Uint8Array} Byte array (length = blocks.length × 3).
 */
export function blocksToBytesDirect(blocks) {
  const bytes = new Uint8Array(blocks.length * 3);
  for (let i = 0; i < blocks.length; i++) {
    bytes[i * 3] = blocks[i][0];
    bytes[i * 3 + 1] = blocks[i][1];
    bytes[i * 3 + 2] = blocks[i][2];
  }
  return bytes;
}

