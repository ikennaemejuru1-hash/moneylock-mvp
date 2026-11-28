import { afterAll, describe, expect, it } from 'vitest';
import { createTestDb } from './pg.js';

describe('pglite test harness', () => {
  const dbPromise = createTestDb();
  afterAll(async () => (await dbPromise).close());

  it('runs a trivial statement', async () => {
    const db = await dbPromise;
    const r = await db.query<{ n: number }>('select 1 as n');
    expect(r.rows[0]?.n).toBe(1);
  });

  it('provides the auth stub', async () => {
    const db = await dbPromise;
    const r = await db.query<{ uid: string | null }>('select auth.uid() as uid');
    expect(r.rows[0]?.uid).toBeNull();
  });
});
