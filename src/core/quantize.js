/**
 * Quantization: maps between 4-bit nibbles (0–15) and channel values (0–255).
 *
 * 16 levels per channel, spaced 17 apart: 0, 17, 34, 51 … 255.
 * This spacing aligns with JPEG 4:2:0 chroma subsampling boundaries
 * and provides ±8 tolerance against lossy recompression.
 */

/** Number of discrete quantization levels per channel. */
export const LEVELS = 16;

/** Step between adjacent levels. */
export const STEP = 17;

/** Default tolerance for dequantization (half the step, rounded down). */
export const DEFAULT_TOLERANCE = 8;

/**
 * Encode a nibble (0–15) to a channel value (0–255).
 * @param {number} nibble - Integer in [0, 15].
 * @returns {number} Channel value: nibble × 17.
 */
export function quantize(nibble) {
  if ((nibble | 0) !== nibble || nibble < 0 || nibble > 15) {
    throw new RangeError(`quantize: nibble must be an integer in [0, 15], got ${nibble}`);
  }
  return nibble * STEP;
}

/**
 * Decode a channel value back to a nibble, with configurable tolerance.
 *
 * Rounds to the nearest quantization level, then checks that the
 * residual is within tolerance. Returns the nibble on success.
 *
 * @param {number} value - Channel value in [0, 255].
 * @param {number} [tolerance=DEFAULT_TOLERANCE] - Maximum allowed distance from the nearest level.
 * @returns {number} Nibble in [0, 15].
 */
export function dequantize(value, tolerance = DEFAULT_TOLERANCE) {
  if (value < 0 || value > 255) {
    throw new RangeError(`dequantize: value must be in [0, 255], got ${value}`);
  }
  const nibble = Math.round(value / STEP);
  const reconstructed = nibble * STEP;
  const residual = Math.abs(value - reconstructed);
  if (residual > tolerance) {
    throw new Error(
      `dequantize: value ${value} is ${residual} away from nearest level ${reconstructed} (nibble ${nibble}), exceeds tolerance ${tolerance}`
    );
  }
  return nibble;
}
