/**
 * Grid layout: computes block grid dimensions from viewport/canvas size.
 *
 * Each block is blockSize × blockSize pixels (default 2×2).
 * The grid fills the available area; fractional blocks are dropped.
 */

/** Default block size in pixels. */
export const DEFAULT_BLOCK_SIZE = 2;

/**
 * Compute grid dimensions and capacity for a given pixel area.
 *
 * @param {number} widthPx - Available width in CSS pixels.
 * @param {number} heightPx - Available height in CSS pixels.
 * @param {number} [blockSize=DEFAULT_BLOCK_SIZE] - Pixels per block side.
 * @returns {{ cols: number, rows: number, totalBlocks: number }}
 */
export function fitGrid(widthPx, heightPx, blockSize = DEFAULT_BLOCK_SIZE) {
  if (blockSize < 1 || (blockSize | 0) !== blockSize) {
    throw new RangeError(`fitGrid: blockSize must be a positive integer, got ${blockSize}`);
  }
  const cols = Math.floor(widthPx / blockSize);
  const rows = Math.floor(heightPx / blockSize);
  const totalBlocks = cols * rows;
  return { cols, rows, totalBlocks };
}

/**
 * Compute the pixel coordinates of a block's top-left corner.
 *
 * @param {number} col - Block column (0-based).
 * @param {number} row - Block row (0-based).
 * @param {number} [blockSize=DEFAULT_BLOCK_SIZE]
 * @returns {{ x: number, y: number }}
 */
export function blockOrigin(col, row, blockSize = DEFAULT_BLOCK_SIZE) {
  return { x: col * blockSize, y: row * blockSize };
}

/**
 * Compute the pixel coordinates of a block's center.
 * For a 2×2 block at (0,0), the center is (1, 1) — integer, no sub-pixel.
 * For a 3×3 block at (0,0), the center is (1, 1) — true center.
 *
 * @param {number} col - Block column (0-based).
 * @param {number} row - Block row (0-based).
 * @param {number} [blockSize=DEFAULT_BLOCK_SIZE]
 * @returns {{ x: number, y: number }}
 */
export function blockCenter(col, row, blockSize = DEFAULT_BLOCK_SIZE) {
  const origin = blockOrigin(col, row, blockSize);
  const offset = Math.floor(blockSize / 2);
  return { x: origin.x + offset, y: origin.y + offset };
}
