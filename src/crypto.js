// AES-256-GCM encryption for stored GitHub access tokens.
// The key is derived from SESSION_SECRET, so rotating the secret invalidates
// stored tokens (users simply re-authenticate).

import crypto from 'node:crypto';
import { config } from './config.js';

const KEY = crypto.scryptSync(config.sessionSecret, 'gh-streaks-token-v1', 32);
// GCM tag length in bytes. Pinned on decrypt so truncated tags are rejected
// (Node 22 otherwise accepts tags as short as 4 bytes).
const TAG_LENGTH = 16;

/**
 * Encrypt a plaintext string. Returns "iv.tag.ciphertext" in base64url parts.
 * @param {string} plaintext
 * @returns {string}
 */
export function encrypt(plaintext) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', KEY, iv);
  const enc = Buffer.concat([cipher.update(String(plaintext), 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return [iv, tag, enc].map((b) => b.toString('base64url')).join('.');
}

/**
 * Decrypt a value produced by encrypt(). Returns null on any failure.
 * @param {string} payload
 * @returns {string|null}
 */
export function decrypt(payload) {
  try {
    if (!payload) return null;
    const [ivB64, tagB64, dataB64] = payload.split('.');
    const iv = Buffer.from(ivB64, 'base64url');
    const tag = Buffer.from(tagB64, 'base64url');
    const data = Buffer.from(dataB64, 'base64url');
    const decipher = crypto.createDecipheriv('aes-256-gcm', KEY, iv, { authTagLength: TAG_LENGTH });
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(data), decipher.final()]).toString('utf8');
  } catch {
    return null;
  }
}
