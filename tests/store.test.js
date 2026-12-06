'use strict';

const { describe, it, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { PasteStore } = require('../src/store');

let dir;
let file;

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pastelite-store-'));
  file = path.join(dir, 'pastes.json');
});

afterEach(() => {
  fs.rmSync(dir, { recursive: true, force: true });
});

function newStore() {
  return new PasteStore(file).load();
}

describe('PasteStore', () => {
  it('starts empty when the file does not exist', () => {
    const store = newStore();
    assert.deepEqual(store.list(), []);
    assert.equal(store.stats().total, 0);
  });

  it('creates pastes with unique ids and persists them', () => {
    const store = newStore();
    const a = store.create({ body: 'one' });
    const b = store.create({ body: 'two' });
    assert.notEqual(a.id, b.id);
    assert.ok(fs.existsSync(file));

    const reloaded = newStore();
    assert.equal(reloaded.get(a.id).body, 'one');
    assert.equal(reloaded.get(b.id).body, 'two');
  });

  it('returns null for missing and expired pastes, and drops expired ones', () => {
    const store = newStore();
    const paste = store.create({ body: 'x', ttl: '10m' }, 1_000);
    assert.equal(store.get(paste.id, 1_000 + 599_999).body, 'x');
    assert.equal(store.get(paste.id, 1_000 + 600_000), null);
    assert.equal(store.stats(1_000 + 600_000).total, 0);
    assert.equal(fs.existsSync(file), true);
  });

  it('counts views on each read', () => {
    const store = newStore();
    const paste = store.create({ body: 'x' });
    store.get(paste.id);
    store.get(paste.id);
    assert.equal(newStore().get(paste.id).views, 3);
  });

  it('burn-after-read pastes are consumed after one read', () => {
    const store = newStore();
    const paste = store.create({ body: 'secret', burnAfterRead: true });
    const read = store.get(paste.id);
    assert.equal(read.body, 'secret');
    assert.equal(store.consumeBurn(read), true);
    assert.equal(store.get(paste.id), null);
  });

  it('consumeBurn is a no-op for normal pastes', () => {
    const store = newStore();
    const paste = store.create({ body: 'x' });
    assert.equal(store.consumeBurn(paste), false);
    assert.equal(store.get(paste.id).body, 'x');
  });

  it('lists only public pastes, newest first, with search and language filters', () => {
    const store = newStore();
    store.create({ body: 'alpha one', title: 'A', language: 'js' }, 1000);
    store.create({ body: 'beta two', title: 'B', language: 'python' }, 2000);
    store.create({ body: 'hidden', title: 'C', visibility: 'unlisted' }, 3000);

    const all = store.list();
    assert.equal(all.length, 2);
    assert.equal(all[0].title, 'B'); // newest first
    assert.equal('body' in all[0], false); // list view hides bodies

    assert.equal(store.list({ query: 'alpha' }).length, 1);
    assert.equal(store.list({ language: 'python' }).length, 1);
    assert.equal(store.list({ query: 'hidden' }).length, 0); // unlisted never listed
    assert.equal(store.list({ limit: 1 }).length, 1);
  });

  it('deletes pastes and reports whether one existed', () => {
    const store = newStore();
    const paste = store.create({ body: 'x' });
    assert.equal(store.delete(paste.id), true);
    assert.equal(store.delete(paste.id), false);
    assert.equal(store.get(paste.id), null);
  });

  it('sweep removes only expired pastes and reports the count', () => {
    const store = newStore();
    store.create({ body: 'old', ttl: '10m' }, 1_000);
    store.create({ body: 'new' }, 1_000);
    assert.equal(store.sweep(1_000 + 600_000), 1);
    assert.equal(store.stats(1_000 + 600_000).total, 1);
    assert.equal(store.sweep(1_000 + 600_000), 0);
  });

  it('stats counts visibility, burn flags, bytes and languages', () => {
    const store = newStore();
    store.create({ body: 'abc', language: 'js' });
    store.create({ body: 'de', language: 'js', burnAfterRead: true });
    store.create({ body: 'f', language: 'python', visibility: 'unlisted' });
    const stats = store.stats();
    assert.equal(stats.total, 3);
    assert.equal(stats.public, 2);
    assert.equal(stats.unlisted, 1);
    assert.equal(stats.burnAfterRead, 1);
    assert.equal(stats.bytes, 6);
    assert.deepEqual(stats.languages, { js: 2, python: 1 });
  });

  it('refuses to operate before load()', () => {
    const store = new PasteStore(file);
    assert.throws(() => store.create({ body: 'x' }), /not loaded/);
  });
});
