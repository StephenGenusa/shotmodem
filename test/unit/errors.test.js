import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { ShotmodemError } from '../../src/core/errors.js';

describe('ShotmodemError', () => {
  it('is an instance of Error', () => {
    const err = new ShotmodemError('NO_CANVAS', 'no canvas');
    assert.ok(err instanceof Error);
    assert.ok(err instanceof ShotmodemError);
  });

  it('carries a .code and .message', () => {
    const err = new ShotmodemError('DPR_MISMATCH', 'DPR is 2, expected 1');
    assert.equal(err.code, 'DPR_MISMATCH');
    assert.equal(err.message, 'DPR is 2, expected 1');
  });

  it('has .name set to ShotmodemError', () => {
    const err = new ShotmodemError('EMPTY_PAYLOAD', 'empty');
    assert.equal(err.name, 'ShotmodemError');
  });

  it('includes a stack trace', () => {
    const err = new ShotmodemError('HASH_MISMATCH', 'bad hash');
    assert.ok(typeof err.stack === 'string');
    assert.ok(err.stack.length > 0);
  });
});
