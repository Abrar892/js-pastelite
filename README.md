# PasteLite

A self-hosted pastebin service with short links, TTL expiry, burn-after-read
pastes, search, an HTTP API and a CLI client. Zero dependencies — just Node.js.

## Why this exists

Public pastebins keep your text on someone else's server, forever, unless you
pay. PasteLite is the ten-minute alternative you run yourself: one JSON file
on disk, one process, no database, no accounts. It is built for sharing logs,
configs and code snippets inside a team or a homelab, where the paste should
disappear on its own instead of living in a chat log forever.

## Features

- **Short links** — 8-character base62 ids (`/aB3dEf9k`), generated with
  `crypto.randomBytes`.
- **TTL expiry** — `10m`, `1h`, `1d`, `7d`, `30d` or `never`. Expired pastes
  are dropped on access and by a periodic sweep.
- **Burn after read** — a paste that deletes itself the first time its body
  is read, for one-time secrets.
- **Public / unlisted** — unlisted pastes work by direct link but never
  appear in list or search results.
- **Search** — substring search across titles and bodies, plus a language
  filter, over public pastes only.
- **Views & stats** — per-paste view counts and a `/api/stats` rollup
  (totals, languages, bytes stored).
- **Optional bearer auth** — set `PASTELITE_TOKEN` and only token holders can
  create or delete; reads stay public so shared links keep working.
- **Atomic persistence** — the store is one JSON file written via
  temp-file + rename, so a crash mid-write never leaves a torn store.

## Quick start

```bash
# Start the server (defaults: http://127.0.0.1:8420, store ./data/pastes.json)
node cli/pastelite.js serve

# Create a paste from a file (prints the short link)
node cli/pastelite.js create --title "nginx config" --language nginx --ttl 1d nginx.conf

# Or pipe stdin, with burn-after-read
echo "s3cr3t" | node cli/pastelite.js create --burn -

# Read, list, inspect, delete
node cli/pastelite.js get aB3dEf9k
node cli/pastelite.js get --raw aB3dEf9k
node cli/pastelite.js list --language js --query "TODO"
node cli/pastelite.js stats
node cli/pastelite.js delete aB3dEf9k
```

`curl` works too — no client needed:

```bash
curl -X POST localhost:8420/api/pastes -H 'Content-Type: application/json' \
  -d '{"body": "hello, world", "title": "greeting", "ttl": "1d"}'
```

## HTTP API

| Method | Path | Description |
| ------ | ---- | ----------- |
| `GET` | `/health` | Liveness check |
| `GET` | `/api/stats` | Store totals, languages, bytes |
| `POST` | `/api/pastes` | Create a paste → `201` with `id`, `url`, `rawUrl` |
| `GET` | `/api/pastes?q=&language=&limit=` | List public pastes, newest first |
| `GET` | `/api/pastes/:id` | Paste JSON including body (consumes burn-after-read) |
| `DELETE` | `/api/pastes/:id` | Delete a paste |
| `GET` | `/:id` | HTML view (user content is escaped) |
| `GET` | `/:id/raw` | Raw `text/plain` body |
| `GET` | `/` | Landing page with the curl one-liner |

Create body: `body` (required, max 1 MiB), `title` (max 120 chars),
`language` (short tag like `js` or `python`), `visibility`
(`public` | `unlisted`), `ttl` (`10m` | `1h` | `1d` | `7d` | `30d` |
`never`), `burnAfterRead` (boolean).

## Design decisions

1. **One JSON file, not a database.** A pastebin's data is a flat list of
   small records; a single atomically-written file is simpler to back up,
   inspect and move than SQLite, and fast enough for a personal service.
   The in-memory `Map` is the source of truth at runtime; the file is the
   crash-recovery log.
2. **Lazy expiry plus a sweep, not a TTL index.** Expiry is checked on
   every read (so a stale paste can never be served) and a one-minute sweep
   reclaims disk. No background data structure to keep in sync.
3. **Burn-after-read deletes on read, not on creation.** The paste is
   served once and then removed, so a second request — or a retry after a
   network failure — gets a 404 instead of a second copy of the secret.
   View counts increment before the burn so the one read is still recorded.
4. **Validation lives in a pure domain module.** `src/paste.js` has no I/O,
   so TTL math, expiry boundaries and input validation are unit-tested
   without a server or a store.

## Configuration

`serve` reads its settings from flags first, then environment variables:

| Setting | Flag | Env var | Default |
| ------- | ---- | ------- | ------- |
| Port | `--port N` | — | `8420` |
| Bind address | `--host ADDR` | — | `127.0.0.1` |
| Store file | `--data FILE` | `PASTELITE_DATA` | `./data/pastes.json` |
| Bearer token | `--token TOKEN` | `PASTELITE_TOKEN` | none (open) |

Client commands take `--url URL` (or `PASTELITE_URL`) to point at a
server other than the local default, and `--token TOKEN` (or
`PASTELITE_TOKEN`) to authenticate.

## Running tests

```bash
npm test
```

Tests use `node:test` and cover id generation, validation and TTL math, the
store (persistence, expiry, burn, search, stats), the HTTP API against a
live server on an ephemeral port, and the CLI end-to-end against a live
server. No network access beyond localhost is needed.

## Tech stack

- Node.js 18+ (built-ins only: `http`, `fs`, `crypto`, `node:test`)
- Zero runtime dependencies

## License

MIT
