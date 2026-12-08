import { test } from 'node:test';
import assert from 'node:assert/strict';

// Fixed secret before config is imported, so the derived key is deterministic.
process.env.SESSION_SECRET = 'test-secret-not-for-production-0123456789';

const { encrypt, decrypt } = await import('../src/crypto.js');

function parts(payload) {
  return payload.split('.').map((p) => Buffer.from(p, 'base64url'));
}

function join(bufs) {
  return bufs.map((b) => b.toString('base64url')).join('.');
}

test('encrypt/decrypt round-trips ASCII and unicode plaintext', () => {
  for (const plain of ['gho_exampleToken123', '', 'zażółć gęślą jaźń 🔥']) {
    assert.equal(decrypt(encrypt(plain)), plain);
  }
});

test('encrypt produces iv.tag.ciphertext with a 12-byte IV and 16-byte tag', () => {
  const [iv, tag, data] = parts(encrypt('hello'));
  assert.equal(iv.length, 12);
  assert.equal(tag.length, 16);
  assert.equal(data.length, 5);
});

test('encrypt uses a fresh IV each time', () => {
  const a = encrypt('same');
  const b = encrypt('same');
  assert.notEqual(a, b);
  assert.notDeepEqual(parts(a)[0], parts(b)[0]);
});

test('decrypt rejects tampered ciphertext', () => {
  const [iv, tag, data] = parts(encrypt('secret-token'));
  data[0] ^= 0x01;
  assert.equal(decrypt(join([iv, tag, data])), null);
});

test('decrypt rejects a tampered auth tag', () => {
  const [iv, tag, data] = parts(encrypt('secret-token'));
  tag[15] ^= 0x01;
  assert.equal(decrypt(join([iv, tag, data])), null);
});

test('decrypt rejects a truncated (but otherwise valid) auth tag', () => {
  const [iv, tag, data] = parts(encrypt('secret-token'));
  for (const len of [4, 8, 12, 15]) {
    assert.equal(decrypt(join([iv, tag.subarray(0, len), data])), null, `tag length ${len}`);
  }
});

test('decrypt returns null for empty and malformed payloads', () => {
  for (const bad of [null, undefined, '', 'not-a-payload', 'a.b', '...', 'a.b.c']) {
    assert.equal(decrypt(bad), null, `payload ${JSON.stringify(bad)}`);
  }
});
