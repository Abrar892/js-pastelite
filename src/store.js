'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { generateId } = require('./id');
const { createPaste, isExpired, isBurnOnRead, publicView, matchesQuery } = require('./paste');

// PasteStore: an in-memory Map backed by one JSON file, written atomically
// (write to a temp file in the same directory, then rename) so a crash
// mid-write never leaves a torn store behind. Expired pastes are dropped
// lazily on access and by an explicit sweep.
class PasteStore {
  constructor(filePath) {
    this.filePath = filePath;
    this.pastes = new Map();
    this.loaded = false;
  }

  load() {
    if (!fs.existsSync(this.filePath)) {
      this.pastes = new Map();
      this.loaded = true;
      return this;
    }
    const raw = fs.readFileSync(this.filePath, 'utf8');
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) throw new Error('store file must contain a JSON array');
    this.pastes = new Map(parsed.map((p) => [p.id, p]));
    this.loaded = true;
    return this;
  }

  save() {
    const dir = path.dirname(this.filePath);
    fs.mkdirSync(dir, { recursive: true });
    const tmp = `${this.filePath}.tmp-${process.pid}`;
    fs.writeFileSync(tmp, JSON.stringify([...this.pastes.values()], null, 2), 'utf8');
    fs.renameSync(tmp, this.filePath);
  }

  _requireLoaded() {
    if (!this.loaded) throw new Error('store not loaded — call load() first');
  }

  create(input, now) {
    this._requireLoaded();
    let id = generateId();
    while (this.pastes.has(id)) id = generateId();
    const paste = createPaste(input, id, now);
    this.pastes.set(id, paste);
    this.save();
    return paste;
  }

  // Returns the paste, or null when missing/expired. Reading a
  // burn-after-read paste deletes it after this call returns — the caller
  // must serve the returned copy and then call consumeBurn().
  get(id, now) {
    this._requireLoaded();
    const paste = this.pastes.get(id);
    if (!paste) return null;
    if (isExpired(paste, now)) {
      this.pastes.delete(id);
      this.save();
      return null;
    }
    paste.views += 1;
    this.save();
    return paste;
  }

  // Remove a burn-after-read paste once its single read has been served.
  consumeBurn(paste) {
    this._requireLoaded();
    if (isBurnOnRead(paste) && this.pastes.has(paste.id)) {
      this.pastes.delete(paste.id);
      this.save();
      return true;
    }
    return false;
  }

  delete(id) {
    this._requireLoaded();
    const existed = this.pastes.delete(id);
    if (existed) this.save();
    return existed;
  }

  // Public pastes only, newest first. Unlisted pastes are reachable by
  // direct link but never appear here.
  list({ query, language, limit } = {}) {
    this._requireLoaded();
    const now = Date.now();
    const out = [];
    for (const paste of this.pastes.values()) {
      if (paste.visibility !== 'public') continue;
      if (isExpired(paste, now)) continue;
      if (!matchesQuery(paste, query, language)) continue;
      out.push(publicView(paste));
    }
    out.sort((a, b) => b.createdAt - a.createdAt);
    return typeof limit === 'number' ? out.slice(0, limit) : out;
  }

  // Drop every expired paste; returns how many were removed.
  sweep(now) {
    this._requireLoaded();
    let removed = 0;
    for (const [id, paste] of this.pastes) {
      if (isExpired(paste, now)) {
        this.pastes.delete(id);
        removed += 1;
      }
    }
    if (removed > 0) this.save();
    return removed;
  }

  stats(now) {
    this._requireLoaded();
    let total = 0;
    let publicCount = 0;
    let unlisted = 0;
    let burn = 0;
    let bytes = 0;
    const languages = {};
    for (const paste of this.pastes.values()) {
      if (isExpired(paste, now)) continue;
      total += 1;
      if (paste.visibility === 'public') publicCount += 1;
      else unlisted += 1;
      if (paste.burnAfterRead) burn += 1;
      bytes += Buffer.byteLength(paste.body, 'utf8');
      languages[paste.language] = (languages[paste.language] || 0) + 1;
    }
    return { total, public: publicCount, unlisted, burnAfterRead: burn, bytes, languages };
  }
}

module.exports = { PasteStore };
