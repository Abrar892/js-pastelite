'use strict';

const crypto = require('node:crypto');

// Short, URL-safe paste identifiers. 8 characters from a 62-symbol alphabet
// gives ~62^8 combinations, so random collisions are negligible; the store
// still checks for duplicates and retries, because "negligible" is not
// "impossible".
const ALPHABET = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';
const ID_LENGTH = 8;

function generateId(randomBytes) {
  const bytes = randomBytes || crypto.randomBytes(ID_LENGTH);
  let id = '';
  for (let i = 0; i < ID_LENGTH; i++) {
    id += ALPHABET[bytes[i] % ALPHABET.length];
  }
  return id;
}

function isValidId(id) {
  return typeof id === 'string' && id.length === ID_LENGTH &&
    [...id].every((ch) => ALPHABET.includes(ch));
}

module.exports = { generateId, isValidId, ID_LENGTH };
