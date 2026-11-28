import { randomUUID } from 'node:crypto';
import {
  transactionDetailSchema,
  transactionListSchema,
  sharePreviewSchema,
  courierLinkIssuedSchema,
  courierViewSchema,
  deliveryOtpResponseSchema,
  evidenceItemSchema,
  evidenceUploadSchema,
  evidenceViewSchema,
  apiErrorBodySchema,
  transition,
  type Actor,
  type TxnAction,
  type TxnStatus,
} from '@moneylock/shared';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { decryptOtp } from '../src/lib/otp.js';
import { testEnvSource } from './helpers.js';
import { HARNESS_FACTORIES, type Harness, type TestUser } from './harness.js';

/**
 * The same suite runs against the in-memory fake and against the real SQL functions in pglite,
 * so the fake cannot drift from the database rules.
 */
describe.each(HARNESS_FACTORIES)('transaction workflow API (%s)', (_name, factory) => {
  let h: Harness;
  let seller: TestUser;
  let buyer: TestUser;
  let carol: TestUser;
  let dave: TestUser;

  beforeAll(async () => {
    h = await factory();
    seller = await h.addUser('Sam Seller');
    buyer = await h.addUser('Bola Buyer');
    carol = await h.addUser('Carol Other');
    dave = await h.addUser('Dave Other');
  });
  afterAll(async () => {
    await h.close();
  });

  const validBody = {
    creatorRole: 'SELLER',
    title: 'Used phone',
    description: 'Good condition, 128GB',
    amountKobo: 500_000,
    deliveryMethod: 'COURIER',
    deliveryNotes: 'Lagos only',
    estDeliveryDays: 3,
  };

  const api = {
    create: (u: TestUser, body: object = validBody, key: string = randomUUID()) =>
      request(h.app)
        .post('/api/v1/transactions')
        .set('Authorization', `Bearer ${u.token}`)
        .set('Idempotency-Key', key)
        .send(body),
    get: (u: TestUser, id: string) =>
      request(h.app).get(`/api/v1/transactions/${id}`).set('Authorization', `Bearer ${u.token}`),
    list: (u: TestUser, query: string) =>
      request(h.app).get(`/api/v1/transactions?${query}`).set('Authorization', `Bearer ${u.token}`),
    cancel: (u: TestUser, id: string) =>
      request(h.app)
        .post(`/api/v1/transactions/${id}/cancel`)
        .set('Authorization', `Bearer ${u.token}`)
        .send({}),
    share: (token: string) => request(h.app).get(`/api/v1/share/${token}`),
    accept: (u: TestUser, token: string, body: object = { acceptTerms: true }) =>
      request(h.app)
        .post(`/api/v1/share/${token}/accept`)
        .set('Authorization', `Bearer ${u.token}`)
        .send(body),
    decline: (u: TestUser, token: string) =>
      request(h.app)
        .post(`/api/v1/share/${token}/decline`)
        .set('Authorization', `Bearer ${u.token}`)
        .send({}),
    pay: (u: TestUser, id: string, outcome: string, key: string = randomUUID()) =>
      request(h.app)
        .post(`/api/v1/transactions/${id}/payment`)
        .set('Authorization', `Bearer ${u.token}`)
        .set('Idempotency-Key', key)
        .send({ outcome }),
    dispatch: (u: TestUser, id: string, body: object = {}) =>
      request(h.app)
        .post(`/api/v1/transactions/${id}/dispatch`)
        .set('Authorization', `Bearer ${u.token}`)
        .send(body),
    getOtp: (u: TestUser, id: string) =>
      request(h.app)
        .get(`/api/v1/transactions/${id}/delivery/otp`)
        .set('Authorization', `Bearer ${u.token}`),
    reissue: (u: TestUser, id: string) =>
      request(h.app)
        .post(`/api/v1/transactions/${id}/delivery/otp/reissue`)
        .set('Authorization', `Bearer ${u.token}`)
        .send({}),
    verify: (u: TestUser, id: string, otp: string) =>
      request(h.app)
        .post(`/api/v1/transactions/${id}/delivery/verify`)
        .set('Authorization', `Bearer ${u.token}`)
        .send({ otp }),
    issueLink: (u: TestUser, id: string) =>
      request(h.app)
        .post(`/api/v1/transactions/${id}/courier-link`)
        .set('Authorization', `Bearer ${u.token}`)
        .send({}),
    revokeLink: (u: TestUser, id: string) =>
      request(h.app)
        .delete(`/api/v1/transactions/${id}/courier-link`)
        .set('Authorization', `Bearer ${u.token}`),
    inspect: (u: TestUser, id: string, result: string) =>
      request(h.app)
        .post(`/api/v1/transactions/${id}/inspection`)
        .set('Authorization', `Bearer ${u.token}`)
        .send({ result }),
    finalAccept: (
      u: TestUser,
      id: string,
      key: string = randomUUID(),
      body: object = { confirm: true },
    ) =>
      request(h.app)
        .post(`/api/v1/transactions/${id}/final-acceptance`)
        .set('Authorization', `Bearer ${u.token}`)
        .set('Idempotency-Key', key)
        .send(body),
    evidence: (u: TestUser, id: string, body: object) =>
      request(h.app)
        .post(`/api/v1/transactions/${id}/evidence`)
        .set('Authorization', `Bearer ${u.token}`)
        .send(body),
    completeEvidence: (u: TestUser, evidenceId: string) =>
      request(h.app)
        .post(`/api/v1/evidence/${evidenceId}/complete`)
        .set('Authorization', `Bearer ${u.token}`)
        .send({}),
    evidenceUrl: (u: TestUser, evidenceId: string) =>
      request(h.app)
        .get(`/api/v1/evidence/${evidenceId}/url`)
        .set('Authorization', `Bearer ${u.token}`),
    courierView: (token: string) => request(h.app).get(`/api/v1/courier/${token}`),
    courierVerify: (token: string, otp: string) =>
      request(h.app).post(`/api/v1/courier/${token}/verify`).send({ otp }),
  };

  /** Creates a seller-created transaction and returns its id and share token. */
  async function created(creator: TestUser = seller, role: 'SELLER' | 'BUYER' = 'SELLER') {
    const res = await api.create(creator, { ...validBody, creatorRole: role });
    expect(res.status).toBe(201);
    const t = transactionDetailSchema.parse(res.body);
    return { id: t.id, token: t.shareToken ?? '' };
  }

  async function accepted() {
    const t = await created();
    expect((await api.accept(buyer, t.token)).status).toBe(200);
    return t;
  }

  async function secured() {
    const t = await accepted();
    expect((await api.pay(buyer, t.id, 'SUCCESS')).status).toBe(200);
    return t;
  }

  async function dispatched() {
    const t = await secured();
    expect((await api.dispatch(seller, t.id)).status).toBe(200);
    return t;
  }

  async function codeOf(t: { id: string }): Promise<string> {
    const res = await api.getOtp(buyer, t.id);
    expect(res.status).toBe(200);
    return deliveryOtpResponseSchema.parse(res.body).code;
  }

  async function delivered() {
    const t = await dispatched();
    expect((await api.verify(seller, t.id, await codeOf(t))).status).toBe(200);
    return t;
  }

  const photo = {
    context: 'INSPECTION',
    fileName: 'front.jpg',
    mimeType: 'image/jpeg',
    sizeBytes: 123_456,
  };

  /** Requests an upload URL, plays the browser, and completes. Returns the evidence id. */
  async function uploaded(t: { id: string }, body: object = photo) {
    const req = await api.evidence(buyer, t.id, body);
    expect(req.status).toBe(201);
    const up = evidenceUploadSchema.parse(req.body);
    const b = body as { sizeBytes: number; mimeType: string };
    h.storage.upload(up.uploadUrl, b.sizeBytes, b.mimeType);
    const done = await api.completeEvidence(buyer, up.evidenceId);
    expect(done.status).toBe(200);
    return up.evidenceId;
  }

  /** A 6-digit code that is not `code`. */
  const wrongCode = (code: string) => (code === '000000' ? '000001' : '000000');

  function errorCode(body: unknown): string {
    return apiErrorBodySchema.parse(body).error.code;
  }

  describe('create (Req 3)', () => {
    it('creates PENDING_ACCEPTANCE bound to the creator role and returns the share token', async () => {
      const res = await api.create(seller);
      expect(res.status).toBe(201);
      const t = transactionDetailSchema.parse(res.body);
      expect(t.status).toBe('PENDING_ACCEPTANCE');
      expect(t.myRole).toBe('SELLER');
      expect(t.isCreator).toBe(true);
      expect(t.sellerName).toBe('Sam Seller');
      expect(t.buyerName).toBeNull();
      expect(t.reference).toMatch(/^ML-[A-Z0-9]{8}$/);
      expect(t.shareToken).toMatch(/^[A-Za-z0-9_-]{43}$/);
      expect(t.timeline.map((e) => e.action)).toEqual(['TRANSACTION_CREATED']);
    });

    it('lets a buyer create with the BUYER role', async () => {
      const t = transactionDetailSchema.parse(
        (await api.create(buyer, { ...validBody, creatorRole: 'BUYER' })).body,
      );
      expect(t.myRole).toBe('BUYER');
      expect(t.buyerName).toBe('Bola Buyer');
      expect(t.sellerName).toBeNull();
    });

    it('returns 401 without a token', async () => {
      const res = await request(h.app)
        .post('/api/v1/transactions')
        .set('Idempotency-Key', randomUUID())
        .send(validBody);
      expect(res.status).toBe(401);
    });

    it.each([
      ['short title', { title: 'ab' }, 'title'],
      ['price too low', { amountKobo: 9_999 }, 'amountKobo'],
      ['price too high', { amountKobo: 1_000_000_001 }, 'amountKobo'],
      ['non-integer price', { amountKobo: 100.5 }, 'amountKobo'],
      ['non-NGN currency', { currency: 'USD' }, 'currency'],
      ['bad delivery method', { deliveryMethod: 'DRONE' }, 'deliveryMethod'],
      ['too many days', { estDeliveryDays: 61 }, 'estDeliveryDays'],
      ['long notes', { deliveryNotes: 'x'.repeat(501) }, 'deliveryNotes'],
    ])('returns 422 with a field error for %s and creates nothing', async (_n, patch, field) => {
      const before = await api.list(seller, 'as=SELLER&limit=50');
      const res = await api.create(seller, { ...validBody, ...patch });
      expect(res.status).toBe(422);
      const err = apiErrorBodySchema.parse(res.body).error;
      expect(err.code).toBe('VALIDATION_FAILED');
      expect(err.fields?.[field]?.length).toBeGreaterThan(0);
      const after = await api.list(seller, 'as=SELLER&limit=50');
      expect(transactionListSchema.parse(after.body).items).toHaveLength(
        transactionListSchema.parse(before.body).items.length,
      );
    });

    it('rejects unknown fields such as status or sellerId', async () => {
      expect((await api.create(seller, { ...validBody, status: 'COMPLETED' })).status).toBe(422);
      expect((await api.create(seller, { ...validBody, sellerId: buyer.id })).status).toBe(422);
    });

    it('returns 400 for malformed JSON', async () => {
      const res = await request(h.app)
        .post('/api/v1/transactions')
        .set('Authorization', `Bearer ${seller.token}`)
        .set('Idempotency-Key', randomUUID())
        .set('Content-Type', 'application/json')
        .send('{nope');
      expect(res.status).toBe(400);
    });
  });

  describe('idempotency (Req 3.6)', () => {
    it('returns the original result for a repeated key and creates one record', async () => {
      const key = randomUUID();
      const body = { ...validBody, title: `Idem ${key}` };
      const first = await api.create(seller, body, key);
      const second = await api.create(seller, body, key);
      expect(first.status).toBe(201);
      expect(second.status).toBe(201);
      expect(second.headers['idempotent-replay']).toBe('true');
      expect(second.body).toEqual(first.body);
      const list = transactionListSchema.parse((await api.list(seller, 'as=SELLER&limit=50')).body);
      expect(list.items.filter((t) => t.title === body.title)).toHaveLength(1);
    });

    it('handles two concurrent requests with the same key', async () => {
      const key = randomUUID();
      const body = { ...validBody, title: `Parallel ${key}` };
      const [a, b] = await Promise.all([
        api.create(seller, body, key),
        api.create(seller, body, key),
      ]);
      const statuses = [a.status, b.status].sort();
      // One creates; the other either replays it (201) or is told it is in progress (409).
      expect(statuses[0]).toBe(201);
      expect([201, 409]).toContain(statuses[1]);
      const list = transactionListSchema.parse((await api.list(seller, 'as=SELLER&limit=50')).body);
      expect(list.items.filter((t) => t.title === body.title)).toHaveLength(1);
    });

    it('returns 409 IDEMPOTENCY_KEY_REUSED when the body differs', async () => {
      const key = randomUUID();
      await api.create(seller, validBody, key);
      const res = await api.create(seller, { ...validBody, title: 'Something else' }, key);
      expect(res.status).toBe(409);
      expect(errorCode(res.body)).toBe('IDEMPOTENCY_KEY_REUSED');
    });

    it('scopes keys per user', async () => {
      const key = randomUUID();
      expect((await api.create(seller, validBody, key)).status).toBe(201);
      expect((await api.create(buyer, validBody, key)).status).toBe(201);
    });

    it('requires a UUID Idempotency-Key header', async () => {
      const none = await request(h.app)
        .post('/api/v1/transactions')
        .set('Authorization', `Bearer ${seller.token}`)
        .send(validBody);
      expect(none.status).toBe(400);
      expect((await api.create(seller, validBody, 'not-a-uuid')).status).toBe(400);
    });

    it('releases the key when the request fails, so a corrected retry works', async () => {
      const key = randomUUID();
      expect((await api.create(seller, { ...validBody, title: 'x' }, key)).status).toBe(422);
      expect((await api.create(seller, { ...validBody, title: 'Fixed title' }, key)).status).toBe(
        201,
      );
    });

    it('expires keys after 24 hours and purges them', async () => {
      const key = randomUUID();
      await api.create(seller, validBody, key);
      await h.ageIdempotencyKeys(25);
      expect(await h.data.purgeIdempotencyKeys(24)).toBeGreaterThan(0);
      const again = await api.create(seller, validBody, key);
      expect(again.status).toBe(201);
      expect(again.headers['idempotent-replay']).toBeUndefined();
    });
  });

  describe('share link (Req 4)', () => {
    it('shows a public summary without emails or internal ids', async () => {
      const t = await created();
      const res = await api.share(t.token);
      expect(res.status).toBe(200);
      const preview = sharePreviewSchema.parse(res.body);
      expect(preview).toMatchObject({
        title: 'Used phone',
        creatorName: 'Sam Seller',
        creatorRole: 'SELLER',
        status: 'PENDING_ACCEPTANCE',
      });
      const text = JSON.stringify(res.body);
      expect(text).not.toContain('@');
      expect(text).not.toContain(seller.id);
      expect(text).not.toContain(t.id);
      expect(text).not.toContain(t.token);
    });

    it('returns 404 for unknown and malformed tokens', async () => {
      expect((await api.share('A'.repeat(43))).status).toBe(404);
      expect((await api.share('short')).status).toBe(404);
    });
  });

  describe('accept (Req 5)', () => {
    it('lets the counterparty accept and binds them to the empty role', async () => {
      const t = await created();
      const res = await api.accept(buyer, t.token);
      expect(res.status).toBe(200);
      const detail = transactionDetailSchema.parse(res.body);
      expect(detail.status).toBe('ACCEPTED');
      expect(detail.myRole).toBe('BUYER');
      expect(detail.buyerName).toBe('Bola Buyer');
      expect(detail.sellerName).toBe('Sam Seller');
      expect(detail.acceptedAt).not.toBeNull();
      expect(detail.shareToken).toBeNull();
      expect(detail.actionNeeded).toBe('Pay now');
    });

    it('binds a seller when a buyer created the deal', async () => {
      const t = await created(buyer, 'BUYER');
      const detail = transactionDetailSchema.parse((await api.accept(seller, t.token)).body);
      expect(detail.myRole).toBe('SELLER');
      expect(detail.sellerName).toBe('Sam Seller');
      expect(detail.buyerName).toBe('Bola Buyer');
    });

    it('does not let the creator accept their own transaction', async () => {
      const t = await created();
      const res = await api.accept(seller, t.token);
      expect(res.status).toBe(403);
      expect(errorCode(res.body)).toBe('FORBIDDEN');
      const detail = transactionDetailSchema.parse((await api.get(seller, t.id)).body);
      expect(detail.status).toBe('PENDING_ACCEPTANCE');
    });

    it('requires the terms checkbox', async () => {
      const t = await created();
      expect((await api.accept(buyer, t.token, { acceptTerms: false })).status).toBe(422);
      expect((await api.accept(buyer, t.token, {})).status).toBe(422);
    });

    it('requires authentication', async () => {
      const t = await created();
      const res = await request(h.app).post(`/api/v1/share/${t.token}/accept`).send({
        acceptTerms: true,
      });
      expect(res.status).toBe(401);
    });

    it('gives exactly one winner when two users accept at once (409 for the other)', async () => {
      const t = await created();
      const [a, b] = await Promise.all([api.accept(carol, t.token), api.accept(dave, t.token)]);
      const statuses = [a.status, b.status].sort();
      expect(statuses).toEqual([200, 409]);
      const loser = a.status === 409 ? a : b;
      expect(errorCode(loser.body)).toBe('ALREADY_ACCEPTED');
      const winner = a.status === 200 ? carol : dave;
      const other = a.status === 200 ? dave : carol;
      expect((await api.get(winner, t.id)).status).toBe(200);
      expect((await api.get(other, t.id)).status).toBe(404);
    });

    it('rejects a later accept once both parties are bound', async () => {
      const t = await accepted();
      const res = await api.accept(carol, t.token);
      expect(res.status).toBe(409);
      expect(errorCode(res.body)).toBe('ALREADY_ACCEPTED');
    });

    it('returns 404 for an unknown share token', async () => {
      expect((await api.accept(buyer, 'A'.repeat(43))).status).toBe(404);
    });

    it('does not let a party edit terms after acceptance (no edit endpoint, terms unchanged)', async () => {
      const t = await accepted();
      const patch = await request(h.app)
        .patch(`/api/v1/transactions/${t.id}`)
        .set('Authorization', `Bearer ${seller.token}`)
        .send({ title: 'Cheaper', amountKobo: 10_000 });
      expect(patch.status).toBe(404);
      const detail = transactionDetailSchema.parse((await api.get(seller, t.id)).body);
      expect(detail.title).toBe('Used phone');
      expect(detail.amountKobo).toBe(500_000);
    });
  });

  describe('decline (Req 5.6)', () => {
    it('is recorded, does not bind the user and leaves the transaction pending', async () => {
      const t = await created();
      const res = await api.decline(carol, t.token);
      expect(res.status).toBe(200);
      expect(res.body).toEqual({ status: 'PENDING_ACCEPTANCE' });
      expect((await api.get(carol, t.id)).status).toBe(404);
      const detail = transactionDetailSchema.parse((await api.get(seller, t.id)).body);
      expect(detail.status).toBe('PENDING_ACCEPTANCE');
      expect(detail.buyerName).toBeNull();
      expect(detail.timeline.map((e) => e.action)).toContain('TRANSACTION_DECLINED');
      // The user can still accept afterwards.
      expect((await api.accept(carol, t.token)).status).toBe(200);
    });

    it('does not let the creator decline', async () => {
      const t = await created();
      expect((await api.decline(seller, t.token)).status).toBe(403);
    });

    it('is rejected once the transaction was accepted', async () => {
      const t = await accepted();
      expect((await api.decline(carol, t.token)).status).toBe(409);
    });
  });

  describe('visibility (Req 2.5)', () => {
    it('returns 404 for non-parties on detail, cancel, payment and dispatch', async () => {
      const t = await created();
      expect((await api.get(carol, t.id)).status).toBe(404);
      expect((await api.cancel(carol, t.id)).status).toBe(404);
      expect((await api.pay(carol, t.id, 'SUCCESS')).status).toBe(404);
      expect((await api.dispatch(carol, t.id)).status).toBe(404);
    });

    it('returns 404 for ids that are not UUIDs or do not exist', async () => {
      expect((await api.get(seller, 'not-a-uuid')).status).toBe(404);
      expect((await api.get(seller, randomUUID())).status).toBe(404);
    });

    it('only reveals the share token to the creator', async () => {
      const t = await accepted();
      expect(transactionDetailSchema.parse((await api.get(seller, t.id)).body).shareToken).toBe(
        t.token,
      );
      expect(
        transactionDetailSchema.parse((await api.get(buyer, t.id)).body).shareToken,
      ).toBeNull();
    });

    it('never exposes the counterparty id, email or other internals', async () => {
      const t = await accepted();
      const text = JSON.stringify((await api.get(buyer, t.id)).body);
      expect(text).not.toContain(seller.id);
      expect(text).not.toContain('@');
    });
  });

  describe('lists (Req 2)', () => {
    it('separates selling and buying, filters by status and paginates with a cursor', async () => {
      const lister = await h.addUser('Lena Lister');
      const mk = async (title: string) => {
        const res = await api.create(lister, { ...validBody, title });
        return transactionDetailSchema.parse(res.body);
      };
      const t1 = await mk('First item');
      const t2 = await mk('Second item');
      const t3 = await mk('Third item');
      await api.cancel(lister, t1.id);
      const asBuyer = await mk('Bought');
      void asBuyer;

      const selling = transactionListSchema.parse((await api.list(lister, 'as=SELLER')).body);
      expect(selling.items.map((t) => t.title)).toEqual([
        'Bought',
        'First item', // cancelling bumps updated_at
        'Third item',
        'Second item',
      ]);
      expect(selling.nextCursor).toBeNull();
      expect(
        transactionListSchema.parse((await api.list(lister, 'as=BUYER')).body).items,
      ).toHaveLength(0);

      const cancelled = transactionListSchema.parse(
        (await api.list(lister, 'as=SELLER&status=CANCELLED')).body,
      );
      expect(cancelled.items.map((t) => t.id)).toEqual([t1.id]);

      const page1 = transactionListSchema.parse((await api.list(lister, 'as=SELLER&limit=2')).body);
      expect(page1.items).toHaveLength(2);
      expect(page1.nextCursor).not.toBeNull();
      const page2 = transactionListSchema.parse(
        (await api.list(lister, `as=SELLER&limit=2&cursor=${page1.nextCursor}`)).body,
      );
      expect(page2.items).toHaveLength(2);
      expect(page2.nextCursor).toBeNull();
      const all = [...page1.items, ...page2.items].map((t) => t.id);
      expect(new Set(all).size).toBe(4);
      expect(all).toContain(t2.id);
      expect(all).toContain(t3.id);
    });

    it('shows each party only their own transactions and highlights actions', async () => {
      const t = await accepted();
      const buying = transactionListSchema.parse((await api.list(buyer, 'as=BUYER&limit=50')).body);
      const item = buying.items.find((i) => i.id === t.id);
      expect(item).toMatchObject({
        myRole: 'BUYER',
        counterpartyName: 'Sam Seller',
        actionNeeded: 'Pay now',
        status: 'ACCEPTED',
      });
      const stranger = transactionListSchema.parse(
        (await api.list(carol, 'as=BUYER&limit=50')).body,
      );
      expect(stranger.items.find((i) => i.id === t.id)).toBeUndefined();
      const asSeller = transactionListSchema.parse(
        (await api.list(carol, 'as=SELLER&limit=50')).body,
      );
      expect(asSeller.items.find((i) => i.id === t.id)).toBeUndefined();
    });

    it('validates query parameters', async () => {
      expect((await api.list(seller, 'as=ADMIN')).status).toBe(422);
      expect((await api.list(seller, 'as=BUYER&status=NOPE')).status).toBe(422);
      expect((await api.list(seller, 'as=BUYER&limit=500')).status).toBe(422);
      expect((await api.list(seller, 'as=BUYER&cursor=garbage')).status).toBe(422);
      expect((await api.list(seller, '')).status).toBe(422);
    });
  });

  describe('cancel (Req 5.7)', () => {
    it('lets the creator cancel while pending', async () => {
      const t = await created();
      const detail = transactionDetailSchema.parse((await api.cancel(seller, t.id)).body);
      expect(detail.status).toBe('CANCELLED');
      expect(detail.cancelledAt).not.toBeNull();
      // A cancelled transaction cannot be accepted.
      expect((await api.accept(buyer, t.token)).status).toBe(409);
    });

    it('lets either party cancel while ACCEPTED', async () => {
      const a = await accepted();
      expect(transactionDetailSchema.parse((await api.cancel(buyer, a.id)).body).status).toBe(
        'CANCELLED',
      );
      const b = await accepted();
      expect(transactionDetailSchema.parse((await api.cancel(seller, b.id)).body).status).toBe(
        'CANCELLED',
      );
    });

    it('is not available after payment or when already cancelled', async () => {
      const t = await secured();
      const res = await api.cancel(buyer, t.id);
      expect(res.status).toBe(409);
      expect(errorCode(res.body)).toBe('INVALID_TRANSITION');
      const c = await created();
      await api.cancel(seller, c.id);
      expect((await api.cancel(seller, c.id)).status).toBe(409);
    });
  });

  describe('simulated payment (Req 6)', () => {
    it('lets the buyer secure payment: SIM reference, PAYMENT_SECURED', async () => {
      const t = await accepted();
      const res = await api.pay(buyer, t.id, 'SUCCESS');
      expect(res.status).toBe(200);
      const detail = transactionDetailSchema.parse(res.body);
      expect(detail.status).toBe('PAYMENT_SECURED');
      expect(detail.payment).toMatchObject({ status: 'SECURED', amountKobo: 500_000 });
      expect(detail.payment?.reference).toMatch(/^SIM-[A-Z0-9]{8}$/);
      expect(detail.paidAt).not.toBeNull();
      expect(detail.actionNeeded).toBeNull();
    });

    it('only the buyer can pay: the seller gets 403, strangers 404', async () => {
      const t = await accepted();
      const res = await api.pay(seller, t.id, 'SUCCESS');
      expect(res.status).toBe(403);
      expect((await api.pay(carol, t.id, 'SUCCESS')).status).toBe(404);
      const detail = transactionDetailSchema.parse((await api.get(buyer, t.id)).body);
      expect(detail.status).toBe('ACCEPTED');
      expect(detail.payment).toBeNull();
    });

    it('cannot pay before acceptance or after cancellation', async () => {
      const pending = await created(buyer, 'BUYER');
      const res = await api.pay(buyer, pending.id, 'SUCCESS');
      expect(res.status).toBe(409);
      expect(errorCode(res.body)).toBe('INVALID_TRANSITION');
      const t = await accepted();
      await api.cancel(buyer, t.id);
      expect((await api.pay(buyer, t.id, 'SUCCESS')).status).toBe(409);
    });

    it('failure records an attempt and keeps the transaction ACCEPTED', async () => {
      const t = await accepted();
      const res = await api.pay(buyer, t.id, 'FAILURE');
      expect(res.status).toBe(200);
      const detail = transactionDetailSchema.parse(res.body);
      expect(detail.status).toBe('ACCEPTED');
      expect(detail.payment).toMatchObject({ status: 'FAILED' });
      expect(detail.failedPaymentAttempts).toBe(1);
      expect(detail.timeline.map((e) => e.action)).toContain('PAYMENT_ATTEMPT_FAILED');
      // The buyer can retry and succeed.
      const retry = transactionDetailSchema.parse((await api.pay(buyer, t.id, 'SUCCESS')).body);
      expect(retry.status).toBe('PAYMENT_SECURED');
      expect(retry.payment?.status).toBe('SECURED');
      expect(retry.failedPaymentAttempts).toBe(1);
    });

    it('a second successful payment is impossible (409 PAYMENT_ALREADY_SECURED)', async () => {
      const t = await secured();
      const res = await api.pay(buyer, t.id, 'SUCCESS');
      expect(res.status).toBe(409);
      expect(errorCode(res.body)).toBe('PAYMENT_ALREADY_SECURED');
      expect((await api.pay(buyer, t.id, 'FAILURE')).status).toBe(409);
    });

    it('concurrent payments with different keys yield one success and one 409', async () => {
      const t = await accepted();
      const [a, b] = await Promise.all([
        api.pay(buyer, t.id, 'SUCCESS'),
        api.pay(buyer, t.id, 'SUCCESS'),
      ]);
      expect([a.status, b.status].sort()).toEqual([200, 409]);
      const loser = a.status === 409 ? a : b;
      expect(errorCode(loser.body)).toBe('PAYMENT_ALREADY_SECURED');
      const detail = transactionDetailSchema.parse((await api.get(buyer, t.id)).body);
      expect(detail.timeline.filter((e) => e.action === 'PAYMENT_SECURED')).toHaveLength(1);
    });

    it('a retry with the same idempotency key replays the first result', async () => {
      const t = await accepted();
      const key = randomUUID();
      const first = await api.pay(buyer, t.id, 'SUCCESS', key);
      const second = await api.pay(buyer, t.id, 'SUCCESS', key);
      expect(second.status).toBe(200);
      expect(second.headers['idempotent-replay']).toBe('true');
      expect(second.body).toEqual(first.body);
    });

    it('requires an Idempotency-Key and a valid outcome', async () => {
      const t = await accepted();
      const noKey = await request(h.app)
        .post(`/api/v1/transactions/${t.id}/payment`)
        .set('Authorization', `Bearer ${buyer.token}`)
        .send({ outcome: 'SUCCESS' });
      expect(noKey.status).toBe(400);
      expect((await api.pay(buyer, t.id, 'MAYBE')).status).toBe(422);
    });
  });

  describe('dispatch (Req 7)', () => {
    it('lets the seller dispatch after payment, recording carrier and tracking', async () => {
      const t = await secured();
      const res = await api.dispatch(seller, t.id, {
        carrier: 'GIG Logistics',
        trackingRef: 'GIG123',
      });
      expect(res.status).toBe(200);
      const detail = transactionDetailSchema.parse(res.body);
      expect(detail.status).toBe('DISPATCHED');
      expect(detail.carrier).toBe('GIG Logistics');
      expect(detail.trackingRef).toBe('GIG123');
      expect(detail.dispatchedAt).not.toBeNull();
      expect(detail.timeline.map((e) => e.action)).toEqual([
        'TRANSACTION_CREATED',
        'TRANSACTION_ACCEPTED',
        'PAYMENT_SECURED',
        'DISPATCHED',
      ]);
    });

    it('allows dispatch without carrier details', async () => {
      const t = await secured();
      const detail = transactionDetailSchema.parse((await api.dispatch(seller, t.id)).body);
      expect(detail.carrier).toBeNull();
      expect(detail.trackingRef).toBeNull();
    });

    it('is not possible before payment', async () => {
      const t = await accepted();
      const res = await api.dispatch(seller, t.id);
      expect(res.status).toBe(409);
      expect(errorCode(res.body)).toBe('INVALID_TRANSITION');
      await api.pay(buyer, t.id, 'FAILURE');
      expect((await api.dispatch(seller, t.id)).status).toBe(409);
      const detail = transactionDetailSchema.parse((await api.get(seller, t.id)).body);
      expect(detail.status).toBe('ACCEPTED');
    });

    it('only the seller can dispatch', async () => {
      const t = await secured();
      expect((await api.dispatch(buyer, t.id)).status).toBe(403);
      expect((await api.dispatch(carol, t.id)).status).toBe(404);
      expect(transactionDetailSchema.parse((await api.get(buyer, t.id)).body).status).toBe(
        'PAYMENT_SECURED',
      );
    });

    it('cannot be repeated and validates carrier and tracking length', async () => {
      const t = await secured();
      expect((await api.dispatch(seller, t.id, { carrier: 'x'.repeat(81) })).status).toBe(422);
      expect((await api.dispatch(seller, t.id, { trackingRef: 'x'.repeat(81) })).status).toBe(422);
      expect((await api.dispatch(seller, t.id)).status).toBe(200);
      expect((await api.dispatch(seller, t.id)).status).toBe(409);
    });

    it('highlights the seller action once payment is secured', async () => {
      const t = await secured();
      const list = transactionListSchema.parse((await api.list(seller, 'as=SELLER&limit=50')).body);
      expect(list.items.find((i) => i.id === t.id)?.actionNeeded).toBe('Mark dispatched');
    });
  });

  describe('delivery code and courier link (Req 8, 9)', () => {
    const key = testEnvSource().OTP_ENCRYPTION_KEY;

    it('issues the code at dispatch, stored only as ciphertext', async () => {
      const t = await dispatched();
      const code = await codeOf(t);
      expect(code).toMatch(/^\d{6}$/);
      const stored = await h.storedOtp(t.id);
      expect(stored).not.toBeNull();
      expect(stored).not.toContain(code);
      expect(decryptOtp(stored ?? '', key)).toBe(code);
      const detail = transactionDetailSchema.parse((await api.get(seller, t.id)).body);
      expect(detail.deliveryCode).toMatchObject({ failedAttempts: 0, attemptsRemaining: 5 });
      expect(JSON.stringify(detail)).not.toContain(code);
    });

    it('only the buyer can view the code, and it is never cached', async () => {
      const t = await dispatched();
      const ok = await api.getOtp(buyer, t.id);
      expect(ok.headers['cache-control']).toContain('no-store');
      expect((await api.getOtp(seller, t.id)).status).toBe(403);
      expect((await api.getOtp(carol, t.id)).status).toBe(404);
    });

    it('is not available before dispatch', async () => {
      const t = await secured();
      expect((await api.getOtp(buyer, t.id)).status).toBe(409);
    });

    it('correct code moves to DELIVERED only: payment stays SECURED, no inspection, no completion', async () => {
      const t = await dispatched();
      const res = await api.verify(seller, t.id, await codeOf(t));
      expect(res.status).toBe(200);
      const detail = transactionDetailSchema.parse(res.body);
      expect(detail.status).toBe('DELIVERED');
      expect(detail.deliveredAt).not.toBeNull();
      expect(detail.payment?.status).toBe('SECURED');
      expect(detail.deliveryCode).toBeNull();
      const actions = detail.timeline.map((e) => e.action);
      expect(actions.at(-1)).toBe('DELIVERY_VERIFIED');
      expect(actions).not.toContain('FINAL_ACCEPTANCE');
      expect(actions).not.toContain('INSPECTION_RECORDED');
    });

    it('only the seller can enter the code', async () => {
      const t = await dispatched();
      const code = await codeOf(t);
      expect((await api.verify(buyer, t.id, code)).status).toBe(403);
      expect((await api.verify(carol, t.id, code)).status).toBe(404);
      expect(transactionDetailSchema.parse((await api.get(buyer, t.id)).body).status).toBe(
        'DISPATCHED',
      );
    });

    it('validates the code format', async () => {
      const t = await dispatched();
      expect((await api.verify(seller, t.id, '12345')).status).toBe(422);
      expect((await api.verify(seller, t.id, 'abcdef')).status).toBe(422);
    });

    it('counts wrong codes, reports attempts left, and locks at 5', async () => {
      const t = await dispatched();
      const bad = wrongCode(await codeOf(t));
      for (let i = 1; i <= 4; i += 1) {
        const res = await api.verify(seller, t.id, bad);
        expect(res.status).toBe(422);
        expect(errorCode(res.body)).toBe('OTP_INCORRECT');
        expect(res.body.error.message).toContain(
          `${5 - i} ${5 - i === 1 ? 'attempt' : 'attempts'}`,
        );
      }
      const locked = await api.verify(seller, t.id, bad);
      expect(locked.status).toBe(422);
      expect(errorCode(locked.body)).toBe('OTP_LOCKED');
      // Even the correct code is refused once locked.
      const right = await api.verify(seller, t.id, await codeOf(t));
      expect(errorCode(right.body)).toBe('OTP_LOCKED');
      const detail = transactionDetailSchema.parse((await api.get(buyer, t.id)).body);
      expect(detail.status).toBe('DISPATCHED');
      expect(detail.deliveryCode).toMatchObject({ locked: true, attemptsRemaining: 0 });
    });

    it('rejects an expired code with 410 OTP_EXPIRED', async () => {
      const t = await dispatched();
      const code = await codeOf(t);
      await h.expire(t.id, 'otp');
      const res = await api.verify(seller, t.id, code);
      expect(res.status).toBe(410);
      expect(errorCode(res.body)).toBe('OTP_EXPIRED');
    });

    it('reissue gives a new code, invalidates the old one and resets the counter', async () => {
      const t = await dispatched();
      const old = await codeOf(t);
      for (let i = 0; i < 5; i += 1) await api.verify(seller, t.id, wrongCode(old));
      expect(errorCode((await api.verify(seller, t.id, old)).body)).toBe('OTP_LOCKED');

      expect((await api.reissue(seller, t.id)).status).toBe(403);
      expect((await api.reissue(carol, t.id)).status).toBe(404);
      const res = await api.reissue(buyer, t.id);
      expect(res.status).toBe(200);
      expect(transactionDetailSchema.parse(res.body).deliveryCode).toMatchObject({
        locked: false,
        failedAttempts: 0,
      });
      const fresh = await codeOf(t);
      if (fresh !== old) {
        const stale = await api.verify(seller, t.id, old);
        expect(errorCode(stale.body)).toBe('OTP_INCORRECT');
      }
      expect((await api.verify(seller, t.id, fresh)).status).toBe(200);
    });

    it('a second correct submission after delivery is a 409', async () => {
      const t = await dispatched();
      const code = await codeOf(t);
      const [a, b] = await Promise.all([
        api.verify(seller, t.id, code),
        api.verify(seller, t.id, code),
      ]);
      expect([a.status, b.status].sort()).toEqual([200, 409]);
    });

    it('is blocked once the transaction is no longer DISPATCHED', async () => {
      const t = await delivered();
      expect((await api.verify(seller, t.id, '123456')).status).toBe(409);
      expect((await api.getOtp(buyer, t.id)).status).toBe(409);
      expect((await api.reissue(buyer, t.id)).status).toBe(409);
    });

    describe('courier link', () => {
      it('only the seller can issue it, and only while DISPATCHED', async () => {
        const early = await secured();
        expect((await api.issueLink(seller, early.id)).status).toBe(409);
        const t = await dispatched();
        expect((await api.issueLink(buyer, t.id)).status).toBe(403);
        expect((await api.issueLink(carol, t.id)).status).toBe(404);
        const res = await api.issueLink(seller, t.id);
        expect(res.status).toBe(201);
        courierLinkIssuedSchema.parse(res.body);
      });

      it('shows a courier only the title and the buyer first name', async () => {
        const t = await dispatched();
        const { token } = courierLinkIssuedSchema.parse((await api.issueLink(seller, t.id)).body);
        const res = await api.courierView(token);
        expect(res.status).toBe(200);
        expect(courierViewSchema.parse(res.body)).toEqual({
          title: 'Used phone',
          buyerFirstName: 'Bola',
        });
        expect(Object.keys(res.body).sort()).toEqual(['buyerFirstName', 'title']);
      });

      it('lets the courier verify the code: DELIVERED only, link then stops working', async () => {
        const t = await dispatched();
        const { token } = courierLinkIssuedSchema.parse((await api.issueLink(seller, t.id)).body);
        const res = await api.courierVerify(token, await codeOf(t));
        expect(res.status).toBe(200);
        expect(res.body).toEqual({ delivered: true });
        const detail = transactionDetailSchema.parse((await api.get(buyer, t.id)).body);
        expect(detail.status).toBe('DELIVERED');
        expect(detail.payment?.status).toBe('SECURED');
        expect(detail.timeline.at(-1)?.action).toBe('DELIVERY_VERIFIED');
        expect((await api.courierView(token)).status).toBe(410);
        expect((await api.courierVerify(token, '123456')).status).toBe(410);
      });

      it('shares the failed-attempt counter with the seller', async () => {
        const t = await dispatched();
        const { token } = courierLinkIssuedSchema.parse((await api.issueLink(seller, t.id)).body);
        const bad = wrongCode(await codeOf(t));
        await api.verify(seller, t.id, bad);
        await api.verify(seller, t.id, bad);
        await api.courierVerify(token, bad);
        await api.courierVerify(token, bad);
        const last = await api.courierVerify(token, bad);
        expect(errorCode(last.body)).toBe('OTP_LOCKED');
        expect(errorCode((await api.verify(seller, t.id, bad)).body)).toBe('OTP_LOCKED');
      });

      it('a new link revokes the previous one, and the seller can revoke', async () => {
        const t = await dispatched();
        const first = courierLinkIssuedSchema.parse((await api.issueLink(seller, t.id)).body);
        const second = courierLinkIssuedSchema.parse((await api.issueLink(seller, t.id)).body);
        expect(second.token).not.toBe(first.token);
        expect((await api.courierView(first.token)).status).toBe(410);
        expect((await api.courierView(second.token)).status).toBe(200);
        expect((await api.revokeLink(buyer, t.id)).status).toBe(403);
        expect((await api.revokeLink(seller, t.id)).status).toBe(200);
        expect((await api.courierView(second.token)).status).toBe(410);
        expect((await api.revokeLink(seller, t.id)).status).toBe(409);
      });

      it('expires, and an unknown token is 404', async () => {
        const t = await dispatched();
        const { token } = courierLinkIssuedSchema.parse((await api.issueLink(seller, t.id)).body);
        await h.expire(t.id, 'courier');
        const res = await api.courierView(token);
        expect(res.status).toBe(410);
        expect(errorCode(res.body)).toBe('LINK_EXPIRED');
        expect((await api.courierView('C'.repeat(43))).status).toBe(404);
        expect((await api.courierView('short')).status).toBe(404);
      });

      it('stops working once the seller has verified the code', async () => {
        const t = await dispatched();
        const { token } = courierLinkIssuedSchema.parse((await api.issueLink(seller, t.id)).body);
        await api.verify(seller, t.id, await codeOf(t));
        expect((await api.courierView(token)).status).toBe(410);
      });

      it('only the seller sees the active link state on the transaction', async () => {
        const t = await dispatched();
        await api.issueLink(seller, t.id);
        const mine = transactionDetailSchema.parse((await api.get(seller, t.id)).body);
        const theirs = transactionDetailSchema.parse((await api.get(buyer, t.id)).body);
        expect(mine.courierLink).not.toBeNull();
        expect(theirs.courierLink).toBeNull();
      });
    });
  });

  describe('inspection (Req 10)', () => {
    it('lets the buyer answer, as its own audit event, without changing the status', async () => {
      const t = await delivered();
      const res = await api.inspect(buyer, t.id, 'AS_EXPECTED');
      expect(res.status).toBe(200);
      const detail = transactionDetailSchema.parse(res.body);
      expect(detail.status).toBe('DELIVERED');
      expect(detail.inspectionResult).toBe('AS_EXPECTED');
      expect(detail.inspectedAt).not.toBeNull();
      expect(detail.payment?.status).toBe('SECURED');
      const actions = detail.timeline.map((e) => e.action);
      expect(actions.slice(-2)).toEqual(['DELIVERY_VERIFIED', 'INSPECTION_RECORDED']);
      const verified = detail.timeline.find((e) => e.action === 'DELIVERY_VERIFIED');
      const inspected = detail.timeline.find((e) => e.action === 'INSPECTION_RECORDED');
      expect(verified?.createdAt).not.toBe(inspected?.createdAt);
    });

    it('verifying the code alone records no inspection', async () => {
      const t = await delivered();
      const detail = transactionDetailSchema.parse((await api.get(buyer, t.id)).body);
      expect(detail.inspectionResult).toBeNull();
      expect(detail.inspectedAt).toBeNull();
    });

    it('can be changed while DELIVERED, and every answer is recorded', async () => {
      const t = await delivered();
      await api.inspect(buyer, t.id, 'AS_EXPECTED');
      const res = await api.inspect(buyer, t.id, 'PROBLEM_REPORTED');
      const detail = transactionDetailSchema.parse(res.body);
      expect(detail.inspectionResult).toBe('PROBLEM_REPORTED');
      expect(detail.timeline.filter((e) => e.action === 'INSPECTION_RECORDED')).toHaveLength(2);
    });

    it('only the buyer, only after delivery, only the two options', async () => {
      const early = await dispatched();
      expect((await api.inspect(buyer, early.id, 'AS_EXPECTED')).status).toBe(409);
      const t = await delivered();
      expect((await api.inspect(seller, t.id, 'AS_EXPECTED')).status).toBe(403);
      expect((await api.inspect(carol, t.id, 'AS_EXPECTED')).status).toBe(404);
      expect((await api.inspect(buyer, t.id, 'MAYBE')).status).toBe(422);
      expect(
        transactionDetailSchema.parse((await api.get(buyer, t.id)).body).inspectionResult,
      ).toBeNull();
    });

    it('is not possible once completed', async () => {
      const t = await delivered();
      await api.inspect(buyer, t.id, 'AS_EXPECTED');
      expect((await api.finalAccept(buyer, t.id)).status).toBe(200);
      expect((await api.inspect(buyer, t.id, 'PROBLEM_REPORTED')).status).toBe(409);
    });

    it('highlights the buyer next action on the dashboard', async () => {
      const t = await delivered();
      const label = async () =>
        transactionListSchema
          .parse((await api.list(buyer, 'as=BUYER&limit=50')).body)
          .items.find((i) => i.id === t.id)?.actionNeeded;
      expect(await label()).toBe('Inspect the product');
      await api.inspect(buyer, t.id, 'AS_EXPECTED');
      expect(await label()).toBe('Give final acceptance');
    });
  });

  describe('final acceptance (Req 11)', () => {
    it('completes the transaction and releases the payment together', async () => {
      const t = await delivered();
      await api.inspect(buyer, t.id, 'AS_EXPECTED');
      const res = await api.finalAccept(buyer, t.id);
      expect(res.status).toBe(200);
      const detail = transactionDetailSchema.parse(res.body);
      expect(detail.status).toBe('COMPLETED');
      expect(detail.payment?.status).toBe('RELEASED');
      expect(detail.completedAt).not.toBeNull();
      const last = detail.timeline.at(-1);
      expect(last).toMatchObject({
        action: 'FINAL_ACCEPTANCE',
        fromStatus: 'DELIVERED',
        toStatus: 'COMPLETED',
        actorPartyRole: 'BUYER',
      });
      const seen = transactionDetailSchema.parse((await api.get(seller, t.id)).body);
      expect(seen.status).toBe('COMPLETED');
      expect(seen.payment?.status).toBe('RELEASED');
    });

    it('is blocked before delivery, with nothing changed', async () => {
      const t = await dispatched();
      const res = await api.finalAccept(buyer, t.id);
      expect(res.status).toBe(409);
      expect(errorCode(res.body)).toBe('INVALID_TRANSITION');
      const detail = transactionDetailSchema.parse((await api.get(buyer, t.id)).body);
      expect(detail.status).toBe('DISPATCHED');
      expect(detail.payment?.status).toBe('SECURED');
    });

    it('is blocked without an AS_EXPECTED inspection (none, or a problem reported)', async () => {
      const t = await delivered();
      const none = await api.finalAccept(buyer, t.id);
      expect(none.status).toBe(409);
      expect(errorCode(none.body)).toBe('INSPECTION_REQUIRED');
      await api.inspect(buyer, t.id, 'PROBLEM_REPORTED');
      const problem = await api.finalAccept(buyer, t.id);
      expect(problem.status).toBe(409);
      expect(errorCode(problem.body)).toBe('INSPECTION_REQUIRED');
      // Changing the answer back to AS_EXPECTED unblocks it; the latest answer counts.
      await api.inspect(buyer, t.id, 'AS_EXPECTED');
      await api.inspect(buyer, t.id, 'PROBLEM_REPORTED');
      expect((await api.finalAccept(buyer, t.id)).status).toBe(409);
      const detail = transactionDetailSchema.parse((await api.get(buyer, t.id)).body);
      expect(detail.status).toBe('DELIVERED');
      expect(detail.payment?.status).toBe('SECURED');
    });

    it('is blocked for anyone but the buyer', async () => {
      const t = await delivered();
      await api.inspect(buyer, t.id, 'AS_EXPECTED');
      expect((await api.finalAccept(seller, t.id)).status).toBe(403);
      expect((await api.finalAccept(carol, t.id)).status).toBe(404);
      const detail = transactionDetailSchema.parse((await api.get(buyer, t.id)).body);
      expect(detail.status).toBe('DELIVERED');
      expect(detail.payment?.status).toBe('SECURED');
    });

    it('needs confirm: true and an Idempotency-Key', async () => {
      const t = await delivered();
      await api.inspect(buyer, t.id, 'AS_EXPECTED');
      expect((await api.finalAccept(buyer, t.id, randomUUID(), { confirm: false })).status).toBe(
        422,
      );
      expect((await api.finalAccept(buyer, t.id, randomUUID(), {})).status).toBe(422);
      const noKey = await request(h.app)
        .post(`/api/v1/transactions/${t.id}/final-acceptance`)
        .set('Authorization', `Bearer ${buyer.token}`)
        .send({ confirm: true });
      expect(noKey.status).toBe(400);
      expect(transactionDetailSchema.parse((await api.get(buyer, t.id)).body).status).toBe(
        'DELIVERED',
      );
    });

    it('a retry with the same key replays; a second acceptance with a new key is a 409', async () => {
      const t = await delivered();
      await api.inspect(buyer, t.id, 'AS_EXPECTED');
      const key = randomUUID();
      const first = await api.finalAccept(buyer, t.id, key);
      const replay = await api.finalAccept(buyer, t.id, key);
      expect(replay.status).toBe(200);
      expect(replay.headers['idempotent-replay']).toBe('true');
      expect(replay.body).toEqual(first.body);
      expect((await api.finalAccept(buyer, t.id)).status).toBe(409);
    });

    it('concurrent acceptances complete once', async () => {
      const t = await delivered();
      await api.inspect(buyer, t.id, 'AS_EXPECTED');
      const [a, b] = await Promise.all([
        api.finalAccept(buyer, t.id),
        api.finalAccept(buyer, t.id),
      ]);
      expect([a.status, b.status].sort()).toEqual([200, 409]);
      const detail = transactionDetailSchema.parse((await api.get(buyer, t.id)).body);
      expect(detail.timeline.filter((e) => e.action === 'FINAL_ACCEPTANCE')).toHaveLength(1);
    });

    it('the OTP step alone never completes or releases, whatever follows', async () => {
      const t = await delivered();
      const detail = transactionDetailSchema.parse((await api.get(seller, t.id)).body);
      expect(detail.status).toBe('DELIVERED');
      expect(detail.payment?.status).toBe('SECURED');
      expect(detail.completedAt).toBeNull();
    });
  });

  describe('evidence (Req 13)', () => {
    it('validates type and size before issuing an upload URL', async () => {
      const t = await delivered();
      const bad = async (patch: object) => api.evidence(buyer, t.id, { ...photo, ...patch });
      expect((await bad({ mimeType: 'application/pdf' })).status).toBe(422);
      expect((await bad({ mimeType: 'image/gif' })).status).toBe(422);
      expect((await bad({ mimeType: 'text/html' })).status).toBe(422);
      expect((await bad({ sizeBytes: 10 * 1024 * 1024 + 1 })).status).toBe(422);
      expect((await bad({ sizeBytes: 0 })).status).toBe(422);
      expect((await bad({ sizeBytes: 1.5 })).status).toBe(422);
      expect((await bad({ mimeType: 'video/mp4', sizeBytes: 50 * 1024 * 1024 + 1 })).status).toBe(
        422,
      );
      // DISPUTE evidence is valid input since phase 6, but needs an unresolved dispute.
      expect((await bad({ context: 'DISPUTE' })).status).toBe(409);
      expect((await bad({ context: 'OTHER' })).status).toBe(422);
      expect((await bad({ fileName: '' })).status).toBe(422);
      expect((await bad({ fileName: 'x'.repeat(201) })).status).toBe(422);
      expect((await bad({ extra: true })).status).toBe(422);
      // Boundaries that are allowed.
      expect((await bad({ sizeBytes: 10 * 1024 * 1024 })).status).toBe(201);
      expect((await bad({ mimeType: 'video/webm', sizeBytes: 50 * 1024 * 1024 })).status).toBe(201);
      for (const mimeType of [
        'image/png',
        'image/webp',
        'image/heic',
        'video/mp4',
        'video/quicktime',
      ]) {
        expect((await bad({ mimeType })).status, mimeType).toBe(201);
      }
    });

    it('limits a transaction to 10 inspection files', async () => {
      const t = await delivered();
      for (let i = 0; i < 10; i += 1)
        expect((await api.evidence(buyer, t.id, photo)).status).toBe(201);
      const res = await api.evidence(buyer, t.id, photo);
      expect(res.status).toBe(422);
      expect(errorCode(res.body)).toBe('VALIDATION_FAILED');
    });

    it('only the buyer can attach inspection evidence, and only while DELIVERED', async () => {
      const early = await dispatched();
      expect((await api.evidence(buyer, early.id, photo)).status).toBe(409);
      const t = await delivered();
      expect((await api.evidence(seller, t.id, photo)).status).toBe(403);
      expect((await api.evidence(carol, t.id, photo)).status).toBe(404);
    });

    it('stores a verified upload and shows it to both parties, without paths or URLs', async () => {
      const t = await delivered();
      const id = await uploaded(t);
      for (const user of [buyer, seller]) {
        const res = await api.get(user, t.id);
        const detail = transactionDetailSchema.parse(res.body);
        expect(detail.evidence).toHaveLength(1);
        expect(evidenceItemSchema.parse(detail.evidence[0])).toMatchObject({
          id,
          context: 'INSPECTION',
          fileName: 'front.jpg',
          mimeType: 'image/jpeg',
          sizeBytes: 123_456,
          uploaderRole: 'BUYER',
        });
        const text = JSON.stringify(res.body);
        expect(text).not.toContain(`${t.id}/`);
        expect(text).not.toContain('storage.test');
      }
      expect((await api.get(carol, t.id)).status).toBe(404);
    });

    it('does not list a file until it has been uploaded and verified', async () => {
      const t = await delivered();
      const req = evidenceUploadSchema.parse((await api.evidence(buyer, t.id, photo)).body);
      const before = transactionDetailSchema.parse((await api.get(buyer, t.id)).body);
      expect(before.evidence).toHaveLength(0);
      expect((await api.evidenceUrl(buyer, req.evidenceId)).status).toBe(404);
    });

    it('rejects a completion with no stored object', async () => {
      const t = await delivered();
      const req = evidenceUploadSchema.parse((await api.evidence(buyer, t.id, photo)).body);
      const res = await api.completeEvidence(buyer, req.evidenceId);
      expect(res.status).toBe(422);
      const again = await api.completeEvidence(buyer, req.evidenceId);
      expect(again.status).toBe(409);
    });

    it('rejects and removes an object whose size or type differs from what was declared', async () => {
      const t = await delivered();
      for (const actual of [
        { sizeBytes: 999, mimeType: 'image/jpeg' },
        { sizeBytes: 123_456, mimeType: 'text/html' },
      ]) {
        const req = evidenceUploadSchema.parse((await api.evidence(buyer, t.id, photo)).body);
        h.storage.upload(req.uploadUrl, actual.sizeBytes, actual.mimeType);
        const res = await api.completeEvidence(buyer, req.evidenceId);
        expect(res.status).toBe(422);
        expect(errorCode(res.body)).toBe('VALIDATION_FAILED');
        expect(h.storage.removed.some((p) => p.includes(req.evidenceId))).toBe(true);
        expect((await api.evidenceUrl(buyer, req.evidenceId)).status).toBe(404);
      }
      expect(
        transactionDetailSchema.parse((await api.get(buyer, t.id)).body).evidence,
      ).toHaveLength(0);
    });

    it('only the uploader completes an upload; non-parties get nothing', async () => {
      const t = await delivered();
      const req = evidenceUploadSchema.parse((await api.evidence(buyer, t.id, photo)).body);
      h.storage.upload(req.uploadUrl, photo.sizeBytes, photo.mimeType);
      expect((await api.completeEvidence(seller, req.evidenceId)).status).toBe(403);
      expect((await api.completeEvidence(carol, req.evidenceId)).status).toBe(404);
      expect((await api.completeEvidence(buyer, req.evidenceId)).status).toBe(200);
      expect((await api.completeEvidence(buyer, req.evidenceId)).status).toBe(409);
    });

    it('issues 5-minute view URLs to the parties only; non-parties cannot get one', async () => {
      const t = await delivered();
      const id = await uploaded(t);
      for (const user of [buyer, seller]) {
        const res = await api.evidenceUrl(user, id);
        expect(res.status).toBe(200);
        expect(res.headers['cache-control']).toContain('no-store');
        const view = evidenceViewSchema.parse(res.body);
        expect(view.expiresInSeconds).toBe(300);
        expect(view.url).toContain(id);
      }
      expect(h.storage.viewUrls.every((v) => v.expiresInSeconds === 300)).toBe(true);
      const before = h.storage.viewUrls.length;
      expect((await api.evidenceUrl(carol, id)).status).toBe(404);
      expect((await api.evidenceUrl(dave, id)).status).toBe(404);
      expect((await api.evidenceUrl(carol, randomUUID())).status).toBe(404);
      expect((await request(h.app).get(`/api/v1/evidence/${id}/url`)).status).toBe(401);
      expect((await api.evidenceUrl(carol, 'not-a-uuid')).status).toBe(404);
      expect(h.storage.viewUrls).toHaveLength(before);
    });

    it('lets an admin view evidence, but still not an ordinary user', async () => {
      const t = await delivered();
      const id = await uploaded(t);
      await h.makeAdmin(dave.id);
      expect((await api.evidenceUrl(dave, id)).status).toBe(200);
      expect((await api.evidenceUrl(carol, id)).status).toBe(404);
      // Admin views are not part of the party timeline.
      const detail = transactionDetailSchema.parse((await api.get(buyer, t.id)).body);
      expect(detail.timeline.map((e) => e.action)).not.toContain('EVIDENCE_VIEWED');
    });
  });

  describe('timeline (party view)', () => {
    it('lists audit events without actor ids or metadata', async () => {
      const t = await secured();
      const res = await api.get(seller, t.id);
      const detail = transactionDetailSchema.parse(res.body);
      expect(detail.timeline.map((e) => e.action)).toEqual([
        'TRANSACTION_CREATED',
        'TRANSACTION_ACCEPTED',
        'PAYMENT_SECURED',
      ]);
      expect(detail.timeline[1]).toMatchObject({
        fromStatus: 'PENDING_ACCEPTANCE',
        toStatus: 'ACCEPTED',
        actorPartyRole: 'BUYER',
      });
      const text = JSON.stringify(res.body.timeline);
      expect(text).not.toContain(buyer.id);
      expect(text).not.toContain('metadata');
    });
  });

  describe('state machine agrees with the workflow (design 4.4)', () => {
    type Kind = 'creator' | 'counterparty' | 'outsider';
    const STATUSES: TxnStatus[] = [
      'PENDING_ACCEPTANCE',
      'ACCEPTED',
      'PAYMENT_SECURED',
      'DISPATCHED',
      'DELIVERED',
      'CANCELLED',
    ];
    const ACTIONS: TxnAction[] = [
      'ACCEPT',
      'DECLINE',
      'CANCEL',
      'PAY_SUCCESS',
      'PAY_FAILURE',
      'DISPATCH',
      'VERIFY_OTP',
      'REISSUE_OTP',
      'RECORD_INSPECTION',
      'FINAL_ACCEPT',
    ];
    const KINDS: Kind[] = ['creator', 'counterparty', 'outsider'];

    /** Seller-created deal, moved to the wanted status. Counterparty is the buyer. */
    async function reach(status: TxnStatus) {
      const t = await created();
      if (status === 'CANCELLED') await api.cancel(seller, t.id);
      if (status !== 'PENDING_ACCEPTANCE' && status !== 'CANCELLED')
        await api.accept(buyer, t.token);
      if (status === 'PAYMENT_SECURED' || status === 'DISPATCHED' || status === 'DELIVERED')
        await api.pay(buyer, t.id, 'SUCCESS');
      if (status === 'DISPATCHED' || status === 'DELIVERED') await api.dispatch(seller, t.id);
      if (status === 'DELIVERED') await api.verify(seller, t.id, await codeOf(t));
      return t;
    }

    function actorFor(kind: Kind, status: TxnStatus): { user: TestUser; actor: Actor } {
      const bound = status !== 'PENDING_ACCEPTANCE' && status !== 'CANCELLED';
      if (kind === 'creator') return { user: seller, actor: { role: 'SELLER', isCreator: true } };
      if (kind === 'counterparty') {
        return { user: buyer, actor: { role: bound ? 'BUYER' : null, isCreator: false } };
      }
      return { user: carol, actor: { role: null, isCreator: false } };
    }

    const cases = STATUSES.flatMap((status) =>
      ACTIONS.flatMap((action) => KINDS.map((kind) => [status, action, kind] as const)),
    );

    it.each(cases)('%s + %s as %s', async (status, action, kind) => {
      const t = await reach(status);
      const { user, actor } = actorFor(kind, status);
      const expected = transition(status, action, actor);

      let res;
      switch (action) {
        case 'ACCEPT':
          res = await api.accept(user, t.token);
          break;
        case 'DECLINE':
          res = await api.decline(user, t.token);
          break;
        case 'CANCEL':
          res = await api.cancel(user, t.id);
          break;
        case 'PAY_SUCCESS':
          res = await api.pay(user, t.id, 'SUCCESS');
          break;
        case 'PAY_FAILURE':
          res = await api.pay(user, t.id, 'FAILURE');
          break;
        case 'DISPATCH':
          res = await api.dispatch(user, t.id);
          break;
        case 'VERIFY_OTP': {
          // The right code when one exists; the buyer is the only one who can read it.
          const code = status === 'DISPATCHED' ? await codeOf(t) : '123456';
          res = await api.verify(user, t.id, code);
          break;
        }
        case 'REISSUE_OTP':
          res = await api.reissue(user, t.id);
          break;
        case 'RECORD_INSPECTION':
          res = await api.inspect(user, t.id, 'AS_EXPECTED');
          break;
        case 'FINAL_ACCEPT':
          // No inspection has been recorded here, so the shared context is empty too.
          res = await api.finalAccept(user, t.id);
          break;
      }

      expect(res.status < 300).toBe(expected.ok);
      const after = transactionDetailSchema.parse((await api.get(seller, t.id)).body);
      expect(after.status).toBe(expected.next);
    });
  });

  describe('final acceptance agrees with the state machine (design 4.4)', () => {
    const cases = (['DISPATCHED', 'DELIVERED'] as const).flatMap((status) =>
      ([null, 'AS_EXPECTED', 'PROBLEM_REPORTED'] as const).flatMap((inspection) =>
        (['buyer', 'seller', 'outsider'] as const).map((who) => [status, inspection, who] as const),
      ),
    );

    it.each(cases)('%s, inspection %s, as %s', async (status, inspection, who) => {
      const t = status === 'DELIVERED' ? await delivered() : await dispatched();
      if (inspection && status === 'DELIVERED') await api.inspect(buyer, t.id, inspection);
      const user = who === 'buyer' ? buyer : who === 'seller' ? seller : carol;
      const role = who === 'buyer' ? 'BUYER' : who === 'seller' ? 'SELLER' : null;
      const expected = transition(
        status,
        'FINAL_ACCEPT',
        { role, isCreator: false },
        { inspection: status === 'DELIVERED' ? inspection : null },
      );
      const res = await api.finalAccept(user, t.id);
      expect(res.status < 300).toBe(expected.ok);
      const after = transactionDetailSchema.parse((await api.get(buyer, t.id)).body);
      expect(after.status).toBe(expected.next);
      expect(after.payment?.status).toBe(expected.ok ? 'RELEASED' : 'SECURED');
    });
  });

  describe('share link rate limit (Req 4.5)', () => {
    it('returns 429 after the configured number of requests', async () => {
      const limited = await factory({ windowMs: 60_000, limit: 3 });
      try {
        const token = 'B'.repeat(43);
        const codes: number[] = [];
        for (let i = 0; i < 5; i += 1) {
          codes.push((await request(limited.app).get(`/api/v1/share/${token}`)).status);
        }
        expect(codes).toEqual([404, 404, 404, 429, 429]);
      } finally {
        await limited.close();
      }
    });
  });
});
