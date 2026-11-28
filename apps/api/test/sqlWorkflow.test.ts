import { randomUUID } from 'node:crypto';
import type { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestDb } from './pg.js';

let db: PGlite;
const seller = randomUUID();
const buyer = randomUUID();
const other = randomUUID();

async function signUp(id: string, name: string) {
  await db.query(`insert into auth.users (id, email, raw_user_meta_data) values ($1, $2, $3)`, [
    id,
    `${id}@example.com`,
    JSON.stringify({ full_name: name }),
  ]);
}

let counter = 0;
async function sql<T = unknown>(text: string, params: unknown[] = []): Promise<T[]> {
  return (await db.query<T>(text, params)).rows;
}

async function createTxn(creatorRole: 'SELLER' | 'BUYER' = 'SELLER') {
  counter += 1;
  const rows = await sql<{ r: { id: string; share_token: string } }>(
    `select public.fn_create_transaction($1, $2, 'Phone', 'Nice', 500000, 'COURIER', null, 3, $3, $4) as r`,
    [creatorRole === 'SELLER' ? seller : buyer, creatorRole, `ML-T${counter}`, `tok-${counter}`],
  );
  return { id: rows[0]!.r.id, token: `tok-${counter}` };
}

async function audit(txn: string) {
  return sql<{
    action: string;
    actor_id: string | null;
    actor_party_role: string | null;
    from_status: string | null;
    to_status: string | null;
    metadata: Record<string, unknown>;
  }>(
    `select action, actor_id, actor_party_role, from_status, to_status, metadata
       from public.audit_log where transaction_id = $1 order by id`,
    [txn],
  );
}

beforeAll(async () => {
  db = await createTestDb();
  await signUp(seller, 'Sam Seller');
  await signUp(buyer, 'Bola Buyer');
  await signUp(other, 'Olu Other');
});
afterAll(async () => {
  await db.close();
});

describe('workflow function hardening', () => {
  it('every fn_* is SECURITY DEFINER with a pinned search_path', async () => {
    const rows = await sql<{ proname: string; prosecdef: boolean; proconfig: string[] | null }>(
      `select proname, prosecdef, proconfig from pg_proc
        where pronamespace = 'public'::regnamespace and proname like 'fn\\_%'`,
    );
    expect(rows.length).toBeGreaterThanOrEqual(13);
    for (const r of rows) {
      expect(r.prosecdef, r.proname).toBe(true);
      expect(r.proconfig?.join(','), r.proname).toMatch(/search_path=public, pg_temp/);
    }
  });

  it('is executable by service_role only', async () => {
    const t = await createTxn();
    const call = `select public.fn_get_transaction('${t.id}', '${seller}')`;
    for (const role of ['anon', 'authenticated']) {
      await db.exec(`set role ${role}`);
      try {
        await expect(db.query(call)).rejects.toThrow(/permission denied/i);
      } finally {
        await db.exec('reset role');
      }
    }
    await db.exec('set role service_role');
    try {
      await expect(db.query(call)).resolves.toBeDefined();
    } finally {
      await db.exec('reset role');
    }
  });

  it('internal helpers are not callable by API roles', async () => {
    await db.exec('set role service_role');
    try {
      await expect(
        db.query(`select public.write_audit(null, null, null, 'X', null, null)`),
      ).rejects.toThrow(/permission denied/i);
    } finally {
      await db.exec('reset role');
    }
  });
});

describe('audit logging', () => {
  it('writes an audit record in the same call as each change', async () => {
    const t = await createTxn();
    await sql(`select public.fn_accept_transaction($1, $2)`, [t.token, buyer]);
    await sql(`select public.fn_simulate_payment($1, $2, 'FAILURE', $3)`, [
      t.id,
      buyer,
      `SIM-F${counter}`,
    ]);
    await sql(`select public.fn_simulate_payment($1, $2, 'SUCCESS', $3)`, [
      t.id,
      buyer,
      `SIM-S${counter}`,
    ]);
    await sql(`select public.fn_mark_dispatched($1, $2, 'GIG', 'T1')`, [t.id, seller]);
    const log = await audit(t.id);
    expect(
      log.map((a) => [a.action, a.actor_id, a.actor_party_role, a.from_status, a.to_status]),
    ).toEqual([
      ['TRANSACTION_CREATED', seller, 'SELLER', null, 'PENDING_ACCEPTANCE'],
      ['TRANSACTION_ACCEPTED', buyer, 'BUYER', 'PENDING_ACCEPTANCE', 'ACCEPTED'],
      ['PAYMENT_ATTEMPT_FAILED', buyer, 'BUYER', 'ACCEPTED', 'ACCEPTED'],
      ['PAYMENT_SECURED', buyer, 'BUYER', 'ACCEPTED', 'PAYMENT_SECURED'],
      ['DISPATCHED', seller, 'SELLER', 'PAYMENT_SECURED', 'DISPATCHED'],
    ]);
  });

  it('records declines and cancellations', async () => {
    const t = await createTxn();
    await sql(`select public.fn_decline_transaction($1, $2)`, [t.token, other]);
    await sql(`select public.fn_cancel_transaction($1, $2)`, [t.id, seller]);
    const log = await audit(t.id);
    expect(log.map((a) => a.action)).toEqual([
      'TRANSACTION_CREATED',
      'TRANSACTION_DECLINED',
      'TRANSACTION_CANCELLED',
    ]);
    expect(log[1]).toMatchObject({ actor_id: other, actor_party_role: null });
    expect(log[2]).toMatchObject({ actor_party_role: 'SELLER', to_status: 'CANCELLED' });
  });

  it('writes nothing when a call is rejected', async () => {
    const t = await createTxn();
    const before = (await audit(t.id)).length;
    await expect(
      sql(`select public.fn_accept_transaction($1, $2)`, [t.token, seller]),
    ).rejects.toThrow(/ML:FORBIDDEN/);
    await expect(
      sql(`select public.fn_simulate_payment($1, $2, 'SUCCESS', 'SIM-X')`, [t.id, seller]),
    ).rejects.toThrow(/ML:INVALID_TRANSITION|ML:FORBIDDEN/);
    expect((await audit(t.id)).length).toBe(before);
  });

  it('never puts tokens or other secrets in audit metadata', async () => {
    const t = await createTxn();
    await sql(`select public.fn_accept_transaction($1, $2)`, [t.token, buyer]);
    await sql(`select public.fn_simulate_payment($1, $2, 'SUCCESS', $3)`, [
      t.id,
      buyer,
      `SIM-M${counter}`,
    ]);
    await sql(`select public.fn_mark_dispatched($1, $2, null, null)`, [t.id, seller]);
    const text = JSON.stringify(await audit(t.id));
    expect(text).not.toContain(t.token);
  });
});

describe('row locking and constraints', () => {
  it('the database itself refuses a second non-failed payment', async () => {
    const t = await createTxn();
    await sql(`select public.fn_accept_transaction($1, $2)`, [t.token, buyer]);
    await sql(`select public.fn_simulate_payment($1, $2, 'SUCCESS', $3)`, [
      t.id,
      buyer,
      `SIM-A${counter}`,
    ]);
    await expect(
      db.query(
        `insert into public.simulated_payments (transaction_id, reference, amount_kobo, status)
         values ($1, 'SIM-DUPLICATE', 500000, 'SECURED')`,
        [t.id],
      ),
    ).rejects.toThrow(/duplicate key/i);
  });

  it('the transaction FOR UPDATE lock is used by every mutating function', async () => {
    const rows = await sql<{ proname: string; prosrc: string }>(
      `select proname, prosrc from pg_proc
        where pronamespace = 'public'::regnamespace
          and proname in ('fn_accept_transaction','fn_decline_transaction','fn_cancel_transaction',
                          'fn_simulate_payment','fn_mark_dispatched')`,
    );
    expect(rows).toHaveLength(5);
    for (const r of rows) expect(r.prosrc, r.proname).toMatch(/for update/i);
  });

  it('terms cannot change after acceptance, even for the table owner', async () => {
    const t = await createTxn();
    await db.query(`update public.transactions set title = 'Edited while pending' where id = $1`, [
      t.id,
    ]);
    await sql(`select public.fn_accept_transaction($1, $2)`, [t.token, buyer]);
    for (const [col, value] of [
      ['title', `'Cheaper'`],
      ['description', `'Different'`],
      ['amount_kobo', '10000'],
      ['delivery_method', `'PICKUP'`],
      ['est_delivery_days', '1'],
      ['delivery_notes', `'new'`],
    ] as const) {
      await expect(
        db.query(`update public.transactions set ${col} = ${value} where id = $1`, [t.id]),
        col,
      ).rejects.toThrow(/cannot be changed after acceptance/);
    }
    // Workflow columns still move.
    await expect(
      sql(`select public.fn_simulate_payment($1, $2, 'SUCCESS', $3)`, [
        t.id,
        buyer,
        `SIM-B${counter}`,
      ]),
    ).resolves.toBeDefined();
  });
});

describe('idempotency functions', () => {
  const key = randomUUID();

  it('claims, replays, detects mismatches and in-progress requests', async () => {
    const claim = async (endpoint: string, hash: string) =>
      (
        await sql<{ r: { state: string; status?: number; body?: unknown } }>(
          `select public.fn_claim_idempotency_key($1, $2, $3, $4) as r`,
          [seller, key, endpoint, hash],
        )
      )[0]!.r;

    expect((await claim('POST /a', 'h1')).state).toBe('new');
    expect((await claim('POST /a', 'h1')).state).toBe('in_progress');
    await sql(`select public.fn_complete_idempotency_key($1, $2, 201, '{"ok":true}'::jsonb)`, [
      seller,
      key,
    ]);
    expect(await claim('POST /a', 'h1')).toEqual({
      state: 'replay',
      status: 201,
      body: { ok: true },
    });
    expect((await claim('POST /a', 'h2')).state).toBe('mismatch');
    expect((await claim('POST /b', 'h1')).state).toBe('mismatch');
  });

  it('releases only unfinished keys, and purges old ones', async () => {
    const k1 = randomUUID();
    const k2 = randomUUID();
    await sql(`select public.fn_claim_idempotency_key($1, $2, 'POST /a', 'h')`, [seller, k1]);
    await sql(`select public.fn_claim_idempotency_key($1, $2, 'POST /a', 'h')`, [seller, k2]);
    await sql(`select public.fn_complete_idempotency_key($1, $2, 200, '{}'::jsonb)`, [seller, k2]);
    await sql(`select public.fn_release_idempotency_key($1, $2)`, [seller, k1]);
    await sql(`select public.fn_release_idempotency_key($1, $2)`, [seller, k2]);
    const left = await sql<{ key: string }>(
      `select key from public.idempotency_keys where key in ($1, $2)`,
      [k1, k2],
    );
    expect(left.map((r) => r.key)).toEqual([k2]);

    await db.query(
      `update public.idempotency_keys set created_at = now() - interval '25 hours' where key = $1`,
      [k2],
    );
    const purged = await sql<{ n: number }>(`select public.fn_purge_idempotency_keys() as n`);
    expect(purged[0]!.n).toBeGreaterThanOrEqual(1);
    expect(await sql(`select 1 from public.idempotency_keys where key = $1`, [k2])).toHaveLength(0);
  });

  it('treats a key older than 24 hours as expired on claim', async () => {
    const k = randomUUID();
    await sql(`select public.fn_claim_idempotency_key($1, $2, 'POST /a', 'h')`, [seller, k]);
    await sql(`select public.fn_complete_idempotency_key($1, $2, 200, '{}'::jsonb)`, [seller, k]);
    await db.query(
      `update public.idempotency_keys set created_at = now() - interval '25 hours' where key = $1`,
      [k],
    );
    const r = await sql<{ r: { state: string } }>(
      `select public.fn_claim_idempotency_key($1, $2, 'POST /a', 'other') as r`,
      [seller, k],
    );
    expect(r[0]!.r.state).toBe('new');
  });
});

describe('reads', () => {
  it('fn_get_transaction returns null for non-parties and hides the share token from the counterparty', async () => {
    const t = await createTxn();
    await sql(`select public.fn_accept_transaction($1, $2)`, [t.token, buyer]);
    const asNon = await sql<{ r: unknown }>(`select public.fn_get_transaction($1, $2) as r`, [
      t.id,
      other,
    ]);
    expect(asNon[0]!.r).toBeNull();
    const asBuyer = await sql<{ r: { share_token: string | null } }>(
      `select public.fn_get_transaction($1, $2) as r`,
      [t.id, buyer],
    );
    expect(asBuyer[0]!.r.share_token).toBeNull();
    const asSeller = await sql<{ r: { share_token: string | null } }>(
      `select public.fn_get_transaction($1, $2) as r`,
      [t.id, seller],
    );
    expect(asSeller[0]!.r.share_token).toBe(t.token);
  });

  it('timeline excludes ADMIN-visibility events', async () => {
    const t = await createTxn();
    await db.query(
      `insert into public.audit_log (transaction_id, actor_type, action, visibility)
       values ($1, 'ADMIN', 'PARTY_INFO_VIEWED', 'ADMIN')`,
      [t.id],
    );
    const r = await sql<{ r: { timeline: { action: string }[] } }>(
      `select public.fn_get_transaction($1, $2) as r`,
      [t.id, seller],
    );
    expect(r[0]!.r.timeline.map((e) => e.action)).toEqual(['TRANSACTION_CREATED']);
  });
});
