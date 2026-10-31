/**
 * Canvas painting and reading: draws encoded blocks onto a canvas
 * and reads them back from pixel data.
 *
 * Each block is a blockSize × blockSize rectangle of a single flat color.
 * The sampling point for reading is the block center.
 */

import { quantize, dequantize } from './quantize.js';
import { blockOrigin, blockCenter } from './grid.js';

/**
 * Paint a single encoded chunk's blocks onto a canvas 2D context.
 *
 * @param {CanvasRenderingContext2D} ctx - The canvas context to paint on.
 * @param {Array<[number, number, number]>} blocks - Quantized RGB values per block.
 * @param {number} cols - Grid columns.
 * @param {number} rows - Grid rows.
 * @param {number} [blockSize=2] - Pixels per block side.
 */
export function paintBlocks(ctx, blocks, cols, rows, blockSize = 2) {
  // Clear the canvas first
  ctx.clearRect(0, 0, cols * blockSize, rows * blockSize);

  for (let i = 0; i < blocks.length; i++) {
    const col = i % cols;
    const row = Math.floor(i / cols);
    const [r, g, b] = blocks[i];
    const { x, y } = blockOrigin(col, row, blockSize);
    ctx.fillStyle = `rgb(${r},${g},${b})`;
    ctx.fillRect(x, y, blockSize, blockSize);
  }
}

/**
 * Alternative: paint a chunk using putImageData for maximum fidelity.
 * This bypasses the 2D context's color space handling and writes
 * exact byte values to the backing store.
 *
 * @param {CanvasRenderingContext2D} ctx
 * @param {Array<[number, number, number]>} blocks - RGB values per block.
 * @param {number} cols
 * @param {number} rows
 * @param {number} [blockSize=2]
 */
export function paintBlocksDirect(ctx, blocks, cols, rows, blockSize = 2) {
  const width = cols * blockSize;
  const height = rows * blockSize;
  const imageData = ctx.createImageData(width, height);
  const data = imageData.data;

  for (let i = 0; i < blocks.length; i++) {
    const col = i % cols;
    const row = Math.floor(i / cols);
    const [r, g, b] = blocks[i];
    const x0 = col * blockSize;
    const y0 = row * blockSize;

    for (let dy = 0; dy < blockSize; dy++) {
      for (let dx = 0; dx < blockSize; dx++) {
        const px = (y0 + dy) * width + (x0 + dx);
        const offset = px * 4;
        data[offset] = r;
        data[offset + 1] = g;
        data[offset + 2] = b;
        data[offset + 3] = 255;
      }
    }
  }

  ctx.putImageData(imageData, 0, 0);
}

/**
 * Read blocks from canvas pixel data by sampling each block's center pixel.
 *
 * @param {CanvasRenderingContext2D} ctx
 * @param {number} cols
 * @param {number} rows
 * @param {number} [blockSize=2]
 * @returns {Array<[number, number, number]>} Raw RGB values from the canvas.
 */
export function readBlocks(ctx, cols, rows, blockSize = 2) {
  const width = cols * blockSize;
  const height = rows * blockSize;
  const imageData = ctx.getImageData(0, 0, width, height);
  const data = imageData.data;
  const blocks = new Array(cols * rows);

  for (let i = 0; i < blocks.length; i++) {
    const col = i % cols;
    const row = Math.floor(i / cols);
    const { x, y } = blockCenter(col, row, blockSize);
    const offset = (y * width + x) * 4;
    blocks[i] = [data[offset], data[offset + 1], data[offset + 2]];
  }

  return blocks;
}

/**
 * Read blocks from raw RGBA pixel data (e.g., from a screenshot).
 * This is the decoder path for screenshots taken outside the browser.
 *
 * @param {Uint8Array | Uint8ClampedArray} pixelData - RGBA pixel data.
 * @param {number} imageWidth - Width of the image in pixels.
 * @param {number} cols - Expected grid columns.
 * @param {number} rows - Expected grid rows.
 * @param {number} [blockSize=2]
 * @param {number} [count=cols*rows] - Read only the first `count` blocks (row-major).
 * @returns {Array<[number, number, number]>} Raw RGB values.
 */
export function readBlocksFromPixels(pixelData, imageWidth, cols, rows, blockSize = 2, count = cols * rows) {
  const blocks = new Array(Math.min(count, cols * rows));

  for (let i = 0; i < blocks.length; i++) {
    const col = i % cols;
    const row = Math.floor(i / cols);
    const { x, y } = blockCenter(col, row, blockSize);
    const offset = (y * imageWidth + x) * 4;
    blocks[i] = [pixelData[offset], pixelData[offset + 1], pixelData[offset + 2]];
  }

  return blocks;
}
