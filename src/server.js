'use strict';

const http = require('node:http');
const { PasteStore } = require('./store');
const { validatePasteInput } = require('./paste');
const { isValidId } = require('./id');
const { renderPastePage, renderIndexPage } = require('./render');

const DEFAULT_PORT = 8420;
const MAX_JSON_BYTES = 1024 * 1024 + 64 * 1024; // body cap + JSON overhead

function sendJson(res, status, payload) {
  const data = JSON.stringify(payload);
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(data);
}

function sendHtml(res, status, html) {
  res.writeHead(status, { 'Content-Type': 'text/html; charset=utf-8' });
  res.end(html);
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > MAX_JSON_BYTES) {
        reject(new Error('request body too large'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (chunks.length === 0) return resolve({});
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      } catch {
        reject(new Error('invalid JSON body'));
      }
    });
    req.on('error', reject);
  });
}

// Optional bearer auth: when a token is configured, create/delete require
// it; reads stay public so shared links keep working.
function checkAuth(req, token) {
  if (!token) return true;
  const header = req.headers.authorization || '';
  return header === `Bearer ${token}`;
}

function createServer({ store, token, sweepIntervalMs = 60 * 1000 } = {}) {
  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url, 'http://localhost');
      const path = url.pathname;

      if (req.method === 'GET' && path === '/health') {
        return sendJson(res, 200, { ok: true });
      }

      if (req.method === 'GET' && path === '/api/stats') {
        return sendJson(res, 200, store.stats());
      }

      if (req.method === 'POST' && path === '/api/pastes') {
        if (!checkAuth(req, token)) return sendJson(res, 401, { error: 'unauthorized' });
        let input;
        try {
          input = await readJsonBody(req);
        } catch (err) {
          return sendJson(res, 400, { error: err.message });
        }
        const errors = validatePasteInput(input);
        if (errors.length > 0) return sendJson(res, 400, { error: errors.join('; ') });
        const paste = store.create(input);
        return sendJson(res, 201, {
          id: paste.id,
          url: `/api/pastes/${paste.id}`,
          rawUrl: `/${paste.id}/raw`,
          ...paste,
        });
      }

      if (req.method === 'GET' && path === '/api/pastes') {
        const limitRaw = url.searchParams.get('limit');
        const limit = limitRaw === null ? undefined : Number.parseInt(limitRaw, 10);
        if (limitRaw !== null && (!Number.isInteger(limit) || limit < 1 || limit > 100)) {
          return sendJson(res, 400, { error: 'limit must be an integer between 1 and 100' });
        }
        const pastes = store.list({
          query: url.searchParams.get('q') || undefined,
          language: url.searchParams.get('language') || undefined,
          limit,
        });
        return sendJson(res, 200, { pastes, count: pastes.length });
      }

      const apiMatch = path.match(/^\/api\/pastes\/([A-Za-z0-9]+)$/);
      if (apiMatch) {
        const id = apiMatch[1];
        if (!isValidId(id)) return sendJson(res, 400, { error: 'invalid paste id' });
        if (req.method === 'GET') {
          const paste = store.get(id);
          if (!paste) return sendJson(res, 404, { error: 'paste not found or expired' });
          const copy = { ...paste };
          store.consumeBurn(paste);
          return sendJson(res, 200, copy);
        }
        if (req.method === 'DELETE') {
          if (!checkAuth(req, token)) return sendJson(res, 401, { error: 'unauthorized' });
          if (!store.delete(id)) return sendJson(res, 404, { error: 'paste not found' });
          return sendJson(res, 200, { deleted: id });
        }
        return sendJson(res, 405, { error: 'method not allowed' });
      }

      const rawMatch = path.match(/^\/([A-Za-z0-9]+)\/raw$/);
      const pageMatch = path.match(/^\/([A-Za-z0-9]+)$/);
      if ((rawMatch || pageMatch) && req.method === 'GET') {
        const id = (rawMatch || pageMatch)[1];
        if (!isValidId(id)) return sendJson(res, 400, { error: 'invalid paste id' });
        const paste = store.get(id);
        if (!paste) return sendJson(res, 404, { error: 'paste not found or expired' });
        const copy = { ...paste };
        store.consumeBurn(paste);
        if (rawMatch) {
          res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
          return res.end(copy.body);
        }
        const base = `${req.socket.encrypted ? 'https' : 'http'}://${req.headers.host || 'localhost'}`;
        return sendHtml(res, 200, renderPastePage(copy, base));
      }

      if (req.method === 'GET' && path === '/') {
        return sendHtml(res, 200, renderIndexPage(store.stats()));
      }

      return sendJson(res, 404, { error: 'not found' });
    } catch (err) {
      return sendJson(res, 500, { error: err.message });
    }
  });

  let timer = null;
  if (sweepIntervalMs > 0) {
    timer = setInterval(() => store.sweep(), sweepIntervalMs);
    timer.unref();
  }
  server.on('close', () => {
    if (timer) clearInterval(timer);
  });
  return server;
}

function startServer({ store, port = DEFAULT_PORT, host = '127.0.0.1', token } = {}) {
  const server = createServer({ store, token });
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, host, () => resolve(server));
  });
}

module.exports = { createServer, startServer, DEFAULT_PORT };
