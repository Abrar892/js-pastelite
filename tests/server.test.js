'use strict';

const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { PasteStore } = require('../src/store');
const { createServer } = require('../src/server');

let dir;
let server;
let base;

before(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pastelite-server-'));
  const store = new PasteStore(path.join(dir, 'pastes.json')).load();
  server = createServer({ store, sweepIntervalMs: 0 });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  // closeAllConnections first: fetch() keeps sockets alive, and plain
  // server.close() waits for them to drain on their own.
  server.closeAllConnections();
  await new Promise((resolve) => server.close(resolve));
  fs.rmSync(dir, { recursive: true, force: true });
});

async function req(pathname, options = {}) {
  const res = await fetch(`${base}${pathname}`, options);
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* plain-text body */ }
  return { status: res.status, json, text, headers: res.headers };
}

describe('HTTP API', () => {
  it('health and stats endpoints respond', async () => {
    assert.deepEqual((await req('/health')).json, { ok: true });
    const stats = await req('/api/stats');
    assert.equal(stats.status, 200);
    assert.equal(stats.json.total, 0);
  });

  it('creates a paste and reads it back as JSON, raw text and HTML', async () => {
    const created = await req('/api/pastes', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ body: 'hello <world> & friends', title: 'Greeting', language: 'text', ttl: '1d' }),
    });
    assert.equal(created.status, 201);
    assert.match(created.json.id, /^[0-9A-Za-z]{8}$/);
    assert.equal(created.json.expiresAt !== null, true);

    const got = await req(`/api/pastes/${created.json.id}`);
    assert.equal(got.status, 200);
    assert.equal(got.json.body, 'hello <world> & friends');
    assert.equal(got.json.views, 1);

    const raw = await req(`/${created.json.id}/raw`);
    assert.equal(raw.status, 200);
    assert.equal(raw.text, 'hello <world> & friends');
    assert.match(raw.headers.get('content-type'), /text\/plain/);

    const page = await req(`/${created.json.id}`);
    assert.equal(page.status, 200);
    assert.match(page.headers.get('content-type'), /text\/html/);
    // User content must be escaped in the HTML view.
    assert.equal(page.text.includes('hello <world>'), false);
    assert.equal(page.text.includes('hello &lt;world&gt;'), true);
  });

  it('rejects invalid input with 400 and a message', async () => {
    const empty = await req('/api/pastes', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}',
    });
    assert.equal(empty.status, 400);
    assert.match(empty.json.error, /body is required/);

    const badTtl = await req('/api/pastes', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ body: 'x', ttl: 'forever' }),
    });
    assert.equal(badTtl.status, 400);

    const badJson = await req('/api/pastes', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{nope',
    });
    assert.equal(badJson.status, 400);
  });

  it('lists public pastes newest-first and searches them', async () => {
    await req('/api/pastes', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ body: 'searchable needle here', title: 'Needle', language: 'js' }),
    });
    await req('/api/pastes', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ body: 'other content', title: 'Other', language: 'python' }),
    });
    await req('/api/pastes', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ body: 'secret stash', title: 'Hidden', visibility: 'unlisted' }),
    });

    const all = await req('/api/pastes');
    assert.equal(all.status, 200);
    assert.equal(all.json.pastes.some((p) => p.title === 'Hidden'), false);
    assert.equal(all.json.pastes[0].title, 'Other'); // newest first

    const found = await req('/api/pastes?q=needle');
    assert.equal(found.json.count, 1);
    assert.equal(found.json.pastes[0].title, 'Needle');

    const byLang = await req('/api/pastes?language=python');
    assert.equal(byLang.json.pastes.every((p) => p.language === 'python'), true);

    const badLimit = await req('/api/pastes?limit=500');
    assert.equal(badLimit.status, 400);
  });

  it('burn-after-read pastes vanish after one read', async () => {
    const created = await req('/api/pastes', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ body: 'one-time secret', burnAfterRead: true }),
    });
    assert.equal(created.status, 201);
    const first = await req(`/api/pastes/${created.json.id}`);
    assert.equal(first.status, 200);
    assert.equal(first.json.body, 'one-time secret');
    const second = await req(`/api/pastes/${created.json.id}`);
    assert.equal(second.status, 404);
  });

  it('deletes pastes and 404s on unknown ids', async () => {
    const created = await req('/api/pastes', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ body: 'to delete' }),
    });
    const deleted = await req(`/api/pastes/${created.json.id}`, { method: 'DELETE' });
    assert.equal(deleted.status, 200);
    assert.equal((await req(`/api/pastes/${created.json.id}`)).status, 404);
    assert.equal((await req('/api/pastes/ZZZZZZZZ', { method: 'DELETE' })).status, 404);
    assert.equal((await req('/api/pastes/ZZZZZZZZ')).status, 404);
    assert.equal((await req('/api/pastes/short')).status, 400);
  });

  it('returns 404 for unknown routes and 400 for malformed ids', async () => {
    assert.equal((await req('/api/unknown')).status, 404);
    assert.equal((await req('/nope')).status, 400); // matches /:id but fails id validation
  });

  it('serves an index page at /', async () => {
    const index = await req('/');
    assert.equal(index.status, 200);
    assert.match(index.headers.get('content-type'), /text\/html/);
    assert.match(index.text, /PasteLite/);
  });
});

describe('HTTP API with a token', () => {
  let tokenServer;
  let tokenBase;

  before(async () => {
    const store = new PasteStore(path.join(dir, 'token-pastes.json')).load();
    tokenServer = createServer({ store, token: 's3cret', sweepIntervalMs: 0 });
    await new Promise((resolve) => tokenServer.listen(0, '127.0.0.1', resolve));
    tokenBase = `http://127.0.0.1:${tokenServer.address().port}`;
  });

  after(async () => {
    tokenServer.closeAllConnections();
    await new Promise((resolve) => tokenServer.close(resolve));
  });
  it('requires the bearer token for create and delete, but not reads', async () => {
    const denied = await fetch(`${tokenBase}/api/pastes`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ body: 'x' }),
    });
    assert.equal(denied.status, 401);

    const created = await fetch(`${tokenBase}/api/pastes`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer s3cret' },
      body: JSON.stringify({ body: 'guarded' }),
    });
    assert.equal(created.status, 201);
    const { id } = await created.json();

    const read = await fetch(`${tokenBase}/api/pastes/${id}`);
    assert.equal(read.status, 200);

    const deleteDenied = await fetch(`${tokenBase}/api/pastes/${id}`, { method: 'DELETE' });
    assert.equal(deleteDenied.status, 401);
    const deleted = await fetch(`${tokenBase}/api/pastes/${id}`, {
      method: 'DELETE', headers: { Authorization: 'Bearer s3cret' },
    });
    assert.equal(deleted.status, 200);
  });
});
