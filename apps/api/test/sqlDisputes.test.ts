import { randomUUID } from 'node:crypto';
import type { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestDb } from './pg.js';

/** Dispute functions called directly, below the API, so the database rules stand on their own. */
let db: PGlite;
const seller = randomUUID();
const buyer = randomUUID();
const other = randomUUID();
const admin = randomUUID();

async function signUp(id: string, name: string) {
  await db.query(`insert into auth.users (id, email, raw_user_meta_data) values ($1, $2, $3)`, [
    id,
    `${id}@example.com`,
    JSON.stringify({ full_name: name }),
  ]);
}

async function sql<T = unknown>(text: string, params: unknown[] = []): Promise<T[]> {
  return (await db.query<T>(text, params)).rows;
}

let counter = 0;
/** A transaction in PAYMENT_SECURED (or DISPATCHED when `dispatch`). */
async function deal(dispatch = false) {
  counter += 1;
  const rows = await sql<{ r: { id: string } }>(
    `select public.fn_create_transaction($1, 'SELLER', 'Phone', 'Nice', 500000, 'COURIER', null, 3, $2, $3) as r`,
    [seller, `ML-D${counter}`, `dtok-${counter}`],
  );
  const id = rows[0]!.r.id;
  await sql(`select public.fn_accept_transaction($1, $2)`, [`dtok-${counter}`, buyer]);
  await sql(`select public.fn_simulate_payment($1, $2, 'SUCCESS', $3)`, [
    id,
    buyer,
    `SIM-D${counter}`,
  ]);
  if (dispatch)
    await sql(`select public.fn_mark_dispatched($1, $2, 'GIG', 'T1', 'ct')`, [id, seller]);
  return id;
}

const DESCRIPTION = 'The screen is cracked and it was not in the photos.';

function raise(txn: string, actor: string, ref = `DSP-T${(counter += 1)}`) {
  return sql<{ r: { id: string; status: string } }>(
    `select public.fn_raise_dispute($1, $2, 'DAMAGED', $3, $4) as r`,
    [txn, actor, DESCRIPTION, ref],
  );
}

beforeAll(async () => {
  db = await createTestDb();
  await signUp(seller, 'Sam Seller');
  await signUp(buyer, 'Bola Buyer');
  await signUp(other, 'Olu Other');
  await signUp(admin, 'Ada Admin');
  await db.query(`update public.profiles set role = 'admin' where id = $1`, [admin]);
});
afterAll(async () => {
  await db.close();
});

describe('fn_raise_dispute', () => {
  it('freezes the transaction, remembers where it was, and audits with the dispute id', async () => {
    const txn = await deal(true);
    const [row] = await raise(txn, buyer);
    expect(row!.r.status).toBe('OPEN');
    const [t] = await sql<{ status: string; pre_dispute_status: string }>(
      `select status, pre_dispute_status from public.transactions where id = $1`,
      [txn],
    );
    expect(t).toEqual({ status: 'DISPUTED', pre_dispute_status: 'DISPATCHED' });
    const [a] = await sql<{ dispute_id: string; visibility: string; from_status: string }>(
      `select dispute_id, visibility, from_status from public.audit_log
        where transaction_id = $1 and action = 'DISPUTE_RAISED'`,
      [txn],
    );
    expect(a).toEqual({ dispute_id: row!.r.id, visibility: 'PARTIES', from_status: 'DISPATCHED' });
  });

  it('treats an unset counterparty as a non-party instead of passing the check on NULL', async () => {
    counter += 1;
    const [c] = await sql<{ r: { id: string } }>(
      `select public.fn_create_transaction($1, 'SELLER', 'Phone', 'Nice', 500000, 'COURIER', null, 3, $2, $3) as r`,
      [seller, `ML-N${counter}`, `ntok-${counter}`],
    );
    await expect(raise(c!.r.id, other)).rejects.toThrow(/ML:NOT_FOUND/);
    await expect(raise(c!.r.id, seller)).rejects.toThrow(/ML:INVALID_TRANSITION/);
  });

  it('rolls everything back when it fails', async () => {
    const txn = await deal(false);
    await expect(raise(txn, seller)).rejects.toThrow(/ML:INVALID_TRANSITION/);
    const [n] = await sql<{ n: string }>(
      `select count(*) as n from public.disputes where transaction_id = $1`,
      [txn],
    );
    expect(Number(n!.n)).toBe(0);
  });

  it('is limited to one non-resolved dispute per transaction by the database itself', async () => {
    const txn = await deal(true);
    await raise(txn, buyer);
    await expect(
      db.query(
        `insert into public.disputes (reference, transaction_id, raised_by, raised_by_role, category, description)
         values ('DSP-DUP', $1, $2, 'SELLER', 'OTHER', $3)`,
        [txn, seller, DESCRIPTION],
      ),
    ).rejects.toThrow(/disputes_one_active_idx/);
  });
});

describe('statements', () => {
  it('are append-only and visible to parties only through the view', async () => {
    const txn = await deal(true);
    const [d] = await raise(txn, buyer);
    const id = d!.r.id;
    await sql(`select public.fn_add_dispute_note($1, $2, 'It is cracked')`, [id, buyer]);
    await expect(
      db.query(`update public.dispute_notes set body = 'changed' where dispute_id = $1`, [id]),
    ).rejects.toThrow();
    await expect(
      db.query(`delete from public.dispute_notes where dispute_id = $1`, [id]),
    ).rejects.toThrow();
    await expect(
      sql(`select public.fn_add_dispute_note($1, $2, 'hi')`, [id, other]),
    ).rejects.toThrow(/ML:NOT_FOUND/);
    const [view] = await sql<{ r: { statements: { body: string }[] } | null }>(
      `select public.fn_get_dispute($1, $2) as r`,
      [id, seller],
    );
    expect(view!.r!.statements.map((s) => s.body)).toEqual(['It is cracked']);
    const [outsider] = await sql<{ r: unknown }>(`select public.fn_get_dispute($1, $2) as r`, [
      id,
      other,
    ]);
    expect(outsider!.r).toBeNull();
  });
});

describe('function privileges', () => {
  it('keeps the dispute helpers away from API roles and the public functions on service_role', async () => {
    await db.exec('set role service_role');
    try {
      await expect(
        db.query(`select public.dispute_view('${randomUUID()}', '${buyer}')`),
      ).rejects.toThrow(/permission denied/i);
      await expect(
        db.query(`select public.fn_get_dispute('${randomUUID()}', '${buyer}')`),
      ).resolves.toBeDefined();
    } finally {
      await db.exec('reset role');
    }
    for (const role of ['anon', 'authenticated']) {
      await db.exec(`set role ${role}`);
      try {
        await expect(
          db.query(`select public.fn_get_dispute('${randomUUID()}', '${buyer}')`),
        ).rejects.toThrow(/permission denied/i);
      } finally {
        await db.exec('reset role');
      }
    }
  });
});

describe('admin functions (phase 7)', () => {
  const resolve = (dispute: string, actor: string, outcome = 'RELEASE_TO_SELLER') =>
    sql<{ r: { status: string; outcome: string } }>(
      `select public.fn_resolve_dispute($1, $2, $3, 'Decided after review.', 'Private note') as r`,
      [dispute, actor, outcome],
    );

  it('refuses every admin function for a non-admin, a missing actor and a party', async () => {
    const txn = await deal(true);
    const [d] = await raise(txn, buyer);
    const id = d!.r.id;
    for (const actor of [buyer, seller, other, null]) {
      await expect(resolve(id, actor as string)).rejects.toThrow(/ML:FORBIDDEN/);
      await expect(
        sql(`select public.fn_update_dispute_status($1, $2, 'UNDER_REVIEW')`, [id, actor]),
      ).rejects.toThrow(/ML:FORBIDDEN/);
      await expect(
        sql(`select public.fn_add_admin_note($1, $2, 'x')`, [id, actor]),
      ).rejects.toThrow(/ML:FORBIDDEN/);
      await expect(sql(`select public.fn_admin_case_file($1, $2)`, [id, actor])).rejects.toThrow(
        /ML:FORBIDDEN/,
      );
      await expect(sql(`select public.fn_admin_list_disputes($1)`, [actor])).rejects.toThrow(
        /ML:FORBIDDEN/,
      );
    }
    const [t] = await sql<{ status: string }>(
      `select status from public.transactions where id = $1`,
      [txn],
    );
    expect(t!.status).toBe('DISPUTED');
  });

  it('refuses an admin who is a party, even for the buyer or seller column', async () => {
    const txn = await deal(true);
    const [d] = await raise(txn, buyer);
    // Make the buyer an admin: the guard trigger only lets the owner change roles.
    await db.query(`update public.profiles set role = 'admin' where id = $1`, [buyer]);
    try {
      await expect(resolve(d!.r.id, buyer)).rejects.toThrow(/ML:FORBIDDEN/);
      await expect(resolve(d!.r.id, seller)).rejects.toThrow(/ML:FORBIDDEN/);
    } finally {
      await db.query(`update public.profiles set role = 'user' where id = $1`, [buyer]);
    }
  });

  it('resolves atomically: dispute, transaction, payment and audit records agree', async () => {
    const txn = await deal(true);
    const [d] = await raise(txn, seller);
    const [res] = await resolve(d!.r.id, admin, 'REFUND_TO_BUYER');
    expect(res!.r).toMatchObject({ status: 'RESOLVED', outcome: 'REFUND_TO_BUYER' });
    const [t] = await sql<{ status: string; pre: string | null; refunded_at: string | null }>(
      `select status, pre_dispute_status as pre, refunded_at from public.transactions where id = $1`,
      [txn],
    );
    expect(t!.status).toBe('REFUNDED');
    expect(t!.pre).toBeNull();
    expect(t!.refunded_at).not.toBeNull();
    const [p] = await sql<{ status: string; refunded_at: string | null }>(
      `select status, refunded_at from public.simulated_payments where transaction_id = $1`,
      [txn],
    );
    expect(p!.status).toBe('REFUNDED');
    expect(p!.refunded_at).not.toBeNull();
    const log = await sql<{ action: string; visibility: string; actor_type: string }>(
      `select action, visibility, actor_type from public.audit_log
        where transaction_id = $1 and dispute_id is not null order by id`,
      [txn],
    );
    expect(log.map((a) => [a.action, a.visibility, a.actor_type])).toEqual([
      ['DISPUTE_RAISED', 'PARTIES', 'USER'],
      ['ADMIN_NOTE_ADDED', 'ADMIN', 'ADMIN'],
      ['DISPUTE_RESOLVED', 'PARTIES', 'ADMIN'],
      ['PAYMENT_REFUNDED', 'PARTIES', 'ADMIN'],
    ]);
  });

  it('rolls the whole resolution back if the payment is not secured', async () => {
    const txn = await deal(true);
    const [d] = await raise(txn, buyer);
    await db.query(
      `update public.simulated_payments set status = 'RELEASED' where transaction_id = $1`,
      [txn],
    );
    await expect(resolve(d!.r.id, admin)).rejects.toThrow(/ML:INVALID_TRANSITION/);
    const [row] = await sql<{ status: string; n: number }>(
      `select d.status, (select count(*)::int from public.dispute_notes where dispute_id = d.id) as n
         from public.disputes d where d.id = $1`,
      [d!.r.id],
    );
    expect(row).toEqual({ status: 'OPEN', n: 0 });
  });

  it('records PARTY_INFO_VIEWED with ADMIN visibility when the case file is opened', async () => {
    const txn = await deal(true);
    const [d] = await raise(txn, buyer);
    await sql(`select public.fn_admin_case_file($1, $2)`, [d!.r.id, admin]);
    const [a] = await sql<{ visibility: string; actor_id: string; dispute_id: string }>(
      `select visibility, actor_id, dispute_id from public.audit_log
        where transaction_id = $1 and action = 'PARTY_INFO_VIEWED'`,
      [txn],
    );
    expect(a).toEqual({ visibility: 'ADMIN', actor_id: admin, dispute_id: d!.r.id });
    const [view] = await sql<{ r: { timeline: { action: string }[] } }>(
      `select public.fn_get_transaction($1, $2) as r`,
      [txn, buyer],
    );
    expect(view!.r.timeline.map((e) => e.action)).not.toContain('PARTY_INFO_VIEWED');
  });

  it('rejects other action names in fn_log_admin_access and keeps assert_admin internal', async () => {
    const txn = await deal(true);
    await expect(
      sql(`select public.fn_log_admin_access($1, $2, null, 'SOMETHING_ELSE')`, [admin, txn]),
    ).rejects.toThrow(/ML:BAD_REQUEST/);
    await db.exec('set role service_role');
    try {
      await expect(db.query(`select public.assert_admin('${admin}')`)).rejects.toThrow(
        /permission denied/i,
      );
    } finally {
      await db.exec('reset role');
    }
  });
});
