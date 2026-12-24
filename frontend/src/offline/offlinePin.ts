/**
 * Offline staff PIN authentication with WebCrypto PBKDF2-SHA256 (T5.11).
 *
 * Rules:
 * - 24-hour grant TTL from last online authentication.
 * - Maximum 5 consecutive failed attempts before local lockout.
 * - Constant-time timing-safe hash comparison.
 */

import type { EvoGymLocalDB, OfflineCredentialRow } from './db';

const PBKDF2_ITERATIONS = 310_000;
const KEY_LENGTH_BITS = 256;
const MAX_FAILED_ATTEMPTS = 5;

function toHex(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  let hex = '';
  for (let i = 0; i < bytes.length; i++) {
    hex += bytes[i].toString(16).padStart(2, '0');
  }
  return hex;
}

function fromHex(hex: string): Uint8Array {
  const bytes = new Uint8Array(hex.length / 2);
  for (let i = 0; i < hex.length; i += 2) {
    bytes[i / 2] = parseInt(hex.substring(i, i + 2), 16);
  }
  return bytes;
}

export function timingSafeEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a[i] ^ b[i];
  }
  return diff === 0;
}

async function derivePinHash(pin: string, salt: Uint8Array, iterations = PBKDF2_ITERATIONS): Promise<string> {
  const encoder = new TextEncoder();
  const keyMaterial = await crypto.subtle.importKey(
    'raw',
    encoder.encode(pin),
    { name: 'PBKDF2' },
    false,
    ['deriveBits'],
  );
  const derivedBits = await crypto.subtle.deriveBits(
    {
      name: 'PBKDF2',
      salt: salt as BufferSource,
      iterations,
      hash: 'SHA-256',
    },
    keyMaterial,
    KEY_LENGTH_BITS,
  );
  return toHex(derivedBits);
}

export async function registerOfflinePin(
  db: EvoGymLocalDB,
  staffId: string,
  pin: string,
  ttlHours = 24,
): Promise<void> {
  const now = new Date();
  await db.offline_credentials.filter(row => new Date(row.grantExpiresAt) < now).delete();
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const hash = await derivePinHash(pin, salt, PBKDF2_ITERATIONS);
  const expiresAt = new Date(Date.now() + ttlHours * 3600 * 1000).toISOString();

  const credential: OfflineCredentialRow = {
    staff_id: staffId,
    salt: toHex(salt.buffer),
    hash,
    iterations: PBKDF2_ITERATIONS,
    grantExpiresAt: expiresAt,
    failedAttempts: 0,
    lockedUntil: null,
  };

  await db.offline_credentials.put(credential);
}

export type VerifyPinResult =
  | { success: true; expiresAt: number }
  | { success: false; error: 'not_enrolled' | 'expired' | 'locked' | 'invalid_pin'; remainingAttempts?: number };

export async function verifyOfflinePin(
  db: EvoGymLocalDB,
  staffId: string,
  pin: string,
  now: Date = new Date(),
): Promise<VerifyPinResult> {
  // Count the attempt before checking the PIN: two tabs at once must not get extra tries.
  const cred = await db.transaction('rw', db.offline_credentials, async () => {
    const row = await db.offline_credentials.get(staffId);
    if (row && !(row.lockedUntil && new Date(row.lockedUntil) > now) && new Date(row.grantExpiresAt) >= now) {
      await db.offline_credentials.update(staffId, { failedAttempts: (row.failedAttempts || 0) + 1 });
    }
    return row;
  });
  if (!cred) {
    return { success: false, error: 'not_enrolled' };
  }

  // 1. Check lockout
  if (cred.lockedUntil && new Date(cred.lockedUntil) > now) {
    return { success: false, error: 'locked', remainingAttempts: 0 };
  }

  // 2. Check grant TTL
  if (new Date(cred.grantExpiresAt) < now) {
    await db.offline_credentials.delete(staffId);
    return { success: false, error: 'expired' };
  }

  // 3. Compute hash and compare timing-safely
  const salt = fromHex(cred.salt);
  const candidateHash = await derivePinHash(pin, salt, cred.iterations);

  const isMatch = timingSafeEqual(
    fromHex(candidateHash),
    fromHex(cred.hash),
  );

  if (isMatch) {
    await db.offline_credentials.update(staffId, { failedAttempts: 0, lockedUntil: null });
    return { success: true, expiresAt: new Date(cred.grantExpiresAt).getTime() };
  }

  // Failed attempt
  const failed = (cred.failedAttempts || 0) + 1;
  const remaining = Math.max(0, MAX_FAILED_ATTEMPTS - failed);

  if (failed >= MAX_FAILED_ATTEMPTS) {
    // Lock out permanently until online re-authentication
    await db.offline_credentials.update(staffId, {
      hash: '', // a six-digit PIN can be guessed from its hash, so keep it only while it is useful
      lockedUntil: new Date(now.getTime() + 365 * 24 * 3600 * 1000).toISOString(),
    });
    return { success: false, error: 'locked', remainingAttempts: 0 };
  }

  return { success: false, error: 'invalid_pin', remainingAttempts: remaining };
}
