/**
 * Typed error class for the shotmodem library.
 *
 * Every error carries a machine-readable .code so drivers
 * can branch on failure kind instead of string-matching messages.
 */

/**
 * @typedef {'NO_SUBTLE_CRYPTO' | 'NO_COMPRESSION_STREAM' | 'EMPTY_PAYLOAD'
 *   | 'VIEWPORT_CLIPPED' | 'DPR_MISMATCH' | 'NO_CANVAS' | 'HASH_MISMATCH'
 *   | 'DECODE_ERROR' | 'INVALID_FRAME' | 'NOT_LOADED' | 'CHUNK_OUT_OF_RANGE'
 * } ShotmodemErrorCode
 */

export class ShotmodemError extends Error {
  /**
   * @param {ShotmodemErrorCode} code
   * @param {string} message
   */
  constructor(code, message) {
    super(message);
    this.name = 'ShotmodemError';
    this.code = code;
  }
}
