import { randomUUID } from 'node:crypto';
import type { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { asUser, createTestDb } from './pg.js';

let db: PGlite;
const alice = randomUUID();
const bob = randomUUID();
const carol = randomUUID();
const admin = randomUUID();
let txnId: string;
let disputeId: string;

async function signUp(id: string, email: string, fullName: string | null) {
  const meta = fullName === null ? {} : { full_name: fullName };
  await db.query(`insert into auth.users (id, email, raw_user_meta_data) values ($1, $2, $3)`, [
    id,
    email,
    JSON.stringify(meta),
  ]);
}

async function expectDenied(
  promise: Promise<unknown>,
  pattern: RegExp = /permission denied|row-level security|not allowed|cannot be changed/i,
) {
  await expect(promise).rejects.toThrow(pattern);
}

async function asRole<T>(role: string, fn: () => Promise<T>): Promise<T> {
  await db.exec(`set role ${role}`);
  try {
    return await fn();
  } finally {
    await db.exec('reset role');
  }
}

beforeAll(async () => {
  db = await createTestDb();
  await signUp(alice, 'alice@example.com', 'Alice Seller');
  await signUp(bob, 'bob@example.com', 'Bob Buyer');
  await signUp(carol, 'carol@example.com', 'Carol Other');
  await signUp(admin, 'admin@example.com', 'Ada Admin');
  await db.query(`update public.profiles set role = 'admin' where id = $1`, [admin]);

  const t = await db.query<{ id: string }>(
    `insert into public.transactions
       (reference, share_token, creator_id, creator_role, seller_id, buyer_id, title, description,
        amount_kobo, delivery_method, est_delivery_days, status)
     values ('ML-TEST01', 'tok1', $1, 'SELLER', $1, $2, 'Phone', 'A phone', 500000, 'COURIER', 3, 'ACCEPTED')
     returning id`,
    [alice, bob],
  );
  txnId = t.rows[0]!.id;
  await db.query(
    `insert into public.audit_log (transaction_id, actor_type, action, visibility) values
       ($1, 'USER', 'PARTY_VISIBLE', 'PARTIES'), ($1, 'ADMIN', 'ADMIN_ONLY', 'ADMIN')`,
    [txnId],
  );
  const d = await db.query<{ id: string }>(
    `insert into public.disputes (reference, transaction_id, raised_by, raised_by_role, category, description)
     values ('DSP-TEST01', $1, $2, 'BUYER', 'DAMAGED', 'The screen was cracked on arrival.') returning id`,
    [txnId, bob],
  );
  disputeId = d.rows[0]!.id;
  await db.query(
    `insert into public.dispute_notes (dispute_id, author_id, kind, body) values
       ($1, $2, 'PARTY_STATEMENT', 'visible'), ($1, $3, 'ADMIN_INTERNAL', 'internal')`,
    [disputeId, bob, admin],
  );
  await db.query(
    `insert into public.delivery_otps (transaction_id, code_ciphertext, expires_at)
     values ($1, 'cipher', now() + interval '1 day')`,
    [txnId],
  );
});

afterAll(async () => {
  await db.close();
});

describe('migrations and sign-up trigger', () => {
  it('creates a profile with role user and copied email on sign-up', async () => {
    const { rows } = await db.query<{ role: string; email: string; full_name: string }>(
      `select role, email, full_name from public.profiles where id = $1`,
      [alice],
    );
    expect(rows[0]).toEqual({
      role: 'user',
      email: 'alice@example.com',
      full_name: 'Alice Seller',
    });
  });

  it('ignores a client-supplied role in sign-up metadata', async () => {
    const id = randomUUID();
    await db.query(`insert into auth.users (id, email, raw_user_meta_data) values ($1, $2, $3)`, [
      id,
      'sneaky@example.com',
      JSON.stringify({ full_name: 'Sneaky User', role: 'admin' }),
    ]);
    const { rows } = await db.query<{ role: string }>(
      `select role from public.profiles where id = $1`,
      [id],
    );
    expect(rows[0]?.role).toBe('user');
  });

  it('rejects sign-up with an invalid full name', async () => {
    await expect(signUp(randomUUID(), 'noname@example.com', null)).rejects.toThrow(/check/i);
    await expect(signUp(randomUUID(), 'short@example.com', 'A')).rejects.toThrow(/check/i);
  });

  it('enforces transaction table constraints', async () => {
    await expect(
      db.query(
        `insert into public.transactions (reference, share_token, creator_id, creator_role, seller_id, title,
           description, amount_kobo, delivery_method, est_delivery_days)
         values ('ML-BAD001', 'tokbad', $1, 'SELLER', $1, 'Phone', '', 5000, 'COURIER', 3)`,
        [alice],
      ),
    ).rejects.toThrow(/amount_kobo/);
    await expect(
      db.query(
        `insert into public.transactions (reference, share_token, creator_id, creator_role, seller_id, buyer_id,
           title, description, amount_kobo, delivery_method, est_delivery_days)
         values ('ML-BAD002', 'tokbad2', $1, 'SELLER', $1, $1, 'Phone', '', 50000, 'COURIER', 3)`,
        [alice],
      ),
    ).rejects.toThrow(/transactions_distinct_parties|violates check/);
  });

  it('allows only one active payment per transaction', async () => {
    await db.query(
      `insert into public.simulated_payments (transaction_id, reference, amount_kobo, status)
       values ($1, 'SIM-0000001', 500000, 'FAILED'), ($1, 'SIM-0000002', 500000, 'SECURED')`,
      [txnId],
    );
    await expect(
      db.query(
        `insert into public.simulated_payments (transaction_id, reference, amount_kobo, status)
         values ($1, 'SIM-0000003', 500000, 'SECURED')`,
        [txnId],
      ),
    ).rejects.toThrow(/duplicate key/);
  });
});

describe('row level security', () => {
  it('lets parties read their transaction but not other users', async () => {
    for (const id of [alice, bob]) {
      const rows = await asUser(db, id, () => db.query(`select id from public.transactions`));
      expect(rows.rows).toHaveLength(1);
    }
    const rows = await asUser(db, carol, () => db.query(`select id from public.transactions`));
    expect(rows.rows).toHaveLength(0);
  });

  it('lets admins read all transactions', async () => {
    const rows = await asUser(db, admin, () => db.query(`select id from public.transactions`));
    expect(rows.rows).toHaveLength(1);
  });

  it('limits profiles to the own row for users, all rows for admins', async () => {
    const own = await asUser(db, alice, () => db.query(`select id from public.profiles`));
    expect(own.rows).toEqual([{ id: alice }]);
    const all = await asUser(db, admin, () => db.query(`select id from public.profiles`));
    expect(all.rows.length).toBeGreaterThanOrEqual(4);
  });

  it('shows parties only PARTIES audit rows, and admins everything', async () => {
    const party = await asUser(db, bob, () =>
      db.query<{ action: string }>(`select action from public.audit_log`),
    );
    expect(party.rows.map((r) => r.action)).toEqual(['PARTY_VISIBLE']);
    const outsider = await asUser(db, carol, () => db.query(`select 1 from public.audit_log`));
    expect(outsider.rows).toHaveLength(0);
    const adm = await asUser(db, admin, () => db.query(`select 1 from public.audit_log`));
    expect(adm.rows).toHaveLength(2);
  });

  it('hides internal dispute notes from parties', async () => {
    const party = await asUser(db, alice, () =>
      db.query<{ kind: string }>(`select kind from public.dispute_notes`),
    );
    expect(party.rows.map((r) => r.kind)).toEqual(['PARTY_STATEMENT']);
    const outsider = await asUser(db, carol, () => db.query(`select 1 from public.dispute_notes`));
    expect(outsider.rows).toHaveLength(0);
    const disputes = await asUser(db, carol, () => db.query(`select 1 from public.disputes`));
    expect(disputes.rows).toHaveLength(0);
  });

  it('gives clients no access to OTPs, courier links or idempotency keys', async () => {
    for (const table of ['delivery_otps', 'courier_links', 'idempotency_keys']) {
      await expectDenied(asUser(db, bob, () => db.query(`select * from public.${table}`)));
      await expectDenied(asRole('anon', () => db.query(`select * from public.${table}`)));
    }
  });

  it('gives anon no access to any data', async () => {
    await expectDenied(asRole('anon', () => db.query(`select * from public.transactions`)));
  });

  it('prevents clients from writing to any table', async () => {
    const keyColumn: Record<string, string> = {
      delivery_otps: 'transaction_id',
      idempotency_keys: 'user_id',
      audit_log: 'action',
    };
    const tables = [
      'profiles',
      'transactions',
      'simulated_payments',
      'delivery_otps',
      'courier_links',
      'disputes',
      'dispute_notes',
      'evidence_files',
      'audit_log',
      'idempotency_keys',
    ];
    for (const role of ['authenticated', 'anon']) {
      for (const table of tables) {
        const col = keyColumn[table] ?? 'id';
        await expectDenied(
          asRole(role, () => db.exec(`insert into public.${table} default values`)),
        );
        await expectDenied(
          asRole(role, () => db.exec(`update public.${table} set ${col} = ${col}`)),
        );
        await expectDenied(asRole(role, () => db.exec(`delete from public.${table}`)));
      }
    }
  });

  it('prevents a user changing their own profile or role', async () => {
    await expectDenied(
      asUser(db, bob, () =>
        db.query(`update public.profiles set role = 'admin' where id = $1`, [bob]),
      ),
    );
    const { rows } = await db.query<{ role: string }>(
      `select role from public.profiles where id = $1`,
      [bob],
    );
    expect(rows[0]?.role).toBe('user');
  });
});

describe('profiles.role immutability', () => {
  it('rejects role changes from the service role', async () => {
    await expectDenied(
      asRole('service_role', () =>
        db.query(`update public.profiles set role = 'admin' where id = $1`, [bob]),
      ),
      /cannot be changed/i,
    );
  });

  it('allows the database owner to grant admin (supabase/admin-grant.sql)', async () => {
    await db.query(`update public.profiles set role = 'admin' where email = $1`, [
      'carol@example.com',
    ]);
    const { rows } = await db.query<{ role: string }>(
      `select role from public.profiles where id = $1`,
      [carol],
    );
    expect(rows[0]?.role).toBe('admin');
    await db.query(`update public.profiles set role = 'user' where id = $1`, [carol]);
  });

  it('lets the service role change other profile columns', async () => {
    await asRole('service_role', () =>
      db.query(`update public.profiles set full_name = 'Bob B' where id = $1`, [bob]),
    );
    const { rows } = await db.query<{ full_name: string }>(
      `select full_name from public.profiles where id = $1`,
      [bob],
    );
    expect(rows[0]?.full_name).toBe('Bob B');
  });
});

describe('append-only tables', () => {
  it('rejects UPDATE, DELETE and TRUNCATE on audit_log even for the owner', async () => {
    await expect(db.exec(`update public.audit_log set action = 'X'`)).rejects.toThrow(
      /append-only/,
    );
    await expect(db.exec(`delete from public.audit_log`)).rejects.toThrow(/append-only/);
    await expect(db.exec(`truncate public.audit_log`)).rejects.toThrow(/append-only/);
  });

  it('rejects UPDATE, DELETE and TRUNCATE on dispute_notes even for the owner', async () => {
    await expect(db.exec(`update public.dispute_notes set body = 'X'`)).rejects.toThrow(
      /append-only/,
    );
    await expect(db.exec(`delete from public.dispute_notes`)).rejects.toThrow(/append-only/);
    await expect(db.exec(`truncate public.dispute_notes`)).rejects.toThrow(/append-only/);
  });

  it('lets the service role append but not modify', async () => {
    await asRole('service_role', () =>
      db.query(`insert into public.audit_log (actor_type, action) values ('SYSTEM', 'TEST')`),
    );
    await expectDenied(
      asRole('service_role', () => db.exec(`update public.audit_log set action = 'X'`)),
    );
    await expectDenied(asRole('service_role', () => db.exec(`delete from public.dispute_notes`)));
  });
});
