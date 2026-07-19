import { test } from 'node:test';
import assert from 'node:assert/strict';
import { canonicalizeEmail, isValidTimezone } from '../src/validate.js';

test('canonicalizeEmail accepts a single valid address and lowercases the domain', () => {
  assert.equal(canonicalizeEmail('User@Example.COM'), 'User@example.com');
  assert.equal(canonicalizeEmail('  a.b+tag@sub.domain.io  '), 'a.b+tag@sub.domain.io');
});

test('canonicalizeEmail rejects multiple addresses, whitespace, and junk', () => {
  assert.equal(canonicalizeEmail('a@example.com, b@example.com'), null);
  assert.equal(canonicalizeEmail('a@example.com b@example.com'), null);
  assert.equal(canonicalizeEmail('no-at-sign'), null);
  assert.equal(canonicalizeEmail('missing@domain'), null);
  assert.equal(canonicalizeEmail('@example.com'), null);
  assert.equal(canonicalizeEmail(''), null);
  assert.equal(canonicalizeEmail(null), null);
});

test('canonicalizeEmail rejects over-long input', () => {
  const long = `${'a'.repeat(250)}@example.com`;
  assert.equal(canonicalizeEmail(long), null);
});

test('isValidTimezone accepts real IANA zones and rejects bogus ones', () => {
  assert.equal(isValidTimezone('Europe/Warsaw'), true);
  assert.equal(isValidTimezone('America/New_York'), true);
  assert.equal(isValidTimezone('UTC'), true);
  assert.equal(isValidTimezone('Not/AZone'), false);
  assert.equal(isValidTimezone('Mars/Phobos'), false);
  assert.equal(isValidTimezone(''), false);
  assert.equal(isValidTimezone(123), false);
});
