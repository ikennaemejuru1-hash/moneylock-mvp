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
    await sql(`select public.fn_mark_dispatched($1, $2, 'GIG', 'T1', 'ct')`, [t.id, seller]);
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
    await sql(`select public.fn_mark_dispatched($1, $2, null, null, 'ct')`, [t.id, seller]);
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

describe('delivery OTP functions (phase 4)', () => {
  async function dispatched(ciphertext = 'ct-1') {
    const t = await createTxn();
    await sql(`select public.fn_accept_transaction($1, $2)`, [t.token, buyer]);
    await sql(`select public.fn_simulate_payment($1, $2, 'SUCCESS', $3)`, [
      t.id,
      buyer,
      `SIM-${t.token}`,
    ]);
    await sql(`select public.fn_mark_dispatched($1, $2, null, null, $3)`, [
      t.id,
      seller,
      ciphertext,
    ]);
    return t;
  }

  async function issuedAt(txn: string) {
    const r = await sql<{ r: { issued_at: string } }>(
      `select public.fn_get_otp_for_check($1, $2, 'SELLER') as r`,
      [txn, seller],
    );
    return r[0]!.r.issued_at;
  }

  async function verify(txn: string, issued: string, matched: boolean) {
    const r = await sql<{ r: { outcome: string; attempts_remaining: number } }>(
      `select public.fn_verify_delivery_otp($1, $2, null, $3, $4) as r`,
      [txn, seller, issued, matched],
    );
    return r[0]!.r;
  }

  it('dispatch stores the ciphertext and a 7-day expiry in the same step', async () => {
    const t = await dispatched('sealed-code');
    const rows = await sql<{ code_ciphertext: string; days: number }>(
      `select code_ciphertext, round(extract(epoch from expires_at - now()) / 86400)::int as days
         from public.delivery_otps where transaction_id = $1`,
      [t.id],
    );
    expect(rows[0]).toMatchObject({ code_ciphertext: 'sealed-code', days: 7 });
    const log = await audit(t.id);
    expect(JSON.stringify(log)).not.toContain('sealed-code');
  });

  it('dispatch without a ciphertext fails and leaves the transaction PAYMENT_SECURED', async () => {
    const t = await createTxn();
    await sql(`select public.fn_accept_transaction($1, $2)`, [t.token, buyer]);
    await sql(`select public.fn_simulate_payment($1, $2, 'SUCCESS', $3)`, [
      t.id,
      buyer,
      `SIM-${t.token}`,
    ]);
    await expect(
      sql(`select public.fn_mark_dispatched($1, $2, null, null, '')`, [t.id, seller]),
    ).rejects.toThrow(/ML:BAD_REQUEST/);
    const r = await sql<{ status: string }>(
      `select status from public.transactions where id = $1`,
      [t.id],
    );
    expect(r[0]?.status).toBe('PAYMENT_SECURED');
  });

  it('a correct code only moves to DELIVERED: payment stays SECURED', async () => {
    const t = await dispatched();
    const r = await verify(t.id, await issuedAt(t.id), true);
    expect(r.outcome).toBe('OK');
    const txn = await sql<{
      status: string;
      inspection_result: string | null;
      completed_at: string | null;
    }>(`select status, inspection_result, completed_at from public.transactions where id = $1`, [
      t.id,
    ]);
    expect(txn[0]).toEqual({ status: 'DELIVERED', inspection_result: null, completed_at: null });
    const pay = await sql<{ status: string; released_at: string | null }>(
      `select status, released_at from public.simulated_payments where transaction_id = $1`,
      [t.id],
    );
    expect(pay[0]).toEqual({ status: 'SECURED', released_at: null });
    const log = await audit(t.id);
    expect(log.at(-1)).toMatchObject({ action: 'DELIVERY_VERIFIED', actor_party_role: 'SELLER' });
  });

  it('wrong codes persist the attempt count (not rolled back) and lock at 5', async () => {
    const t = await dispatched();
    const issued = await issuedAt(t.id);
    for (let i = 1; i <= 4; i += 1) {
      expect(await verify(t.id, issued, false)).toEqual({
        outcome: 'INCORRECT',
        attempts_remaining: 5 - i,
      });
    }
    expect(await verify(t.id, issued, false)).toEqual({ outcome: 'LOCKED', attempts_remaining: 0 });
    await expect(verify(t.id, issued, true)).rejects.toThrow(/ML:OTP_LOCKED/);
    const r = await sql<{ failed_attempts: number; locked_at: string | null }>(
      `select failed_attempts, locked_at from public.delivery_otps where transaction_id = $1`,
      [t.id],
    );
    expect(r[0]?.failed_attempts).toBe(5);
    expect(r[0]?.locked_at).not.toBeNull();
  });

  it('a verdict computed against a reissued code is rejected as stale', async () => {
    const t = await dispatched();
    const stale = await issuedAt(t.id);
    await sql(`select public.fn_reissue_otp($1, $2, 'ct-2')`, [t.id, buyer]);
    await expect(verify(t.id, stale, true)).rejects.toThrow(/ML:INVALID_TRANSITION/);
    const fresh = await issuedAt(t.id);
    expect(fresh).not.toBe(stale);
    expect((await verify(t.id, fresh, true)).outcome).toBe('OK');
  });

  it('actor checks use IS DISTINCT FROM: a stranger gets NOT_FOUND, never a crash', async () => {
    const t = await dispatched();
    const issued = await issuedAt(t.id);
    await expect(
      sql(`select public.fn_verify_delivery_otp($1, $2, null, $3, true)`, [t.id, other, issued]),
    ).rejects.toThrow(/ML:NOT_FOUND/);
    await expect(
      sql(`select public.fn_verify_delivery_otp($1, null, null, $2, true)`, [t.id, issued]),
    ).rejects.toThrow(/ML:NOT_FOUND/);
    await expect(sql(`select public.fn_reissue_otp($1, $2, 'x')`, [t.id, seller])).rejects.toThrow(
      /ML:FORBIDDEN/,
    );
    await expect(
      sql(`select public.fn_get_otp_for_check($1, $2, 'BUYER')`, [t.id, other]),
    ).rejects.toThrow(/ML:NOT_FOUND/);
  });

  it('the new mutating functions lock the transaction row and only service_role can run them', async () => {
    const rows = await sql<{ proname: string; prosrc: string }>(
      `select proname, prosrc from pg_proc
        where pronamespace = 'public'::regnamespace
          and proname in ('fn_reissue_otp','fn_verify_delivery_otp','fn_issue_courier_link','fn_revoke_courier_link')`,
    );
    expect(rows).toHaveLength(4);
    for (const r of rows) expect(r.prosrc, r.proname).toMatch(/for update/i);

    const t = await dispatched();
    const calls = [
      `select public.fn_get_otp_for_check('${t.id}', '${buyer}', 'BUYER')`,
      `select public.fn_get_otp_for_courier('x')`,
      `select public.fn_courier_view('x')`,
      `select public.courier_txn('x')`,
    ];
    for (const role of ['anon', 'authenticated']) {
      await db.exec(`set role ${role}`);
      try {
        for (const call of calls)
          await expect(db.query(call), call).rejects.toThrow(/permission denied/i);
      } finally {
        await db.exec('reset role');
      }
    }
  });

  it('delivery_otps and courier_links have no client policies or grants', async () => {
    const t = await dispatched();
    for (const role of ['anon', 'authenticated']) {
      await db.exec(`set role ${role}`);
      try {
        await expect(
          db.query(`select * from public.delivery_otps where transaction_id = '${t.id}'`),
        ).rejects.toThrow(/permission denied/i);
        await expect(db.query(`select * from public.courier_links`)).rejects.toThrow(
          /permission denied/i,
        );
      } finally {
        await db.exec('reset role');
      }
    }
  });
});

describe('inspection, final acceptance and evidence functions (phase 5)', () => {
  async function delivered() {
    const t = await createTxn();
    await sql(`select public.fn_accept_transaction($1, $2)`, [t.token, buyer]);
    await sql(`select public.fn_simulate_payment($1, $2, 'SUCCESS', $3)`, [
      t.id,
      buyer,
      `SIM-${t.token}`,
    ]);
    await sql(`select public.fn_mark_dispatched($1, $2, null, null, 'ct')`, [t.id, seller]);
    const o = await sql<{ r: { issued_at: string } }>(
      `select public.fn_get_otp_for_check($1, $2, 'SELLER') as r`,
      [t.id, seller],
    );
    await sql(`select public.fn_verify_delivery_otp($1, $2, null, $3, true)`, [
      t.id,
      seller,
      o[0]!.r.issued_at,
    ]);
    return t;
  }

  async function state(txn: string) {
    const r = await sql<{ status: string; pay: string | null; released: string | null }>(
      `select t.status, p.status as pay, p.released_at as released
         from public.transactions t
         left join public.simulated_payments p on p.transaction_id = t.id and p.status <> 'FAILED'
        where t.id = $1`,
      [txn],
    );
    return r[0]!;
  }

  it('final acceptance completes and releases in one step', async () => {
    const t = await delivered();
    await sql(`select public.fn_record_inspection($1, $2, 'AS_EXPECTED')`, [t.id, buyer]);
    await sql(`select public.fn_final_acceptance($1, $2)`, [t.id, buyer]);
    const s = await state(t.id);
    expect(s.status).toBe('COMPLETED');
    expect(s.pay).toBe('RELEASED');
    expect(s.released).not.toBeNull();
    const log = await audit(t.id);
    expect(log.map((e) => e.action).slice(-3)).toEqual([
      'DELIVERY_VERIFIED',
      'INSPECTION_RECORDED',
      'FINAL_ACCEPTANCE',
    ]);
  });

  it('is all or nothing: if the payment cannot be released, the transaction is not completed', async () => {
    const t = await delivered();
    await sql(`select public.fn_record_inspection($1, $2, 'AS_EXPECTED')`, [t.id, buyer]);
    await db.query(
      `update public.simulated_payments set status = 'REFUNDED' where transaction_id = $1`,
      [t.id],
    );
    await expect(sql(`select public.fn_final_acceptance($1, $2)`, [t.id, buyer])).rejects.toThrow(
      /ML:INVALID_TRANSITION/,
    );
    expect((await state(t.id)).status).toBe('DELIVERED');
  });

  it('refuses with the right code for each unmet condition', async () => {
    const t = await delivered();
    await expect(sql(`select public.fn_final_acceptance($1, $2)`, [t.id, buyer])).rejects.toThrow(
      /ML:INSPECTION_REQUIRED/,
    );
    await sql(`select public.fn_record_inspection($1, $2, 'PROBLEM_REPORTED')`, [t.id, buyer]);
    await expect(sql(`select public.fn_final_acceptance($1, $2)`, [t.id, buyer])).rejects.toThrow(
      /ML:INSPECTION_REQUIRED/,
    );
    await sql(`select public.fn_record_inspection($1, $2, 'AS_EXPECTED')`, [t.id, buyer]);
    await expect(sql(`select public.fn_final_acceptance($1, $2)`, [t.id, seller])).rejects.toThrow(
      /ML:FORBIDDEN/,
    );
    await expect(sql(`select public.fn_final_acceptance($1, $2)`, [t.id, other])).rejects.toThrow(
      /ML:NOT_FOUND/,
    );
    await expect(sql(`select public.fn_final_acceptance($1, null)`, [t.id])).rejects.toThrow(
      /ML:NOT_FOUND/,
    );
    await db.query(
      `insert into public.disputes (reference, transaction_id, raised_by, raised_by_role, category, description)
       values ('DSP-1', $1, $2, 'BUYER', 'OTHER', 'twenty characters of text')`,
      [t.id, buyer],
    );
    await expect(sql(`select public.fn_final_acceptance($1, $2)`, [t.id, buyer])).rejects.toThrow(
      /ML:ACTIVE_DISPUTE/,
    );
    expect((await state(t.id)).status).toBe('DELIVERED');
  });

  it('mutating functions lock the row and are service_role only', async () => {
    const rows = await sql<{ proname: string; prosrc: string }>(
      `select proname, prosrc from pg_proc
        where pronamespace = 'public'::regnamespace
          and proname in ('fn_record_inspection','fn_final_acceptance','fn_register_evidence')`,
    );
    expect(rows).toHaveLength(3);
    for (const r of rows) expect(r.prosrc, r.proname).toMatch(/for update/i);
    const t = await delivered();
    for (const role of ['anon', 'authenticated']) {
      await db.exec(`set role ${role}`);
      try {
        await expect(
          db.query(`select public.fn_final_acceptance('${t.id}', '${buyer}')`),
        ).rejects.toThrow(/permission denied/i);
        await expect(
          db.query(`select public.fn_get_evidence_access('${t.id}', '${buyer}', 'VIEW')`),
        ).rejects.toThrow(/permission denied/i);
      } finally {
        await db.exec('reset role');
      }
    }
  });

  async function register(
    txn: string,
    actor: string,
    id: string,
    mime = 'image/jpeg',
    size = 1000,
  ) {
    return sql(
      `select public.fn_register_evidence($1, $2, $3, 'INSPECTION', 'a.jpg', $4, $5, $6)`,
      [txn, actor, id, mime, size, `${txn}/${id}.jpg`],
    );
  }

  it('evidence: database enforces type, size and count even if the API is bypassed', async () => {
    const t = await delivered();
    await expect(register(t.id, buyer, randomUUID(), 'application/pdf')).rejects.toThrow(
      /ML:VALIDATION_FAILED/,
    );
    await expect(
      register(t.id, buyer, randomUUID(), 'image/jpeg', 10 * 1024 * 1024 + 1),
    ).rejects.toThrow(/ML:VALIDATION_FAILED/);
    await expect(
      register(t.id, buyer, randomUUID(), 'video/mp4', 50 * 1024 * 1024 + 1),
    ).rejects.toThrow(/ML:VALIDATION_FAILED/);
    await expect(register(t.id, seller, randomUUID())).rejects.toThrow(/ML:FORBIDDEN/);
    await expect(register(t.id, other, randomUUID())).rejects.toThrow(/ML:NOT_FOUND/);
    for (let i = 0; i < 10; i += 1) await register(t.id, buyer, randomUUID());
    await expect(register(t.id, buyer, randomUUID())).rejects.toThrow(/ML:EVIDENCE_LIMIT/);
  });

  it('evidence: abandoned pending uploads older than a day stop counting', async () => {
    const t = await delivered();
    for (let i = 0; i < 10; i += 1) await register(t.id, buyer, randomUUID());
    await db.query(
      `update public.evidence_files set created_at = now() - interval '25 hours' where transaction_id = $1`,
      [t.id],
    );
    await expect(register(t.id, buyer, randomUUID())).resolves.toBeDefined();
  });

  it('evidence: only parties see a file; an admin view is logged with ADMIN visibility', async () => {
    const t = await delivered();
    const id = randomUUID();
    await register(t.id, buyer, id);
    await expect(
      sql(`select public.fn_get_evidence_access($1, $2, 'VIEW')`, [id, buyer]),
    ).rejects.toThrow(/ML:NOT_FOUND/); // still pending
    await sql(`select public.fn_mark_evidence_available($1, $2, true)`, [id, buyer]);
    await sql(`select public.fn_get_evidence_access($1, $2, 'VIEW')`, [id, seller]);
    await expect(
      sql(`select public.fn_get_evidence_access($1, $2, 'VIEW')`, [id, other]),
    ).rejects.toThrow(/ML:NOT_FOUND/);

    const admin = randomUUID();
    await signUp(admin, 'Ada Admin');
    await db.query(`update public.profiles set role = 'admin' where id = $1`, [admin]);
    await sql(`select public.fn_get_evidence_access($1, $2, 'VIEW')`, [id, admin]);
    const rows = await sql<{ visibility: string; actor_type: string }>(
      `select visibility, actor_type from public.audit_log where transaction_id = $1 and action = 'EVIDENCE_VIEWED'`,
      [t.id],
    );
    expect(rows).toEqual([{ visibility: 'ADMIN', actor_type: 'ADMIN' }]);
    const view = await sql<{ r: { timeline: { action: string }[]; evidence: { id: string }[] } }>(
      `select public.fn_get_transaction($1, $2) as r`,
      [t.id, buyer],
    );
    expect(view[0]!.r.timeline.map((e) => e.action)).not.toContain('EVIDENCE_VIEWED');
    expect(view[0]!.r.evidence.map((e) => e.id)).toEqual([id]);
  });
});

describe('evidence bucket (phase 5.1)', () => {
  it('is private with a 50 MB cap and an allow-list of image and video types', async () => {
    const rows = await sql<{
      public: boolean;
      file_size_limit: string;
      allowed_mime_types: string[];
    }>(
      `select public, file_size_limit, allowed_mime_types from storage.buckets where id = 'evidence'`,
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]!.public).toBe(false);
    expect(Number(rows[0]!.file_size_limit)).toBe(50 * 1024 * 1024);
    expect([...rows[0]!.allowed_mime_types].sort()).toEqual(
      [
        'image/heic',
        'image/jpeg',
        'image/png',
        'image/webp',
        'video/mp4',
        'video/quicktime',
        'video/webm',
      ].sort(),
    );
  });

  it('has no policies that let anon or authenticated touch objects', async () => {
    const rows = await sql<{ policyname: string }>(
      `select policyname from pg_policies where schemaname = 'storage'`,
    );
    expect(rows).toEqual([]);
  });
});
