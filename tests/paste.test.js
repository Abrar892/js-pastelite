'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const {
  MAX_BODY_BYTES,
  parseTtl,
  validatePasteInput,
  createPaste,
  isExpired,
  publicView,
  matchesQuery,
} = require('../src/paste');

describe('parseTtl', () => {
  it('defaults to never', () => {
    assert.equal(parseTtl(undefined), 'never');
    assert.equal(parseTtl(''), 'never');
  });
  it('accepts every documented value', () => {
    for (const ttl of ['10m', '1h', '1d', '7d', '30d', 'never']) {
      assert.equal(parseTtl(ttl), ttl);
    }
  });
  it('rejects unknown values', () => {
    assert.throws(() => parseTtl('2w'), /invalid ttl/);
    assert.throws(() => parseTtl('0'), /invalid ttl/);
  });
});

describe('validatePasteInput', () => {
  it('accepts a minimal valid paste', () => {
    assert.deepEqual(validatePasteInput({ body: 'hello' }), []);
  });
  it('accepts a fully specified paste', () => {
    assert.deepEqual(validatePasteInput({
      body: 'x', title: 't', language: 'js', visibility: 'unlisted',
      ttl: '1h', burnAfterRead: true,
    }), []);
  });
  it('rejects missing or empty bodies', () => {
    assert.ok(validatePasteInput({}).length > 0);
    assert.ok(validatePasteInput({ body: '' }).length > 0);
    assert.ok(validatePasteInput({ body: 42 }).length > 0);
    assert.ok(validatePasteInput(null).length > 0);
  });
  it('rejects oversized bodies', () => {
    assert.ok(validatePasteInput({ body: 'x'.repeat(MAX_BODY_BYTES + 1) }).length > 0);
  });
  it('rejects overlong titles and bad languages', () => {
    assert.ok(validatePasteInput({ body: 'x', title: 't'.repeat(121) }).length > 0);
    assert.ok(validatePasteInput({ body: 'x', language: 'c++!' }).length > 0);
    assert.ok(validatePasteInput({ body: 'x', language: 'c++' }).length === 0);
  });
  it('rejects bad visibility, ttl and burnAfterRead', () => {
    assert.ok(validatePasteInput({ body: 'x', visibility: 'secret' }).length > 0);
    assert.ok(validatePasteInput({ body: 'x', ttl: 'forever' }).length > 0);
    assert.ok(validatePasteInput({ body: 'x', burnAfterRead: 'yes' }).length > 0);
  });
});

describe('createPaste / isExpired', () => {
  it('sets expiresAt from the TTL', () => {
    const paste = createPaste({ body: 'x', ttl: '1h' }, 'Ab3dEf9k', 1_000_000);
    assert.equal(paste.expiresAt, 1_000_000 + 3_600_000);
    assert.equal(paste.views, 0);
    assert.equal(paste.burned, false);
  });
  it('never-expiring pastes have a null expiresAt', () => {
    assert.equal(createPaste({ body: 'x' }, 'Ab3dEf9k', 0).expiresAt, null);
  });
  it('isExpired respects the boundary', () => {
    const paste = createPaste({ body: 'x', ttl: '10m' }, 'Ab3dEf9k', 1_000);
    assert.equal(isExpired(paste, 1_000 + 600_000 - 1), false);
    assert.equal(isExpired(paste, 1_000 + 600_000), true);
    assert.equal(isExpired(createPaste({ body: 'x' }, 'Ab3dEf9k', 0), 10 ** 12), false);
  });
  it('defaults title, language and visibility', () => {
    const paste = createPaste({ body: 'x' }, 'Ab3dEf9k', 0);
    assert.equal(paste.title, '');
    assert.equal(paste.language, 'text');
    assert.equal(paste.visibility, 'public');
  });
});

describe('publicView', () => {
  it('strips the body and adds a size', () => {
    const paste = createPaste({ body: 'hello' }, 'Ab3dEf9k', 0);
    const view = publicView(paste);
    assert.equal('body' in view, false);
    assert.equal(view.sizeBytes, 5);
  });
});

describe('matchesQuery', () => {
  const paste = createPaste({ body: 'const answer = 42;', title: 'Meaning', language: 'js' }, 'Ab3dEf9k', 0);
  it('matches all words across title and body', () => {
    assert.equal(matchesQuery(paste, 'meaning 42'), true);
    assert.equal(matchesQuery(paste, 'meaning 43'), false);
  });
  it('is case-insensitive and language-aware', () => {
    assert.equal(matchesQuery(paste, 'MEANING'), true);
    assert.equal(matchesQuery(paste, undefined, 'js'), true);
    assert.equal(matchesQuery(paste, undefined, 'python'), false);
  });
});
