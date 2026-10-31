import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { fitGrid, blockOrigin, blockCenter, DEFAULT_BLOCK_SIZE } from '../../src/core/grid.js';

describe('fitGrid', () => {
  it('computes the reference grid (1500×694 viewport, block size 2)', () => {
    const g = fitGrid(1500, 694, 2);
    assert.equal(g.cols, 750);
    assert.equal(g.rows, 347);
    assert.equal(g.totalBlocks, 750 * 347);
  });

  it('drops fractional blocks', () => {
    const g = fitGrid(5, 5, 2);
    // 5/2 = 2.5 → 2 cols, 2 rows
    assert.equal(g.cols, 2);
    assert.equal(g.rows, 2);
  });

  it('handles block size 3', () => {
    const g = fitGrid(9, 9, 3);
    assert.equal(g.cols, 3);
    assert.equal(g.rows, 3);
    assert.equal(g.totalBlocks, 9);
  });

  it('returns 0 cols/rows when viewport is smaller than one block', () => {
    const g = fitGrid(1, 1, 2);
    assert.equal(g.cols, 0);
    assert.equal(g.rows, 0);
    assert.equal(g.totalBlocks, 0);
  });

  it('uses DEFAULT_BLOCK_SIZE when no block size given', () => {
    const g = fitGrid(100, 100);
    assert.equal(g.cols, 100 / DEFAULT_BLOCK_SIZE);
  });

  it('rejects non-positive block size', () => {
    assert.throws(() => fitGrid(100, 100, 0), RangeError);
    assert.throws(() => fitGrid(100, 100, -1), RangeError);
  });

  it('rejects fractional block size', () => {
    assert.throws(() => fitGrid(100, 100, 1.5), RangeError);
  });
});

describe('blockOrigin', () => {
  it('returns pixel coords for a 2×2 block', () => {
    assert.deepEqual(blockOrigin(0, 0, 2), { x: 0, y: 0 });
    assert.deepEqual(blockOrigin(3, 5, 2), { x: 6, y: 10 });
  });

  it('returns pixel coords for a 3×3 block', () => {
    assert.deepEqual(blockOrigin(2, 1, 3), { x: 6, y: 3 });
  });
});

describe('blockCenter', () => {
  it('returns the center pixel for a 2×2 block', () => {
    // 2×2 block at (0,0): pixels (0,0)–(1,1), center = floor(2/2) = 1 offset → (1,1)
    assert.deepEqual(blockCenter(0, 0, 2), { x: 1, y: 1 });
    assert.deepEqual(blockCenter(1, 0, 2), { x: 3, y: 1 });
  });

  it('returns the true center for a 3×3 block', () => {
    // 3×3 block at (0,0): pixels (0,0)–(2,2), center = (1,1)
    assert.deepEqual(blockCenter(0, 0, 3), { x: 1, y: 1 });
    assert.deepEqual(blockCenter(1, 1, 3), { x: 4, y: 4 });
  });
});
