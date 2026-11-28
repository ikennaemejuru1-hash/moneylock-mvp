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
