/**
 * AES-256-GCM for the fields PDPA treats as sensitive (§9): national ID, bank
 * account, and stored integration credentials.
 *
 * Stored format: `v1:<iv-base64url>:<tag-base64url>:<ciphertext-base64url>`.
 * The version prefix means a future key rotation can decrypt old rows while
 * writing new ones under a new scheme.
 */

import { createCipheriv, createDecipheriv, randomBytes, createHash } from 'crypto';

const ALGO = 'aes-256-gcm';
const PREFIX = 'v1';

function key() {
  const raw = process.env.ENCRYPTION_KEY;
  if (!raw) throw new Error('ENCRYPTION_KEY is not set');
  // Any-length secret -> a stable 32-byte key.
  return createHash('sha256').update(raw).digest();
}

export function encrypt(plain) {
  if (plain === null || plain === undefined || plain === '') return null;
  const iv = randomBytes(12);
  const cipher = createCipheriv(ALGO, key(), iv);
  const enc = Buffer.concat([cipher.update(String(plain), 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return [PREFIX, iv.toString('base64url'), tag.toString('base64url'), enc.toString('base64url')].join(':');
}

export function decrypt(stored) {
  if (!stored) return null;
  const parts = String(stored).split(':');
  if (parts.length !== 4 || parts[0] !== PREFIX) return stored; // plaintext legacy row
  try {
    const [, iv, tag, data] = parts;
    const decipher = createDecipheriv(ALGO, key(), Buffer.from(iv, 'base64url'));
    decipher.setAuthTag(Buffer.from(tag, 'base64url'));
    return Buffer.concat([
      decipher.update(Buffer.from(data, 'base64url')),
      decipher.final(),
    ]).toString('utf8');
  } catch {
    return null;
  }
}

/** "1-2345-67890-12-3" -> "xxxx-xxxxx-3" for display without decrypting intent. */
export function maskTail(value, keep = 4) {
  if (!value) return '-';
  const s = String(value);
  if (s.length <= keep) return s;
  return `${'•'.repeat(Math.min(8, s.length - keep))}${s.slice(-keep)}`;
}
