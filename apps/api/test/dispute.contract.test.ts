import { randomUUID } from 'node:crypto';
import { disputeViewSchema, transactionDetailSchema } from '@moneylock/shared';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { makeFlow } from './flow.js';
import { HARNESS_FACTORIES, type Harness, type TestUser } from './harness.js';

/** Phase 6: raising disputes and the party side. Runs against the fake and the real SQL. */
describe.each(HARNESS_FACTORIES)('disputes (%s)', (_name, factory) => {
  let h: Harness;
  let seller: TestUser;
  let buyer: TestUser;
  let carol: TestUser;
  let f: ReturnType<typeof makeFlow>;

  beforeAll(async () => {
    h = await factory();
    seller = await h.addUser('Sam Seller');
    buyer = await h.addUser('Bola Buyer');
    carol = await h.addUser('Carol Other');
    f = makeFlow(h, { seller, buyer });
  });
  afterAll(async () => {
    await h.close();
  });

  describe('who can raise one, and when', () => {
    it('lets the buyer raise from PAYMENT_SECURED, DISPATCHED and DELIVERED', async () => {
      for (const at of ['PAYMENT_SECURED', 'DISPATCHED', 'DELIVERED'] as const) {
        const t = await f.reach(at);
        const res = await f.api.raise(buyer, t.id, f.complaint);
        expect(res.status, at).toBe(201);
        const d = disputeViewSchema.parse(res.body);
        expect(d).toMatchObject({
          status: 'OPEN',
          raisedByRole: 'BUYER',
          myRole: 'BUYER',
          category: 'NOT_AS_DESCRIBED',
          transactionStatus: 'DISPUTED',
          outcome: null,
        });
        expect(d.reference).toMatch(/^DSP-[A-Z2-9]{6}$/);
        const txn = transactionDetailSchema.parse((await f.api.get(buyer, t.id)).body);
        expect(txn.status).toBe('DISPUTED');
        expect(txn.dispute).toMatchObject({ id: d.id, status: 'OPEN', raisedByRole: 'BUYER' });
        expect(txn.payment?.status).toBe('SECURED');
        expect(txn.timeline.at(-1)).toMatchObject({
          action: 'DISPUTE_RAISED',
          fromStatus: at,
          toStatus: 'DISPUTED',
          actorPartyRole: 'BUYER',
        });
      }
    });

    it('lets the seller raise from DISPATCHED and DELIVERED only', async () => {
      for (const at of ['DISPATCHED', 'DELIVERED'] as const) {
        const t = await f.reach(at);
        const res = await f.api.raise(seller, t.id, f.complaint);
        expect(res.status, at).toBe(201);
        expect(disputeViewSchema.parse(res.body).raisedByRole).toBe('SELLER');
      }
      for (const at of ['ACCEPTED', 'PAYMENT_SECURED'] as const) {
        const t = await f.reach(at);
        const res = await f.api.raise(seller, t.id, f.complaint);
        expect(res.status, at).toBe(409);
        expect(f.errorCode(res.body)).toBe('INVALID_TRANSITION');
      }
    });

    it('refuses the buyer before payment, and terminal or pending states', async () => {
      const accepted = await f.reach('ACCEPTED');
      const early = await f.api.raise(buyer, accepted.id, f.complaint);
      expect(early.status).toBe(409);
      expect(f.errorCode(early.body)).toBe('INVALID_TRANSITION');
      expect((await f.api.cancel(buyer, accepted.id)).status).toBe(200);
      expect((await f.api.raise(buyer, accepted.id, f.complaint)).status).toBe(409);

      const completed = await f.reach('DELIVERED');
      await f.api.inspect(buyer, completed.id, 'AS_EXPECTED');
      expect((await f.api.finalAccept(buyer, completed.id)).status).toBe(200);
      expect((await f.api.raise(buyer, completed.id, f.complaint)).status).toBe(409);
    });

    it('hides the transaction from non-parties', async () => {
      const t = await f.reach('DISPATCHED');
      const res = await f.api.raise(carol, t.id, f.complaint);
      expect(res.status).toBe(404);
      expect((await f.api.raise(buyer, randomUUID(), f.complaint)).status).toBe(404);
    });

    it('validates the category and description', async () => {
      const t = await f.reach('DISPATCHED');
      const short = await f.api.raise(buyer, t.id, { ...f.complaint, description: 'too short' });
      expect(short.status).toBe(422);
      const badCategory = await f.api.raise(buyer, t.id, { ...f.complaint, category: 'NOPE' });
      expect(badCategory.status).toBe(422);
      const extra = await f.api.raise(buyer, t.id, { ...f.complaint, status: 'RESOLVED' });
      expect(extra.status).toBe(422);
      const long = await f.api.raise(buyer, t.id, {
        ...f.complaint,
        description: 'x'.repeat(2001),
      });
      expect(long.status).toBe(422);
      const txn = transactionDetailSchema.parse((await f.api.get(buyer, t.id)).body);
      expect(txn.status).toBe('DISPATCHED');
      expect(txn.dispute).toBeNull();
    });

    it('requires an Idempotency-Key and replays the same response for a repeat', async () => {
      const t = await f.reach('DISPATCHED');
      const key = randomUUID();
      const first = await f.api.raise(buyer, t.id, f.complaint, key);
      const again = await f.api.raise(buyer, t.id, f.complaint, key);
      expect(first.status).toBe(201);
      expect(again.status).toBe(201);
      expect(again.body).toEqual(first.body);
    });
  });

  describe('one active dispute per transaction', () => {
    it('rejects a second dispute from either party with ACTIVE_DISPUTE', async () => {
      const t = await f.reach('DELIVERED');
      expect((await f.api.raise(buyer, t.id, f.complaint)).status).toBe(201);
      for (const u of [buyer, seller]) {
        const res = await f.api.raise(u, t.id, f.complaint);
        expect(res.status).toBe(409);
        expect(f.errorCode(res.body)).toBe('ACTIVE_DISPUTE');
      }
    });

    it('lets two simultaneous raises produce exactly one dispute', async () => {
      const t = await f.reach('DELIVERED');
      const results = await Promise.all([
        f.api.raise(buyer, t.id, f.complaint),
        f.api.raise(seller, t.id, f.complaint),
      ]);
      expect(results.map((r) => r.status).sort()).toEqual([201, 409]);
    });
  });

  describe('the transaction is frozen while disputed', () => {
    it('blocks dispatch, OTP verification, reissue, courier link, payment, cancel', async () => {
      const dispatched = await f.reach('DISPATCHED');
      const code = (await f.api.getOtp(buyer, dispatched.id)).body.code as string;
      const link = await f.api.issueLink(seller, dispatched.id);
      expect(link.status).toBe(201);
      const courierToken = link.body.token as string;
      expect((await f.api.raise(buyer, dispatched.id, f.complaint)).status).toBe(201);

      const verify = await f.api.verify(seller, dispatched.id, code);
      expect(verify.status).toBe(409);
      expect(f.errorCode(verify.body)).toBe('INVALID_TRANSITION');
      expect((await f.api.courierVerify(courierToken, code)).status).toBe(410);
      expect((await f.api.reissue(buyer, dispatched.id)).status).toBe(409);
      expect((await f.api.issueLink(seller, dispatched.id)).status).toBe(409);
      expect((await f.api.cancel(buyer, dispatched.id)).status).toBe(409);
      expect((await f.api.getOtp(buyer, dispatched.id)).status).toBe(409);

      const secured = await f.reach('PAYMENT_SECURED');
      expect((await f.api.raise(buyer, secured.id, f.complaint)).status).toBe(201);
      const dispatch = await f.api.dispatch(seller, secured.id);
      expect(dispatch.status).toBe(409);
      expect(f.errorCode(dispatch.body)).toBe('INVALID_TRANSITION');
      expect((await f.api.pay(buyer, secured.id)).status).toBe(409);

      const txn = transactionDetailSchema.parse((await f.api.get(buyer, dispatched.id)).body);
      expect(txn.status).toBe('DISPUTED');
      expect(txn.payment?.status).toBe('SECURED');
      expect(txn.deliveredAt).toBeNull();
    });

    it('blocks inspection and final acceptance with ACTIVE_DISPUTE', async () => {
      const t = await f.reach('DELIVERED');
      await f.api.inspect(buyer, t.id, 'AS_EXPECTED');
      expect((await f.api.raise(seller, t.id, f.complaint)).status).toBe(201);
      const accept = await f.api.finalAccept(buyer, t.id);
      expect(accept.status).toBe(409);
      expect(f.errorCode(accept.body)).toBe('ACTIVE_DISPUTE');
      const inspect = await f.api.inspect(buyer, t.id, 'AS_EXPECTED');
      expect(inspect.status).toBe(409);
      expect(f.errorCode(inspect.body)).toBe('ACTIVE_DISPUTE');
      const txn = transactionDetailSchema.parse((await f.api.get(buyer, t.id)).body);
      expect(txn.status).toBe('DISPUTED');
      expect(txn.payment?.status).toBe('SECURED');
    });
  });

  describe('reading and statements', () => {
    it('shows the dispute to both parties and to nobody else', async () => {
      const t = await f.reach('DELIVERED');
      const id = disputeViewSchema.parse((await f.api.raise(buyer, t.id, f.complaint)).body).id;
      for (const u of [buyer, seller]) {
        const res = await f.api.dispute(u, id);
        expect(res.status).toBe(200);
        expect(disputeViewSchema.parse(res.body).myRole).toBe(u === buyer ? 'BUYER' : 'SELLER');
      }
      expect((await f.api.dispute(carol, id)).status).toBe(404);
      expect((await f.api.dispute(buyer, randomUUID())).status).toBe(404);
      expect((await f.api.dispute(buyer, 'not-a-uuid')).status).toBe(404);
    });

    it('lets both parties add statements, in order, with their roles', async () => {
      const t = await f.reach('DELIVERED');
      const id = disputeViewSchema.parse((await f.api.raise(buyer, t.id, f.complaint)).body).id;
      expect(
        (await f.api.statement(seller, id, { body: 'The phone was fine when I packed it.' }))
          .status,
      ).toBe(201);
      const res = await f.api.statement(buyer, id, { body: 'Photos attached.' });
      expect(res.status).toBe(201);
      const d = disputeViewSchema.parse(res.body);
      expect(d.statements.map((s) => [s.authorRole, s.body])).toEqual([
        ['SELLER', 'The phone was fine when I packed it.'],
        ['BUYER', 'Photos attached.'],
      ]);
      const timeline = transactionDetailSchema.parse((await f.api.get(seller, t.id)).body).timeline;
      expect(timeline.filter((e) => e.action === 'DISPUTE_STATEMENT_ADDED')).toHaveLength(2);
    });

    it('rejects non-parties, empty and oversized statements, and unknown fields', async () => {
      const t = await f.reach('DELIVERED');
      const id = disputeViewSchema.parse((await f.api.raise(buyer, t.id, f.complaint)).body).id;
      expect((await f.api.statement(carol, id, { body: 'hi' })).status).toBe(404);
      expect((await f.api.statement(buyer, id, { body: '   ' })).status).toBe(422);
      expect((await f.api.statement(buyer, id, { body: 'x'.repeat(2001) })).status).toBe(422);
      expect(
        (await f.api.statement(buyer, id, { body: 'ok', kind: 'ADMIN_INTERNAL' })).status,
      ).toBe(422);
    });

    it('has no way to edit or delete a dispute or statement', async () => {
      const t = await f.reach('DELIVERED');
      const id = disputeViewSchema.parse((await f.api.raise(buyer, t.id, f.complaint)).body).id;
      for (const method of ['patch', 'put', 'delete'] as const) {
        const pending = request(h.app)[method](`/api/v1/disputes/${id}`);
        const res = await pending
          .set('Authorization', `Bearer ${buyer.token}`)
          .send({ description: 'changed' });
        expect([404, 405]).toContain(res.status);
      }
      const d = disputeViewSchema.parse((await f.api.dispute(buyer, id)).body);
      expect(d.description).toBe(f.complaint.description);
    });
  });

  describe('dispute evidence', () => {
    it('lets both parties upload while the dispute is active and shows it on the dispute', async () => {
      const t = await f.reach('DELIVERED');
      const id = disputeViewSchema.parse((await f.api.raise(buyer, t.id, f.complaint)).body).id;
      const mine = await f.uploadedAs(buyer, t.id);
      const theirs = await f.uploadedAs(seller, t.id, {
        context: 'DISPUTE',
        fileName: 'packed.mp4',
        mimeType: 'video/mp4',
        sizeBytes: 900_000,
      });
      const d = disputeViewSchema.parse((await f.api.dispute(seller, id)).body);
      expect(d.evidence.map((e) => [e.id, e.context, e.uploaderRole])).toEqual([
        [mine, 'DISPUTE', 'BUYER'],
        [theirs, 'DISPUTE', 'SELLER'],
      ]);
      expect((await f.api.evidenceUrl(seller, mine)).status).toBe(200);
      expect((await f.api.evidenceUrl(carol, mine)).status).toBe(404);
    });

    it('is refused without an active dispute and for non-parties', async () => {
      const t = await f.reach('DELIVERED');
      const none = await f.api.evidence(buyer, t.id, {
        context: 'DISPUTE',
        fileName: 'a.jpg',
        mimeType: 'image/jpeg',
        sizeBytes: 100,
      });
      expect(none.status).toBe(409);
      expect((await f.api.raise(buyer, t.id, f.complaint)).status).toBe(201);
      const outsider = await f.api.evidence(carol, t.id, {
        context: 'DISPUTE',
        fileName: 'a.jpg',
        mimeType: 'image/jpeg',
        sizeBytes: 100,
      });
      expect(outsider.status).toBe(404);
    });

    it('limits each person to 10 files per dispute and checks type and size', async () => {
      const t = await f.reach('DELIVERED');
      expect((await f.api.raise(buyer, t.id, f.complaint)).status).toBe(201);
      const body = {
        context: 'DISPUTE',
        fileName: 'a.jpg',
        mimeType: 'image/jpeg',
        sizeBytes: 100,
      };
      expect(
        (await f.api.evidence(buyer, t.id, { ...body, mimeType: 'application/pdf' })).status,
      ).toBe(422);
      expect(
        (await f.api.evidence(buyer, t.id, { ...body, sizeBytes: 11 * 1024 * 1024 })).status,
      ).toBe(422);
      for (let i = 0; i < 10; i += 1)
        expect((await f.api.evidence(buyer, t.id, body)).status).toBe(201);
      expect((await f.api.evidence(buyer, t.id, body)).status).toBe(422);
      expect((await f.api.evidence(seller, t.id, body)).status).toBe(201);
    });
  });
});
