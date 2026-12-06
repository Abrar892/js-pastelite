'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { generateId, isValidId, ID_LENGTH } = require('../src/id');

describe('generateId', () => {
  it('produces 8-character base62 ids', () => {
    const id = generateId();
    assert.equal(id.length, ID_LENGTH);
    assert.match(id, /^[0-9A-Za-z]{8}$/);
  });

  it('produces unique ids across many calls', () => {
    const seen = new Set();
    for (let i = 0; i < 1000; i++) seen.add(generateId());
    assert.equal(seen.size, 1000);
  });

  it('is deterministic for a fixed byte source', () => {
    const bytes = Buffer.from([0, 1, 2, 3, 4, 5, 6, 7]);
    assert.equal(generateId(bytes), generateId(bytes));
  });
});

describe('isValidId', () => {
  it('accepts a generated id', () => assert.equal(isValidId(generateId()), true));
  it('rejects wrong lengths', () => {
    assert.equal(isValidId('abc'), false);
    assert.equal(isValidId('a'.repeat(9)), false);
  });
  it('rejects non-base62 characters', () => {
    assert.equal(isValidId('ab-cd_ef'), false);
    assert.equal(isValidId('        '), false);
  });
  it('rejects non-strings', () => {
    assert.equal(isValidId(null), false);
    assert.equal(isValidId(12345678), false);
  });
});
