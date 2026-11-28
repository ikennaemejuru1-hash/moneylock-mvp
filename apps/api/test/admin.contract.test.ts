import { randomUUID } from 'node:crypto';
import {
  adminCaseFileSchema,
  adminDisputeListSchema,
  adminNoteSchema,
  disputeViewSchema,
  transactionDetailSchema,
  type DisputeView,
} from '@moneylock/shared';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { makeFlow } from './flow.js';
import { HARNESS_FACTORIES, type Harness, type TestUser } from './harness.js';

/** Phase 7: admin dispute management. Runs against the fake and the real SQL. */
describe.each(HARNESS_FACTORIES)('admin disputes (%s)', (_name, factory) => {
  let h: Harness;
  let seller: TestUser;
  let buyer: TestUser;
  let carol: TestUser;
  let admin: TestUser;
  let admin2: TestUser;
  let f: ReturnType<typeof makeFlow>;

  beforeAll(async () => {
    h = await factory();
    seller = await h.addUser('Sam Seller');
    buyer = await h.addUser('Bola Buyer');
    carol = await h.addUser('Carol Other');
    admin = await h.addUser('Ada Admin');
    admin2 = await h.addUser('Ade Admin');
    await h.makeAdmin(admin.id);
    await h.makeAdmin(admin2.id);
    f = makeFlow(h, { seller, buyer });
  });
  afterAll(async () => {
    await h.close();
  });

  /** A disputed transaction, raised by the buyer. */
  async function disputed(at: 'PAYMENT_SECURED' | 'DISPATCHED' | 'DELIVERED' = 'DELIVERED') {
    const t = await f.reach(at);
    const raised = await f.api.raise(buyer, t.id, f.complaint);
    expect(raised.status).toBe(201);
    return { txn: t.id, id: disputeViewSchema.parse(raised.body).id };
  }

  const resolution = {
    outcome: 'RELEASE_TO_SELLER',
    resolutionSummary: 'The seller provided proof that the item left in working order.',
  };

  async function detail(u: TestUser, txn: string) {
    return transactionDetailSchema.parse((await f.api.get(u, txn)).body);
  }

  describe('access control', () => {
    it('answers 401 without a token and 403 to every non-admin, on every admin endpoint', async () => {
      const { id } = await disputed();
      const unauthenticated = await request(h.app).get('/api/v1/admin/disputes');
      expect(unauthenticated.status).toBe(401);
      for (const u of [buyer, seller, carol]) {
        const responses = [
          await f.api.adminList(u),
          await f.api.adminCase(u, id),
          await f.api.adminStatus(u, id, { status: 'UNDER_REVIEW' }),
          await f.api.adminNote(u, id, { body: 'hello' }),
          await f.api.resolve(u, id, resolution),
        ];
        for (const r of responses) {
          expect(r.status).toBe(403);
          expect(f.errorCode(r.body)).toBe('FORBIDDEN');
        }
      }
      const unchanged = disputeViewSchema.parse((await f.api.dispute(buyer, id)).body);
      expect(unchanged.status).toBe('OPEN');
    });

    it('does not let an admin on the path through if the id is not a UUID', async () => {
      expect((await f.api.adminCase(admin, 'nope')).status).toBe(404);
      expect((await f.api.adminCase(admin, randomUUID())).status).toBe(404);
    });
  });

  describe('queue', () => {
    it('lists disputes oldest first with filters and pagination', async () => {
      const a = await disputed('DISPATCHED');
      const b = await disputed('DELIVERED');
      const c = await disputed('PAYMENT_SECURED');
      expect((await f.api.adminStatus(admin, b.id, { status: 'UNDER_REVIEW' })).status).toBe(200);

      const all = adminDisputeListSchema.parse((await f.api.adminList(admin)).body);
      const ids = all.items.map((i) => i.id);
      expect(ids.indexOf(a.id)).toBeLessThan(ids.indexOf(b.id));
      expect(ids.indexOf(b.id)).toBeLessThan(ids.indexOf(c.id));
      const first = all.items.find((i) => i.id === a.id);
      expect(first).toMatchObject({
        status: 'OPEN',
        category: 'NOT_AS_DESCRIBED',
        raisedByRole: 'BUYER',
        title: 'Used phone',
        amountKobo: 500_000,
      });

      const review = adminDisputeListSchema.parse(
        (await f.api.adminList(admin, '?status=UNDER_REVIEW')).body,
      );
      expect(review.items.map((i) => i.id)).toContain(b.id);
      expect(review.items.every((i) => i.status === 'UNDER_REVIEW')).toBe(true);

      const damaged = await f.api.adminList(admin, '?category=DAMAGED');
      expect(adminDisputeListSchema.parse(damaged.body).items).toEqual([]);

      const page1 = adminDisputeListSchema.parse((await f.api.adminList(admin, '?limit=2')).body);
      expect(page1.items).toHaveLength(2);
      expect(page1.nextCursor).not.toBeNull();
      const page2 = adminDisputeListSchema.parse(
        (await f.api.adminList(admin, `?limit=2&cursor=${page1.nextCursor}`)).body,
      );
      expect(page2.items.map((i) => i.id)).not.toContain(page1.items[0]!.id);
      expect(page2.items[0]!.id).not.toBe(page1.items[1]!.id);
      expect((await f.api.adminList(admin, '?cursor=garbage')).status).toBe(422);
      expect((await f.api.adminList(admin, '?status=NOPE')).status).toBe(422);
    });
  });

  describe('case file', () => {
    it('includes party contact details, every file and the full timeline, and logs the view', async () => {
      const t = await f.reach('DELIVERED');
      await f.uploadedAs(buyer, t.id, {
        context: 'INSPECTION',
        fileName: 'inspect.jpg',
        mimeType: 'image/jpeg',
        sizeBytes: 1000,
      });
      const id = disputeViewSchema.parse((await f.api.raise(buyer, t.id, f.complaint)).body).id;
      const evidence = await f.uploadedAs(seller, t.id);
      expect((await f.api.adminNote(admin, id, { body: 'Called the courier.' })).status).toBe(201);

      const res = await f.api.adminCase(admin, id);
      expect(res.status).toBe(200);
      const file = adminCaseFileSchema.parse(res.body);
      expect(file.buyer).toEqual({ name: 'Bola Buyer', email: `${buyer.id}@example.com` });
      expect(file.seller).toEqual({ name: 'Sam Seller', email: `${seller.id}@example.com` });
      expect(file.transaction).toMatchObject({
        status: 'DISPUTED',
        preDisputeStatus: 'DELIVERED',
        payment: { status: 'SECURED', amountKobo: 500_000 },
      });
      expect(file.evidence.map((e) => e.context).sort()).toEqual(['DISPUTE', 'INSPECTION']);
      expect(file.dispute.evidence.map((e) => e.id)).toEqual([evidence]);
      expect(file.adminNotes.map((n) => [n.authorName, n.body])).toEqual([
        ['Ada Admin', 'Called the courier.'],
      ]);
      const actions = file.timeline.map((e) => e.action);
      expect(actions).toContain('DELIVERY_VERIFIED');
      expect(actions).toContain('DISPUTE_RAISED');
      expect(actions).toContain('ADMIN_NOTE_ADDED');
      expect(file.timeline.find((e) => e.action === 'ADMIN_NOTE_ADDED')?.visibility).toBe('ADMIN');

      // The view itself is an audit event with ADMIN visibility.
      const again = adminCaseFileSchema.parse((await f.api.adminCase(admin2, id)).body);
      const views = again.timeline.filter((e) => e.action === 'PARTY_INFO_VIEWED');
      expect(views.length).toBeGreaterThanOrEqual(2);
      expect(views.every((e) => e.visibility === 'ADMIN' && e.actorType === 'ADMIN')).toBe(true);
    });

    it('keeps admin-only events and internal notes away from the parties', async () => {
      const { txn, id } = await disputed();
      await f.api.adminCase(admin, id);
      await f.api.adminNote(admin, id, { body: 'Internal only: buyer has prior disputes.' });
      for (const u of [buyer, seller]) {
        const timeline = (await detail(u, txn)).timeline.map((e) => e.action);
        expect(timeline).not.toContain('PARTY_INFO_VIEWED');
        expect(timeline).not.toContain('ADMIN_NOTE_ADDED');
        expect(timeline).not.toContain('EVIDENCE_VIEWED');
        const body = JSON.stringify((await f.api.dispute(u, id)).body);
        expect(body).not.toContain('Internal only');
      }
    });

    it('logs an admin opening dispute evidence, invisibly to the parties', async () => {
      const { txn, id } = await disputed();
      const evidence = await f.uploadedAs(buyer, txn);
      expect((await f.api.evidenceUrl(admin, evidence)).status).toBe(200);
      const file = adminCaseFileSchema.parse((await f.api.adminCase(admin, id)).body);
      expect(
        file.timeline.some((e) => e.action === 'EVIDENCE_VIEWED' && e.visibility === 'ADMIN'),
      ).toBe(true);
      expect((await detail(buyer, txn)).timeline.map((e) => e.action)).not.toContain(
        'EVIDENCE_VIEWED',
      );
    });
  });

  describe('status', () => {
    it('moves OPEN, UNDER_REVIEW, AWAITING_INFORMATION and back, visible to the parties', async () => {
      const { txn, id } = await disputed();
      for (const status of ['UNDER_REVIEW', 'AWAITING_INFORMATION', 'UNDER_REVIEW'] as const) {
        const res = await f.api.adminStatus(admin, id, { status });
        expect(res.status).toBe(200);
        expect(disputeViewSchema.parse(res.body).status).toBe(status);
        expect(disputeViewSchema.parse((await f.api.dispute(seller, id)).body).status).toBe(status);
      }
      const t = await detail(buyer, txn);
      expect(t.dispute?.status).toBe('UNDER_REVIEW');
      expect(t.status).toBe('DISPUTED');
      expect(t.timeline.filter((e) => e.action === 'DISPUTE_STATUS_CHANGED')).toHaveLength(3);
    });

    it('refuses moves the dispute state machine does not have, and RESOLVED', async () => {
      const { id } = await disputed();
      const same = await f.api.adminStatus(admin, id, { status: 'OPEN' });
      expect(same.status).toBe(409);
      expect(f.errorCode(same.body)).toBe('INVALID_TRANSITION');
      expect((await f.api.adminStatus(admin, id, { status: 'AWAITING_INFORMATION' })).status).toBe(
        409,
      );
      const resolved = await f.api.adminStatus(admin, id, { status: 'RESOLVED' });
      expect(resolved.status).toBe(422);
      expect((await f.api.adminStatus(admin, id, { status: 'NOPE' })).status).toBe(422);
      expect(
        (await f.api.adminStatus(admin, randomUUID(), { status: 'UNDER_REVIEW' })).status,
      ).toBe(404);
    });

    it('lets parties keep adding statements in every active status', async () => {
      const { id } = await disputed();
      await f.api.adminStatus(admin, id, { status: 'UNDER_REVIEW' });
      await f.api.adminStatus(admin, id, { status: 'AWAITING_INFORMATION' });
      expect((await f.api.statement(seller, id, { body: 'Here is my side.' })).status).toBe(201);
    });
  });

  describe('internal notes', () => {
    it('are returned to the admin, validated, and not available to parties', async () => {
      const { id } = await disputed();
      const res = await f.api.adminNote(admin, id, { body: 'Checked the tracking record.' });
      expect(res.status).toBe(201);
      expect(adminNoteSchema.parse(res.body)).toMatchObject({
        authorName: 'Ada Admin',
        body: 'Checked the tracking record.',
      });
      expect((await f.api.adminNote(admin, id, { body: '  ' })).status).toBe(422);
      expect((await f.api.adminNote(admin, id, { body: 'x'.repeat(2001) })).status).toBe(422);
      expect(
        (await f.api.adminNote(admin, id, { body: 'ok', kind: 'PARTY_STATEMENT' })).status,
      ).toBe(422);
      expect((await f.api.adminNote(admin, randomUUID(), { body: 'ok' })).status).toBe(404);
    });
  });

  describe('resolution outcomes', () => {
    it.each(['PAYMENT_SECURED', 'DISPATCHED', 'DELIVERED'] as const)(
      'RELEASE_TO_SELLER from %s completes the transaction and releases the payment',
      async (at) => {
        const { txn, id } = await disputed(at);
        const res = await f.api.resolve(admin, id, resolution);
        expect(res.status).toBe(200);
        const d = disputeViewSchema.parse(res.body);
        expect(d).toMatchObject({
          status: 'RESOLVED',
          outcome: 'RELEASE_TO_SELLER',
          resolutionSummary: resolution.resolutionSummary,
          transactionStatus: 'COMPLETED',
        });
        expect(d.resolvedAt).not.toBeNull();
        for (const u of [buyer, seller]) {
          const t = await detail(u, txn);
          expect(t.status).toBe('COMPLETED');
          expect(t.payment?.status).toBe('RELEASED');
          expect(t.completedAt).not.toBeNull();
          expect(t.dispute).toMatchObject({ status: 'RESOLVED', outcome: 'RELEASE_TO_SELLER' });
          expect(t.timeline.map((e) => e.action)).toEqual(
            expect.arrayContaining(['DISPUTE_RESOLVED', 'PAYMENT_RELEASED']),
          );
        }
      },
    );

    it.each(['PAYMENT_SECURED', 'DISPATCHED', 'DELIVERED'] as const)(
      'REFUND_TO_BUYER from %s refunds the payment and ends the transaction',
      async (at) => {
        const { txn, id } = await disputed(at);
        const res = await f.api.resolve(admin, id, { ...resolution, outcome: 'REFUND_TO_BUYER' });
        expect(res.status).toBe(200);
        expect(disputeViewSchema.parse(res.body).transactionStatus).toBe('REFUNDED');
        for (const u of [buyer, seller]) {
          const t = await detail(u, txn);
          expect(t.status).toBe('REFUNDED');
          expect(t.payment?.status).toBe('REFUNDED');
          expect(t.completedAt).toBeNull();
          expect(t.timeline.map((e) => e.action)).toContain('PAYMENT_REFUNDED');
        }
      },
    );

    it.each(['PAYMENT_SECURED', 'DISPATCHED', 'DELIVERED'] as const)(
      'RESUME_TRANSACTION restores %s and leaves the payment secured',
      async (at) => {
        const { txn, id } = await disputed(at);
        const res = await f.api.resolve(admin, id, {
          ...resolution,
          outcome: 'RESUME_TRANSACTION',
        });
        expect(res.status).toBe(200);
        const t = await detail(buyer, txn);
        expect(t.status).toBe(at);
        expect(t.payment?.status).toBe('SECURED');
        expect(t.dispute).toMatchObject({ status: 'RESOLVED', outcome: 'RESUME_TRANSACTION' });
      },
    );

    it('lets the resumed transaction carry on through the normal steps', async () => {
      const secured = await disputed('PAYMENT_SECURED');
      await f.api.resolve(admin, secured.id, { ...resolution, outcome: 'RESUME_TRANSACTION' });
      expect((await f.api.dispatch(seller, secured.txn)).status).toBe(200);

      const dispatched = await disputed('DISPATCHED');
      await f.api.resolve(admin, dispatched.id, { ...resolution, outcome: 'RESUME_TRANSACTION' });
      const code = (await f.api.getOtp(buyer, dispatched.txn)).body.code as string;
      expect((await f.api.verify(seller, dispatched.txn, code)).status).toBe(200);

      const delivered = await disputed('DELIVERED');
      await f.api.resolve(admin, delivered.id, { ...resolution, outcome: 'RESUME_TRANSACTION' });
      expect((await f.api.inspect(buyer, delivered.txn, 'AS_EXPECTED')).status).toBe(200);
      const done = await f.api.finalAccept(buyer, delivered.txn);
      expect(done.status).toBe(200);
      expect(transactionDetailSchema.parse(done.body).payment?.status).toBe('RELEASED');
    });

    it('allows a new dispute after a resume, and none after a terminal outcome', async () => {
      const first = await disputed('DISPATCHED');
      await f.api.resolve(admin, first.id, { ...resolution, outcome: 'RESUME_TRANSACTION' });
      const again = await f.api.raise(seller, first.txn, f.complaint);
      expect(again.status).toBe(201);
      const secondId = disputeViewSchema.parse(again.body).id;
      expect(secondId).not.toBe(first.id);
      const t = await detail(buyer, first.txn);
      expect(t.dispute?.id).toBe(secondId);

      await f.api.resolve(admin, secondId, resolution);
      const late = await f.api.raise(buyer, first.txn, f.complaint);
      expect(late.status).toBe(409);
    });

    it('works from every active status, including AWAITING_INFORMATION', async () => {
      const { txn, id } = await disputed();
      await f.api.adminStatus(admin, id, { status: 'UNDER_REVIEW' });
      await f.api.adminStatus(admin, id, { status: 'AWAITING_INFORMATION' });
      expect((await f.api.resolve(admin, id, resolution)).status).toBe(200);
      expect((await detail(buyer, txn)).status).toBe('COMPLETED');
    });

    it('shows the public summary to both parties and keeps the internal note private', async () => {
      const { id } = await disputed();
      const res = await f.api.resolve(admin, id, {
        ...resolution,
        internalNote: 'Internal: seller has a clean record.',
      });
      expect(res.status).toBe(200);
      for (const u of [buyer, seller]) {
        const d = disputeViewSchema.parse((await f.api.dispute(u, id)).body);
        expect(d.resolutionSummary).toBe(resolution.resolutionSummary);
        expect(JSON.stringify(d)).not.toContain('Internal:');
      }
      const file = adminCaseFileSchema.parse((await f.api.adminCase(admin, id)).body);
      expect(file.adminNotes.map((n) => n.body)).toEqual(['Internal: seller has a clean record.']);
    });

    it('freezes the dispute afterwards: no statements, notes, status changes or second resolution', async () => {
      const { id } = await disputed();
      expect((await f.api.resolve(admin, id, resolution)).status).toBe(200);
      expect((await f.api.statement(buyer, id, { body: 'late' })).status).toBe(409);
      expect((await f.api.adminNote(admin, id, { body: 'late' })).status).toBe(409);
      expect((await f.api.adminStatus(admin, id, { status: 'UNDER_REVIEW' })).status).toBe(409);
      const again = await f.api.resolve(admin, id, { ...resolution, outcome: 'REFUND_TO_BUYER' });
      expect(again.status).toBe(409);
      expect(f.errorCode(again.body)).toBe('INVALID_TRANSITION');
    });

    it('validates the request and needs an Idempotency-Key', async () => {
      const { txn, id } = await disputed();
      expect((await f.api.resolve(admin, id, { ...resolution, outcome: 'KEEP_IT' })).status).toBe(
        422,
      );
      expect((await f.api.resolve(admin, id, { outcome: 'RELEASE_TO_SELLER' })).status).toBe(422);
      expect(
        (await f.api.resolve(admin, id, { ...resolution, resolutionSummary: ' ' })).status,
      ).toBe(422);
      expect((await f.api.resolve(admin, id, { ...resolution, extra: 1 })).status).toBe(422);
      const noKey = await request(h.app)
        .post(`/api/v1/admin/disputes/${id}/resolve`)
        .set('Authorization', `Bearer ${admin.token}`)
        .send(resolution);
      expect(noKey.status).toBe(400);
      expect((await detail(buyer, txn)).status).toBe('DISPUTED');
    });

    it('replays the same response for a repeated Idempotency-Key', async () => {
      const { id } = await disputed();
      const key = randomUUID();
      const first = await f.api.resolve(admin, id, resolution, key);
      const again = await f.api.resolve(admin, id, resolution, key);
      expect(first.status).toBe(200);
      expect(again.status).toBe(200);
      expect(again.body).toEqual(first.body);
    });
  });

  describe('conflicts of interest', () => {
    it('stops an admin acting on a transaction they are a party to', async () => {
      const asBuyer = await f.reach('DELIVERED', { buyer: admin });
      const asSeller = await f.reach('DELIVERED', { seller: admin });
      const raisedByBuyer = await f.api.raise(admin, asBuyer.id, f.complaint);
      expect(raisedByBuyer.status).toBe(201);
      const own1 = disputeViewSchema.parse(raisedByBuyer.body).id;
      const own2 = disputeViewSchema.parse(
        (await f.api.raise(buyer, asSeller.id, f.complaint)).body,
      ).id;

      for (const id of [own1, own2]) {
        const res = await f.api.resolve(admin, id, resolution);
        expect(res.status).toBe(403);
        expect(f.errorCode(res.body)).toBe('FORBIDDEN');
        expect((await f.api.adminStatus(admin, id, { status: 'UNDER_REVIEW' })).status).toBe(403);
        expect((await f.api.adminNote(admin, id, { body: 'mine' })).status).toBe(403);
      }
      expect((await detail(admin, asBuyer.id)).status).toBe('DISPUTED');
      expect((await detail(buyer, asSeller.id)).status).toBe('DISPUTED');

      // A different admin can resolve both.
      expect((await f.api.resolve(admin2, own1, resolution)).status).toBe(200);
      expect((await f.api.resolve(admin2, own2, resolution)).status).toBe(200);
    });
  });

  describe('concurrency', () => {
    it('lets two admins resolve at once with exactly one success', async () => {
      const { txn, id } = await disputed();
      const results = await Promise.all([
        f.api.resolve(admin, id, resolution),
        f.api.resolve(admin2, id, { ...resolution, outcome: 'REFUND_TO_BUYER' }),
      ]);
      expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
      const winner = results.find((r) => r.status === 200)!;
      const outcome = (winner.body as DisputeView).outcome;
      const t = await detail(buyer, txn);
      expect(t.status).toBe(outcome === 'RELEASE_TO_SELLER' ? 'COMPLETED' : 'REFUNDED');
      expect(t.payment?.status).toBe(outcome === 'RELEASE_TO_SELLER' ? 'RELEASED' : 'REFUNDED');
      expect(t.timeline.filter((e) => e.action === 'DISPUTE_RESOLVED')).toHaveLength(1);
    });

    it('lets the same admin resolve twice with different keys, still once', async () => {
      const { id } = await disputed();
      const results = await Promise.all([
        f.api.resolve(admin, id, resolution),
        f.api.resolve(admin, id, resolution),
      ]);
      expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
    });
  });
});
