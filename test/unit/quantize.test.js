import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { quantize, dequantize, LEVELS, STEP, DEFAULT_TOLERANCE } from '../../src/core/quantize.js';

describe('quantize', () => {
  it('maps every nibble 0–15 to its expected channel value', () => {
    for (let n = 0; n < LEVELS; n++) {
      assert.equal(quantize(n), n * STEP);
    }
  });

  it('maps 0 → 0 and 15 → 255', () => {
    assert.equal(quantize(0), 0);
    assert.equal(quantize(15), 255);
  });

  it('rejects negative nibbles', () => {
    assert.throws(() => quantize(-1), RangeError);
  });

  it('rejects nibbles above 15', () => {
    assert.throws(() => quantize(16), RangeError);
  });

  it('rejects non-integer nibbles', () => {
    assert.throws(() => quantize(7.5), RangeError);
  });
});

describe('dequantize', () => {
  it('recovers every nibble from an exact channel value', () => {
    for (let n = 0; n < LEVELS; n++) {
      assert.equal(dequantize(n * STEP), n);
    }
  });

  it('recovers a nibble when value is within default tolerance', () => {
    // 51 is nibble 3. Values 43–59 should round to 51 (residual ≤ 8).
    assert.equal(dequantize(51 - DEFAULT_TOLERANCE), 3);
    assert.equal(dequantize(51 + DEFAULT_TOLERANCE), 3);
  });

  it('throws when value exceeds a strict tolerance', () => {
    // With step 17 and default tolerance 8, every value 0–255 is within
    // tolerance of some level (max distance to nearest level is 8).
    // Use a tighter tolerance to trigger rejection.
    // Value 42: nearest level is 34 (nibble 2), residual 8.
    assert.throws(() => dequantize(42, 7), /exceeds tolerance/);
    // Value 60: nearest level is 51 (nibble 3), residual 9.
    assert.throws(() => dequantize(60, 7), /exceeds tolerance/);
  });

  it('never throws with default tolerance because step/2 covers all values', () => {
    // This is a design property: DEFAULT_TOLERANCE = 8 = floor(STEP/2)
    // means every integer in [0, 255] is within tolerance of some level.
    for (let v = 0; v <= 255; v++) {
      assert.doesNotThrow(() => dequantize(v));
    }
  });

  it('handles edge values: 0 with tolerance and 255 with tolerance', () => {
    // 0 is nibble 0 (level 0). Value 8 → residual 8, within tolerance.
    assert.equal(dequantize(8), 0);
    // 255 is nibble 15 (level 255). Value 247 → residual 8, within tolerance.
    assert.equal(dequantize(247), 15);
  });

  it('allows a custom tolerance', () => {
    // Value 40: nearest level is 34 (nibble 2), residual 6.
    // Tolerance 5 rejects; tolerance 6 or above allows.
    assert.throws(() => dequantize(40, 5));
    assert.equal(dequantize(40, 6), 2);
    assert.equal(dequantize(40, 12), 2);
  });

  it('rejects values outside [0, 255]', () => {
    assert.throws(() => dequantize(-1), RangeError);
    assert.throws(() => dequantize(256), RangeError);
  });

  it('round-trips every nibble through quantize then dequantize', () => {
    for (let n = 0; n < LEVELS; n++) {
      assert.equal(dequantize(quantize(n)), n);
    }
  });
});
