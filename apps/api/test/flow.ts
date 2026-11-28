import { randomUUID } from 'node:crypto';
import {
  apiErrorBodySchema,
  deliveryOtpResponseSchema,
  evidenceUploadSchema,
  transactionDetailSchema,
} from '@moneylock/shared';
import request from 'supertest';
import { expect } from 'vitest';
import type { Harness, TestUser } from './harness.js';

/** Request helpers and workflow shortcuts shared by the dispute and admin suites. */
export function makeFlow(h: Harness, parties: { seller: TestUser; buyer: TestUser }) {
  const { seller, buyer } = parties;
  const bearer = (u: TestUser) => `Bearer ${u.token}`;

  const api = {
    create: (u: TestUser, body: object) =>
      request(h.app)
        .post('/api/v1/transactions')
        .set('Authorization', bearer(u))
        .set('Idempotency-Key', randomUUID())
        .send(body),
    get: (u: TestUser, id: string) =>
      request(h.app).get(`/api/v1/transactions/${id}`).set('Authorization', bearer(u)),
    accept: (u: TestUser, token: string) =>
      request(h.app)
        .post(`/api/v1/share/${token}/accept`)
        .set('Authorization', bearer(u))
        .send({ acceptTerms: true }),
    pay: (u: TestUser, id: string) =>
      request(h.app)
        .post(`/api/v1/transactions/${id}/payment`)
        .set('Authorization', bearer(u))
        .set('Idempotency-Key', randomUUID())
        .send({ outcome: 'SUCCESS' }),
    dispatch: (u: TestUser, id: string) =>
      request(h.app)
        .post(`/api/v1/transactions/${id}/dispatch`)
        .set('Authorization', bearer(u))
        .send({}),
    getOtp: (u: TestUser, id: string) =>
      request(h.app).get(`/api/v1/transactions/${id}/delivery/otp`).set('Authorization', bearer(u)),
    reissue: (u: TestUser, id: string) =>
      request(h.app)
        .post(`/api/v1/transactions/${id}/delivery/otp/reissue`)
        .set('Authorization', bearer(u))
        .send({}),
    verify: (u: TestUser, id: string, otp: string) =>
      request(h.app)
        .post(`/api/v1/transactions/${id}/delivery/verify`)
        .set('Authorization', bearer(u))
        .send({ otp }),
    issueLink: (u: TestUser, id: string) =>
      request(h.app)
        .post(`/api/v1/transactions/${id}/courier-link`)
        .set('Authorization', bearer(u))
        .send({}),
    courierVerify: (token: string, otp: string) =>
      request(h.app).post(`/api/v1/courier/${token}/verify`).send({ otp }),
    cancel: (u: TestUser, id: string) =>
      request(h.app)
        .post(`/api/v1/transactions/${id}/cancel`)
        .set('Authorization', bearer(u))
        .send({}),
    inspect: (u: TestUser, id: string, result: string) =>
      request(h.app)
        .post(`/api/v1/transactions/${id}/inspection`)
        .set('Authorization', bearer(u))
        .send({ result }),
    finalAccept: (u: TestUser, id: string) =>
      request(h.app)
        .post(`/api/v1/transactions/${id}/final-acceptance`)
        .set('Authorization', bearer(u))
        .set('Idempotency-Key', randomUUID())
        .send({ confirm: true }),
    evidence: (u: TestUser, id: string, body: object) =>
      request(h.app)
        .post(`/api/v1/transactions/${id}/evidence`)
        .set('Authorization', bearer(u))
        .send(body),
    completeEvidence: (u: TestUser, evidenceId: string) =>
      request(h.app)
        .post(`/api/v1/evidence/${evidenceId}/complete`)
        .set('Authorization', bearer(u))
        .send({}),
    evidenceUrl: (u: TestUser, evidenceId: string) =>
      request(h.app).get(`/api/v1/evidence/${evidenceId}/url`).set('Authorization', bearer(u)),
    raise: (u: TestUser, id: string, body: object, key: string = randomUUID()) =>
      request(h.app)
        .post(`/api/v1/transactions/${id}/disputes`)
        .set('Authorization', bearer(u))
        .set('Idempotency-Key', key)
        .send(body),
    dispute: (u: TestUser, id: string) =>
      request(h.app).get(`/api/v1/disputes/${id}`).set('Authorization', bearer(u)),
    statement: (u: TestUser, id: string, body: object) =>
      request(h.app)
        .post(`/api/v1/disputes/${id}/statements`)
        .set('Authorization', bearer(u))
        .send(body),
    adminList: (u: TestUser, query = '') =>
      request(h.app).get(`/api/v1/admin/disputes${query}`).set('Authorization', bearer(u)),
    adminCase: (u: TestUser, id: string) =>
      request(h.app).get(`/api/v1/admin/disputes/${id}`).set('Authorization', bearer(u)),
    adminStatus: (u: TestUser, id: string, body: object) =>
      request(h.app)
        .patch(`/api/v1/admin/disputes/${id}/status`)
        .set('Authorization', bearer(u))
        .send(body),
    adminNote: (u: TestUser, id: string, body: object) =>
      request(h.app)
        .post(`/api/v1/admin/disputes/${id}/notes`)
        .set('Authorization', bearer(u))
        .send(body),
    resolve: (u: TestUser, id: string, body: object, key: string = randomUUID()) =>
      request(h.app)
        .post(`/api/v1/admin/disputes/${id}/resolve`)
        .set('Authorization', bearer(u))
        .set('Idempotency-Key', key)
        .send(body),
  };

  const termsBody = {
    creatorRole: 'SELLER',
    title: 'Used phone',
    description: 'Good condition, 128GB',
    amountKobo: 500_000,
    deliveryMethod: 'COURIER',
    estDeliveryDays: 3,
  };

  /** A transaction between the two parties, driven to the given status. */
  async function reach(
    to: 'ACCEPTED' | 'PAYMENT_SECURED' | 'DISPATCHED' | 'DELIVERED',
    options: { seller?: TestUser; buyer?: TestUser } = {},
  ) {
    const s = options.seller ?? seller;
    const b = options.buyer ?? buyer;
    const created = transactionDetailSchema.parse((await api.create(s, termsBody)).body);
    const id = created.id;
    expect((await api.accept(b, created.shareToken ?? '')).status).toBe(200);
    if (to !== 'ACCEPTED') expect((await api.pay(b, id)).status).toBe(200);
    if (to === 'DISPATCHED' || to === 'DELIVERED')
      expect((await api.dispatch(s, id)).status).toBe(200);
    if (to === 'DELIVERED') {
      const code = deliveryOtpResponseSchema.parse((await api.getOtp(b, id)).body).code;
      expect((await api.verify(s, id, code)).status).toBe(200);
    }
    return { id };
  }

  const photo = {
    context: 'DISPUTE',
    fileName: 'damage.jpg',
    mimeType: 'image/jpeg',
    sizeBytes: 54_321,
  };

  /** Requests an upload URL, plays the browser, completes. Returns the evidence id. */
  async function uploadedAs(u: TestUser, txnId: string, body: object = photo) {
    const req = await api.evidence(u, txnId, body);
    expect(req.status).toBe(201);
    const up = evidenceUploadSchema.parse(req.body);
    const b = body as { sizeBytes: number; mimeType: string };
    h.storage.upload(up.uploadUrl, b.sizeBytes, b.mimeType);
    expect((await api.completeEvidence(u, up.evidenceId)).status).toBe(200);
    return up.evidenceId;
  }

  const errorCode = (body: unknown): string => apiErrorBodySchema.parse(body).error.code;

  const complaint = {
    category: 'NOT_AS_DESCRIBED',
    description: 'The screen has a crack that was not in the listing photos.',
  };

  return { api, reach, uploadedAs, errorCode, complaint, termsBody };
}
