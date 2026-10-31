/**
 * Framing: wraps data chunks with a self-describing header
 * and zero-pads to fill the grid capacity.
 *
 * Wire format of one chunk:
 *   [2 bytes: sync word 0xDA 0x7A]
 *   [1 byte:  blockSize]
 *   [1 byte:  flags — bit 0: 0=16-level, 1=256-level]
 *   [4 bytes: payload length, big-endian uint32]
 *   [payload bytes]
 *   [zero padding to fill remaining capacity]
 *
 * The sync word lets the decoder autodetect the encoding mode
 * from pixel data alone. The length prefix lets the decoder
 * know where real data ends in the final (ragged) chunk.
 */

/** Size of the frame header in bytes. */
export const HEADER_SIZE = 8;

/** Sync word identifying a shotmodem frame. */
export const SYNC = [0xDA, 0x7A];

/**
 * Compute how many data bytes one grid of blocks can carry.
 *
 * @param {number} cols - Block columns in the grid.
 * @param {number} rows - Block rows in the grid.
 * @param {number} [bytesPerBlock=1.5] - Bytes per block: 1.5 for 16-level, 3 for 256-level.
 * @returns {number} Net payload capacity in bytes (always >= 0).
 */
export function chunkCapacity(cols, rows, bytesPerBlock = 1.5) {
  const totalBlocks = cols * rows;
  const grossBytes = Math.floor(totalBlocks * bytesPerBlock);
  return Math.max(0, grossBytes - HEADER_SIZE);
}

/**
 * Compute gross byte capacity (header + payload + padding).
 *
 * @param {number} cols
 * @param {number} rows
 * @param {number} [bytesPerBlock=1.5]
 * @returns {number}
 */
export function grossCapacity(cols, rows, bytesPerBlock = 1.5) {
  return Math.floor(cols * rows * bytesPerBlock);
}

/**
 * Compute the total number of nibbles a grid of blocks can hold.
 * Each block holds 3 nibbles (one per RGB channel).
 *
 * @param {number} cols - Block columns.
 * @param {number} rows - Block rows.
 * @returns {number} Total nibble capacity.
 */
export function gridNibbleCapacity(cols, rows) {
  return cols * rows * 3;
}

/**
 * Build a framed chunk: sync + mode + length + payload + padding.
 *
 * @param {Uint8Array} payload - The data for this chunk.
 * @param {number} grossCapacity - Total bytes the frame can hold.
 * @param {{ blockSize?: number, levels?: number }} [mode] - Encoding mode to embed.
 * @returns {Uint8Array} Framed chunk of exactly grossCapacity bytes.
 */
export function buildFrame(payload, grossCapacity, mode = {}) {
  if (payload.length + HEADER_SIZE > grossCapacity) {
    throw new Error(
      `buildFrame: payload (${payload.length} bytes) + header (${HEADER_SIZE}) exceeds gross capacity (${grossCapacity})`
    );
  }
  const frame = new Uint8Array(grossCapacity); // zero-filled
  // Sync word
  frame[0] = SYNC[0];
  frame[1] = SYNC[1];
  // Mode
  frame[2] = mode.blockSize || 2;
  frame[3] = mode.levels === 256 ? 1 : 0;
  // Payload length as big-endian uint32
  const view = new DataView(frame.buffer, frame.byteOffset, frame.byteLength);
  view.setUint32(4, payload.length, false);
  // Payload
  frame.set(payload, HEADER_SIZE);
  return frame;
}

/**
 * Parse a framed chunk: validate sync, extract payload.
 *
 * @param {Uint8Array} frame - The full framed chunk.
 * @returns {Uint8Array} The payload (a view into the original buffer).
 */
export function parseFrame(frame) {
  if (frame.length < HEADER_SIZE) {
    throw new Error(
      `parseFrame: frame too short (${frame.length} bytes, need at least ${HEADER_SIZE})`
    );
  }
  if (frame[0] !== SYNC[0] || frame[1] !== SYNC[1]) {
    throw new Error(
      `parseFrame: invalid sync word (got 0x${frame[0].toString(16)}${frame[1].toString(16)}, expected 0xDA7A)`
    );
  }
  const view = new DataView(frame.buffer, frame.byteOffset, frame.byteLength);
  const payloadLength = view.getUint32(4, false);
  if (HEADER_SIZE + payloadLength > frame.length) {
    throw new Error(
      `parseFrame: declared payload length ${payloadLength} exceeds frame (${frame.length} - ${HEADER_SIZE} = ${frame.length - HEADER_SIZE} available)`
    );
  }
  return frame.subarray(HEADER_SIZE, HEADER_SIZE + payloadLength);
}

/**
 * The meaningful bytes of a frame: header + declared payload, without the
 * zero padding. Chunk hashes cover exactly these bytes, so they do not depend
 * on how many grid rows a decoder happened to read.
 *
 * @param {Uint8Array} frame - A framed chunk (padding optional).
 * @returns {Uint8Array} A view of the first HEADER_SIZE + payloadLength bytes.
 */
export function frameContent(frame) {
  const payload = parseFrame(frame);
  return frame.subarray(0, HEADER_SIZE + payload.length);
}

/**
 * Read the encoding mode from a frame header without parsing the payload.
 * Returns null if the frame doesn't have a valid sync word.
 *
 * @param {Uint8Array} frame
 * @returns {{ blockSize: number, levels: number } | null}
 */
export function readFrameMode(frame) {
  if (frame.length < HEADER_SIZE) return null;
  if (frame[0] !== SYNC[0] || frame[1] !== SYNC[1]) return null;
  return {
    blockSize: frame[2],
    levels: frame[3] === 1 ? 256 : 16,
  };
}

/**
 * Slice a compressed stream into chunks sized for the grid.
 *
 * @param {Uint8Array} data - The full (typically gzipped) byte stream.
 * @param {number} netCapacity - Payload bytes per chunk (from chunkCapacity).
 * @returns {Uint8Array[]} Array of payload slices (not yet framed).
 */
export function sliceIntoChunks(data, netCapacity) {
  if (netCapacity <= 0) {
    throw new Error(`sliceIntoChunks: netCapacity must be positive, got ${netCapacity}`);
  }
  const chunks = [];
  for (let offset = 0; offset < data.length; offset += netCapacity) {
    chunks.push(data.subarray(offset, Math.min(offset + netCapacity, data.length)));
  }
  if (chunks.length === 0) {
    chunks.push(new Uint8Array(0));
  }
  return chunks;
}
