import Dexie from 'dexie';
import { afterEach, describe, expect, it } from 'vitest';
import { openLocalDb, type EvoGymLocalDB } from './db';
import { hasOfflineKey, offlineKeyProblem, registerOfflineKey, renewOfflineGrant, suspendOfflineGrant, timingSafeEqual, verifyOfflineKey } from './offlineKey';

const KEY = 'gato verde 77';
let n = 0;
const uniq = () => `test-pin-${Date.now()}-${n++}`;
const dbs: EvoGymLocalDB[] = [];
const open = () => {
  const d = openLocalDb(uniq());
  dbs.push(d);
  return d;
};
afterEach(async () => {
  for (const d of dbs.splice(0)) {
    d.close();
    await Dexie.delete(d.name);
  }
});

describe('offline key', () => {
  it('timingSafeEqual correctly compares Uint8Arrays', () => {
    const a = new Uint8Array([1, 2, 3]);
    const b = new Uint8Array([1, 2, 3]);
    const c = new Uint8Array([1, 2, 4]);
    const d = new Uint8Array([1, 2]);

    expect(timingSafeEqual(a, b)).toBe(true);
    expect(timingSafeEqual(a, c)).toBe(false);
    expect(timingSafeEqual(a, d)).toBe(false);
  });

  it('enrolls and verifies correct key', async () => {
    const db = open();
    await registerOfflineKey(db, 'staff-1', KEY);

    const result = await verifyOfflineKey(db, 'staff-1', KEY);
    expect(result.success).toBe(true);
  });

  it('fails with invalid_key and decrements remaining attempts', async () => {
    const db = open();
    await registerOfflineKey(db, 'staff-1', KEY);

    const result = await verifyOfflineKey(db, 'staff-1', '9999');
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error).toBe('invalid_key');
      expect(result.remainingAttempts).toBe(4);
    }
  });

  it('locks out after 5 consecutive failed attempts', async () => {
    const db = open();
    await registerOfflineKey(db, 'staff-1', KEY);

    for (let i = 0; i < 4; i++) {
      await verifyOfflineKey(db, 'staff-1', '0000');
    }
    const fifth = await verifyOfflineKey(db, 'staff-1', '0000');
    expect(fifth.success).toBe(false);
    if (!fifth.success) {
      expect(fifth.error).toBe('locked');
    }

    // Even with the correct key, it is now locked
    const lockedTry = await verifyOfflineKey(db, 'staff-1', KEY);
    expect(lockedTry.success).toBe(false);
    if (!lockedTry.success) {
      expect(lockedTry.error).toBe('locked');
    }
  });

  it('rejects expired grants', async () => {
    const db = open();
    await registerOfflineKey(db, 'staff-1', KEY, 1); // 1 hour TTL

    // Fast-forward 2 hours
    const future = new Date(Date.now() + 2 * 3600 * 1000);
    const result = await verifyOfflineKey(db, 'staff-1', KEY, future);
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error).toBe('expired');
    }
    // The key itself is kept: the next accepted PIN gives it another day.
    await renewOfflineGrant(db, 'staff-1');
    expect((await verifyOfflineKey(db, 'staff-1', KEY)).success).toBe(true);
  });

  it('ends the offline session with the grant and counts attempts made at the same time', async () => {
    const db = open();
    await registerOfflineKey(db, 'staff-9', KEY);
    const grant = (await db.offline_credentials.get('staff-9'))!.grantExpiresAt;
    expect(await verifyOfflineKey(db, 'staff-9', KEY)).toEqual({ success: true, expiresAt: new Date(grant).getTime() });
    await Promise.all([1, 2, 3].map(() => verifyOfflineKey(db, 'staff-9', '0000')));
    expect((await db.offline_credentials.get('staff-9'))!.failedAttempts).toBe(3);
  });

  it('refuses short or number-only keys, such as the PIN', async () => {
    const db = open();
    for (const weak of ['246810', '123456789012', 'aaaaaaaaaaaaaa', 'corta 1']) {
      expect(offlineKeyProblem(weak)).not.toBeNull();
      await expect(registerOfflineKey(db, 'staff-2', weak)).rejects.toThrow();
    }
    expect(offlineKeyProblem(KEY)).toBeNull();
    expect(await hasOfflineKey(db, 'staff-2')).toBe(false);
  });

  it('stops working after the server refuses the PIN and comes back once it accepts it', async () => {
    const db = open();
    await registerOfflineKey(db, 'staff-3', KEY);
    await suspendOfflineGrant(db, 'staff-3');
    expect(await verifyOfflineKey(db, 'staff-3', KEY)).toMatchObject({ success: false, error: 'expired' });
    await renewOfflineGrant(db, 'staff-3');
    expect((await verifyOfflineKey(db, 'staff-3', KEY)).success).toBe(true);
  });

  it('drops the hashes made from six-digit PINs when the database is upgraded', async () => {
    const name = uniq();
    const old = new Dexie(name);
    old.version(1).stores({ offline_credentials: '&staff_id', local_event_queue: '&event_id, seq, sync_status, created_at' });
    await old.table('offline_credentials').add({ staff_id: 'staff-4', hash: 'from-a-pin' });
    await old.table('local_event_queue').add({ event_id: 'pending-1', seq: 1 });
    old.close();
    const db = openLocalDb(name);
    dbs.push(db);
    expect(await db.offline_credentials.count()).toBe(0);
    expect(await db.local_event_queue.count()).toBe(1);
  });
});
