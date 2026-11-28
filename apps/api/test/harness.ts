import { randomUUID } from 'node:crypto';
import type { Express } from 'express';
import { pino } from 'pino';
import { createApp } from '../src/app.js';
import { loadEnv } from '../src/config/env.js';
import type { DataLayer } from '../src/data/dataLayer.js';
import { FakeDataLayer } from './fakeDataLayer.js';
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
  });
}

export function createFakeHarness(shareLimit = SHARE_LIMIT): Harness {
  const fake = new FakeDataLayer();
  return {
    name: 'in-memory fake',
    data: fake,
    app: buildApp(fake, shareLimit),
    addUser(name) {
      const id = randomUUID();
      return Promise.resolve({ id, token: fake.addUser(id, { fullName: name }).token });
    },
    ageIdempotencyKeys: (hours) => fake.ageIdempotencyKeys(hours),
    close: () => Promise.resolve(),
  };
}

export async function createPgHarness(shareLimit = SHARE_LIMIT): Promise<Harness> {
  const pg = await createPgDataLayer();
  return {
    name: 'SQL functions (pglite)',
    data: pg.data,
    app: buildApp(pg.data, shareLimit),
    addUser: (name) => pg.addUser(name),
    async ageIdempotencyKeys(hours) {
      await pg.db.query(
        `update public.idempotency_keys set created_at = created_at - make_interval(hours => $1)`,
        [hours],
      );
    },
    close: () => pg.db.close(),
  };
}

export const HARNESS_FACTORIES = [
  ['in-memory fake', createFakeHarness],
  ['SQL functions (pglite)', createPgHarness],
] as const;
