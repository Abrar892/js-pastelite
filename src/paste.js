'use strict';

// The paste domain model: validation, TTL parsing and expiry rules.
// Kept free of any I/O so it can be unit-tested without a store or server.

const MAX_BODY_BYTES = 1024 * 1024; // 1 MiB per paste
const MAX_TITLE_LENGTH = 120;
const MAX_LANGUAGE_LENGTH = 24;

// TTL strings the API accepts. 'never' means no expiry.
const TTL_MS = {
  '10m': 10 * 60 * 1000,
  '1h': 60 * 60 * 1000,
  '1d': 24 * 60 * 60 * 1000,
  '7d': 7 * 24 * 60 * 60 * 1000,
  '30d': 30 * 24 * 60 * 60 * 1000,
  never: null,
};
const TTL_VALUES = Object.keys(TTL_MS);
const VISIBILITIES = ['public', 'unlisted'];
const LANGUAGE_RE = /^[a-zA-Z0-9][a-zA-Z0-9+#-]*$/;

function parseTtl(ttl) {
  if (ttl === undefined || ttl === null || ttl === '') return 'never';
  if (!Object.prototype.hasOwnProperty.call(TTL_MS, ttl)) {
    throw new Error(`invalid ttl: expected one of ${TTL_VALUES.join(', ')}`);
  }
  return ttl;
}

function validatePasteInput(input) {
  const errors = [];
  if (!input || typeof input !== 'object') {
    return ['body must be an object'];
  }
  if (typeof input.body !== 'string' || input.body.length === 0) {
    errors.push('body is required and must be a non-empty string');
  } else if (Buffer.byteLength(input.body, 'utf8') > MAX_BODY_BYTES) {
    errors.push(`body exceeds ${MAX_BODY_BYTES} bytes`);
  }
  if (input.title !== undefined && input.title !== null) {
    if (typeof input.title !== 'string') {
      errors.push('title must be a string');
    } else if (input.title.length > MAX_TITLE_LENGTH) {
      errors.push(`title exceeds ${MAX_TITLE_LENGTH} characters`);
    }
  }
  if (input.language !== undefined && input.language !== null) {
    if (typeof input.language !== 'string' || !LANGUAGE_RE.test(input.language) ||
        input.language.length > MAX_LANGUAGE_LENGTH) {
      errors.push('language must be a short alphanumeric tag like "js" or "python"');
    }
  }
  if (input.visibility !== undefined && !VISIBILITIES.includes(input.visibility)) {
    errors.push(`visibility must be one of ${VISIBILITIES.join(', ')}`);
  }
  if (input.ttl !== undefined) {
    try {
      parseTtl(input.ttl);
    } catch (err) {
      errors.push(err.message);
    }
  }
  if (input.burnAfterRead !== undefined && typeof input.burnAfterRead !== 'boolean') {
    errors.push('burnAfterRead must be a boolean');
  }
  return errors;
}

// Build the stored paste record from validated input. `now` is injectable
// so expiry math is testable without freezing the clock in the caller.
function createPaste(input, id, now) {
  const createdAt = now === undefined ? Date.now() : now;
  const ttl = parseTtl(input.ttl);
  const ttlMs = TTL_MS[ttl];
  return {
    id,
    title: input.title || '',
    body: input.body,
    language: input.language || 'text',
    visibility: input.visibility || 'public',
    ttl,
    burnAfterRead: input.burnAfterRead === true,
    createdAt,
    expiresAt: ttlMs === null ? null : createdAt + ttlMs,
    views: 0,
    burned: false,
  };
}

function isExpired(paste, now) {
  const at = now === undefined ? Date.now() : now;
  return paste.expiresAt !== null && at >= paste.expiresAt;
}

// A read consumes a burn-after-read paste. The caller deletes it after
// serving the body once; this predicate decides whether that applies.
function isBurnOnRead(paste) {
  return paste.burnAfterRead === true;
}

// Public view: everything except the body, for list/search responses.
function publicView(paste) {
  const { body, ...rest } = paste;
  return { ...rest, sizeBytes: Buffer.byteLength(body, 'utf8') };
}

function matchesQuery(paste, query, language) {
  if (language && paste.language !== language) return false;
  if (!query) return true;
  const haystack = `${paste.title}\n${paste.body}`.toLowerCase();
  return query.toLowerCase().split(/\s+/).every((word) => haystack.includes(word));
}

module.exports = {
  MAX_BODY_BYTES,
  MAX_TITLE_LENGTH,
  TTL_VALUES,
  VISIBILITIES,
  parseTtl,
  validatePasteInput,
  createPaste,
  isExpired,
  isBurnOnRead,
  publicView,
  matchesQuery,
};
