'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { PasteStore } = require('../src/store');
const { startServer, DEFAULT_PORT } = require('../src/server');
const { TTL_VALUES, VISIBILITIES } = require('../src/paste');

const VERSION = '1.0.0';

function printUsage() {
  console.log(`pastelite ${VERSION} — self-hosted pastebin client and server

Usage:
  pastelite serve [--port N] [--host ADDR] [--data FILE] [--token TOKEN]
  pastelite create [--url URL] [--title T] [--language L] [--ttl TTL]
                   [--burn] [--visibility public|unlisted] [FILE|-]
  pastelite get [--url URL] [--raw] <id>
  pastelite list [--url URL] [--language L] [--query Q] [--limit N]
  pastelite delete [--url URL] <id>
  pastelite stats [--url URL]
  pastelite --help

Options:
  --url URL        Server base URL (default http://127.0.0.1:${DEFAULT_PORT})
  --data FILE      Store file for serve (default ./data/pastes.json)
  --ttl TTL        One of ${TTL_VALUES.join(', ')} (default never)
  --token TOKEN    Bearer token (serve) or auth header (client commands)

Environment:
  PASTELITE_URL, PASTELITE_TOKEN, PASTELITE_DATA`);
}

function parseArgs(argv) {
  const positional = [];
  const flags = {};
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--help' || arg === '-h') {
      flags.help = true;
    } else if (arg === '--burn') {
      flags.burn = true;
    } else if (arg.startsWith('--')) {
      const key = arg.slice(2);
      const value = argv[i + 1];
      if (value === undefined || value.startsWith('--')) {
        throw new Error(`flag --${key} requires a value`);
      }
      flags[key] = value;
      i += 1;
    } else {
      positional.push(arg);
    }
  }
  return { positional, flags };
}

async function requestJson(url, { method = 'GET', body, token } = {}) {
  const headers = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(url, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = text;
  }
  if (!res.ok) {
    const message = data && typeof data === 'object' && data.error ? data.error : `HTTP ${res.status}`;
    throw new Error(message);
  }
  return data;
}

function baseUrl(flags) {
  return (flags.url || process.env.PASTELITE_URL || `http://127.0.0.1:${DEFAULT_PORT}`).replace(/\/$/, '');
}

function authToken(flags) {
  return flags.token || process.env.PASTELITE_TOKEN || undefined;
}

async function readStdin() {
  const chunks = [];
  for await (const chunk of process.stdin) chunks.push(chunk);
  return Buffer.concat(chunks).toString('utf8');
}

async function cmdServe(flags) {
  const port = flags.port === undefined ? DEFAULT_PORT : Number.parseInt(flags.port, 10);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error('--port must be an integer between 1 and 65535');
  }
  const host = flags.host || '127.0.0.1';
  const dataFile = flags.data || process.env.PASTELITE_DATA ||
    path.join(process.cwd(), 'data', 'pastes.json');
  const token = flags.token || process.env.PASTELITE_TOKEN || undefined;
  const store = new PasteStore(dataFile).load();
  const removed = store.sweep();
  const server = await startServer({ store, port, host, token });
  console.log(`PasteLite listening on http://${host}:${port}`);
  console.log(`Store: ${dataFile} (${store.stats().total} pastes loaded${removed ? `, ${removed} expired removed` : ''})`);
  console.log('Press Ctrl+C to stop.');
  process.on('SIGINT', () => {
    server.close(() => process.exit(0));
  });
  await new Promise(() => {}); // run until killed
}

async function cmdCreate(positional, flags) {
  // Validate flags before reading the body, so a bad flag fails fast
  // instead of blocking on stdin.
  if (flags.ttl !== undefined && !TTL_VALUES.includes(flags.ttl)) {
    throw new Error(`--ttl must be one of ${TTL_VALUES.join(', ')}`);
  }
  if (flags.visibility !== undefined && !VISIBILITIES.includes(flags.visibility)) {
    throw new Error(`--visibility must be one of ${VISIBILITIES.join(', ')}`);
  }
  let body;
  const source = positional[0];
  if (source === undefined || source === '-') {
    body = await readStdin();
  } else {
    body = fs.readFileSync(source, 'utf8');
  }
  const paste = await requestJson(`${baseUrl(flags)}/api/pastes`, {
    method: 'POST',
    token: authToken(flags),
    body: {
      body,
      title: flags.title,
      language: flags.language,
      ttl: flags.ttl,
      visibility: flags.visibility,
      burnAfterRead: flags.burn === true ? true : undefined,
    },
  });
  console.log(`${baseUrl(flags)}/${paste.id}`);
  console.log(`raw: ${baseUrl(flags)}/${paste.id}/raw`);
  if (paste.expiresAt) console.log(`expires: ${new Date(paste.expiresAt).toISOString()}`);
  if (paste.burnAfterRead) console.log('burn after read: yes — this link works once');
}

async function cmdGet(positional, flags) {
  const id = positional[0];
  if (!id) throw new Error('get requires a paste id');
  const url = `${baseUrl(flags)}/api/pastes/${encodeURIComponent(id)}`;
  if (flags.raw) {
    const res = await fetch(url, { headers: authToken(flags) ? { Authorization: `Bearer ${authToken(flags)}` } : {} });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    process.stdout.write(await res.text());
    return;
  }
  const paste = await requestJson(url, { token: authToken(flags) });
  console.log(`id: ${paste.id}`);
  if (paste.title) console.log(`title: ${paste.title}`);
  console.log(`language: ${paste.language}`);
  console.log(`visibility: ${paste.visibility}`);
  console.log(`created: ${new Date(paste.createdAt).toISOString()}`);
  console.log(`expires: ${paste.expiresAt ? new Date(paste.expiresAt).toISOString() : 'never'}`);
  console.log(`views: ${paste.views}`);
  console.log(`burn after read: ${paste.burnAfterRead ? 'yes' : 'no'}`);
  console.log('---');
  process.stdout.write(paste.body);
  if (!paste.body.endsWith('\n')) console.log();
}

async function cmdList(positional, flags) {
  const params = new URLSearchParams();
  if (flags.language) params.set('language', flags.language);
  if (flags.query) params.set('q', flags.query);
  if (flags.limit) params.set('limit', flags.limit);
  const query = params.toString();
  const data = await requestJson(`${baseUrl(flags)}/api/pastes${query ? `?${query}` : ''}`, {
    token: authToken(flags),
  });
  if (data.pastes.length === 0) {
    console.log('No pastes found.');
    return;
  }
  for (const paste of data.pastes) {
    const title = paste.title ? ` ${paste.title}` : '';
    const expiry = paste.expiresAt ? ` expires ${new Date(paste.expiresAt).toISOString()}` : '';
    console.log(`${paste.id} [${paste.language}]${title} (${paste.sizeBytes} bytes, ${paste.views} views${expiry})`);
  }
}

async function cmdDelete(positional, flags) {
  const id = positional[0];
  if (!id) throw new Error('delete requires a paste id');
  await requestJson(`${baseUrl(flags)}/api/pastes/${encodeURIComponent(id)}`, {
    method: 'DELETE',
    token: authToken(flags),
  });
  console.log(`Deleted ${id}`);
}

async function cmdStats(flags) {
  const stats = await requestJson(`${baseUrl(flags)}/api/stats`, { token: authToken(flags) });
  console.log(`total: ${stats.total} (${stats.public} public, ${stats.unlisted} unlisted)`);
  console.log(`burn after read: ${stats.burnAfterRead}`);
  console.log(`bytes stored: ${stats.bytes}`);
  const langs = Object.entries(stats.languages).sort((a, b) => b[1] - a[1]);
  if (langs.length > 0) {
    console.log('languages:');
    for (const [lang, count] of langs) console.log(`  ${lang}: ${count}`);
  }
}

async function main(argv) {
  const { positional, flags } = parseArgs(argv);
  const command = positional[0];
  if (flags.help || command === undefined) {
    printUsage();
    return 0;
  }
  const rest = positional.slice(1);
  try {
    switch (command) {
      case 'serve': await cmdServe(flags); return 0;
      case 'create': await cmdCreate(rest, flags); return 0;
      case 'get': await cmdGet(rest, flags); return 0;
      case 'list': await cmdList(rest, flags); return 0;
      case 'delete': await cmdDelete(rest, flags); return 0;
      case 'stats': await cmdStats(flags); return 0;
      default: throw new Error(`unknown command: ${command}`);
    }
  } catch (err) {
    console.error(`pastelite: ${err.message}`);
    return 1;
  }
}

module.exports = { main, parseArgs };

if (require.main === module) {
  main(process.argv.slice(2)).then((code) => process.exit(code));
}
