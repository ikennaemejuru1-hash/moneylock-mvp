import { randomUUID } from 'node:crypto';
import type { PGlite } from '@electric-sql/pglite';
import type { SupabaseClient } from '@supabase/supabase-js';
import {
  createSupabaseDataLayer,
  type AuthUser,
  type DataLayer,
  type Profile,
} from '../src/data/dataLayer.js';
import { FakeStorage } from './fakeStorage.js';
import { createTestDb } from './pg.js';

/**
 * Minimal stand-in for supabase-js `rpc` that runs the real SQL function in pglite as
 * service_role, inside a transaction (so a failing function rolls back, as in production).
 */
function pgRpcClient(db: PGlite): SupabaseClient {
  const client = {
    async rpc(fn: string, args: Record<string, unknown> = {}) {
      const names = Object.keys(args);
      const values = names.map((n) => {
        const v = args[n];
        return v !== null && typeof v === 'object' ? JSON.stringify(v) : v;
      });
      const call = names.map((n, i) => `${n} => $${i + 1}`).join(', ');
      try {
        const result = await db.transaction(async (tx) => {
          await tx.exec('set local role service_role');
          return tx.query<{ r: unknown }>(`select public.${fn}(${call}) as r`, values);
        });
        return { data: result.rows[0]?.r ?? null, error: null };
      } catch (error) {
        return { data: null, error: { message: error instanceof Error ? error.message : '' } };
      }
    },
  };
  return client as unknown as SupabaseClient;
}

export interface PgDataLayer {
  data: DataLayer;
  storage: FakeStorage;
  db: PGlite;
  addUser(name: string): Promise<{ id: string; token: string }>;
}

/**
 * The production Supabase DataLayer (its mapping code and the SQL functions) running against
 * pglite. Authentication is faked with a token table; everything else is real.
 */
export async function createPgDataLayer(): Promise<PgDataLayer> {
  const db = await createTestDb();
  const tokens = new Map<string, AuthUser>();
  const real = createSupabaseDataLayer(pgRpcClient(db));
  // The database is real; only Supabase Storage (an HTTP service) is replaced.
  const storage = new FakeStorage();

  const data: DataLayer = {
    ...real,
    ...storage.methods(),
    verifyAccessToken: (token: string) => Promise.resolve(tokens.get(token) ?? null),
    async getProfile(userId: string): Promise<Profile | null> {
      const r = await db.query<{
        id: string;
        full_name: string;
        email: string;
        role: 'user' | 'admin';
        created_at: string;
      }>(`select id, full_name, email, role, created_at from public.profiles where id = $1`, [
        userId,
      ]);
      const row = r.rows[0];
      if (!row) return null;
      return {
        id: row.id,
        fullName: row.full_name,
        email: row.email,
        role: row.role,
        createdAt: String(row.created_at),
      };
    },
  };

  return {
    data,
    storage,
    db,
    async addUser(name) {
      const id = randomUUID();
      const email = `${id}@example.com`;
      await db.query(`insert into auth.users (id, email, raw_user_meta_data) values ($1, $2, $3)`, [
        id,
        email,
        JSON.stringify({ full_name: name }),
      ]);
      const token = `token-${id}`;
      tokens.set(token, { id, email, emailVerified: true });
      return { id, token };
    },
  };
}
