import { randomUUID } from 'node:crypto';
import type { Express } from 'express';
import { pino } from 'pino';
import { createApp } from '../src/app.js';
import { loadEnv } from '../src/config/env.js';
import type { DataLayer } from '../src/data/dataLayer.js';
import { FakeDataLayer } from './fakeDataLayer.js';
import type { FakeStorage } from './fakeStorage.js';
import { testEnvSource } from './helpers.js';
import { createPgDataLayer } from './pgDataLayer.js';

export interface TestUser {
  id: string;
  token: string;
}

/** A DataLayer under test plus the app wired to it. Both flavours must behave identically. */
export interface Harness {
  name: 'in-memory fake' | 'SQL functions (pglite)';
  data: DataLayer;
  app: Express;
  addUser(name: string): Promise<TestUser>;
  /** Makes stored idempotency keys look `hours` older. */
  ageIdempotencyKeys(hours: number): Promise<void>;
  /** Makes the delivery code or courier link of a transaction look expired. */
  expire(txnId: string, what: 'otp' | 'courier'): Promise<void>;
  /** The fake private bucket. `storage.upload(url, size, mime)` plays the browser. */
  storage: FakeStorage;
  /** Makes a user an admin (profiles.role). */
  makeAdmin(userId: string): Promise<void>;
  /** The stored (encrypted) delivery code, or null. */
  storedOtp(txnId: string): Promise<string | null>;
  close(): Promise<void>;
}

const SHARE_LIMIT = { windowMs: 60_000, limit: 1000 };

function buildApp(data: DataLayer, shareLimit = SHARE_LIMIT): Express {
  return createApp({
    env: loadEnv(testEnvSource()),
    logger: pino({ level: 'silent' }),
    data,
    rateLimit: { windowMs: 60_000, limit: 100_000 },
    shareRateLimit: shareLimit,
    courierRateLimit: { windowMs: 60_000, limit: 100_000 },
  });
}

export function createFakeHarness(shareLimit = SHARE_LIMIT): Harness {
  const fake = new FakeDataLayer();
  return {
    name: 'in-memory fake',
    data: fake,
    app: buildApp(fake, shareLimit),
    storage: fake.storage,
    makeAdmin(userId) {
      fake.setRole(userId, 'admin');
      return Promise.resolve();
    },
    addUser(name) {
      const id = randomUUID();
      return Promise.resolve({ id, token: fake.addUser(id, { fullName: name }).token });
    },
    ageIdempotencyKeys: (hours) => fake.ageIdempotencyKeys(hours),
    expire(txnId, what) {
      if (what === 'otp') fake.expireOtp(txnId);
      else fake.expireCourierLink(txnId);
      return Promise.resolve();
    },
    storedOtp: (txnId) => Promise.resolve(fake.storedOtpCiphertext(txnId)),
    close: () => Promise.resolve(),
  };
}

export async function createPgHarness(shareLimit = SHARE_LIMIT): Promise<Harness> {
  const pg = await createPgDataLayer();
  return {
    name: 'SQL functions (pglite)',
    data: pg.data,
    app: buildApp(pg.data, shareLimit),
    storage: pg.storage,
    async makeAdmin(userId) {
      // Role changes are owner-only (guard trigger), which is what the test db session is.
      await pg.db.query(`update public.profiles set role = 'admin' where id = $1`, [userId]);
    },
    addUser: (name) => pg.addUser(name),
    async ageIdempotencyKeys(hours) {
      await pg.db.query(
        `update public.idempotency_keys set created_at = created_at - make_interval(hours => $1)`,
        [hours],
      );
    },
    async expire(txnId, what) {
      const table = what === 'otp' ? 'delivery_otps' : 'courier_links';
      await pg.db.query(
        `update public.${table} set expires_at = now() - interval '1 minute' where transaction_id = $1`,
        [txnId],
      );
    },
    async storedOtp(txnId) {
      const r = await pg.db.query<{ c: string }>(
        `select code_ciphertext as c from public.delivery_otps where transaction_id = $1`,
        [txnId],
      );
      return r.rows[0]?.c ?? null;
    },
    close: () => pg.db.close(),
  };
}

export const HARNESS_FACTORIES = [
  ['in-memory fake', createFakeHarness],
  ['SQL functions (pglite)', createPgHarness],
] as const;
