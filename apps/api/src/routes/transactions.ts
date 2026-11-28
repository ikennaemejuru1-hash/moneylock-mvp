import {
  createTransactionBodySchema,
  dispatchBodySchema,
  listTransactionsQuerySchema,
  paymentBodySchema,
  type TransactionList,
} from '@moneylock/shared';
import { Router, type RequestHandler } from 'express';
import { z } from 'zod';
import type { Env } from '../config/env.js';
import { decodeCursor, encodeCursor } from '../data/cursor.js';
import type { DataLayer } from '../data/dataLayer.js';
import { AppError } from '../lib/errors.js';
import { encryptOtp, generateOtp } from '../lib/otp.js';
import { newPaymentReference, newShareToken, newTransactionReference } from '../lib/ids.js';
import { getAuth, requireAuth } from '../middleware/auth.js';
import { idempotent } from '../middleware/idempotency.js';
import { toDetail, toSummary } from './dto.js';

const idSchema = z.uuid();

/** Path ids that are not UUIDs cannot exist, so they get the same 404 as unknown ids. */
function txnId(raw: string | string[] | undefined): string {
  const parsed = idSchema.safeParse(raw);
  if (!parsed.success)
    throw new AppError(404, 'NOT_FOUND', 'The requested resource was not found.');
  return parsed.data;
}

export function transactionsRouter(deps: { data: DataLayer; env: Env }): Router {
  const { data } = deps;
  const router = Router();
  const auth: RequestHandler = requireAuth({
    data,
    requireEmailVerified: deps.env.REQUIRE_EMAIL_VERIFIED,
  });
  const once = idempotent(data);

  router.post('/transactions', auth, once, async (req, res) => {
    const { userId } = getAuth(res);
    const body = createTransactionBodySchema.parse(req.body ?? {});
    const created = await data.createTransaction(
      userId,
      {
        creatorRole: body.creatorRole,
        title: body.title,
        description: body.description,
        amountKobo: body.amountKobo,
        deliveryMethod: body.deliveryMethod,
        deliveryNotes: body.deliveryNotes,
        estDeliveryDays: body.estDeliveryDays,
      },
      { reference: newTransactionReference(), shareToken: newShareToken() },
    );
    res.status(201).json(toDetail(created, userId));
  });

  router.get('/transactions', auth, async (req, res) => {
    const { userId } = getAuth(res);
    const query = listTransactionsQuerySchema.parse(req.query);
    const result = await data.listTransactions(userId, {
      as: query.as,
      status: query.status,
      cursor: query.cursor ? decodeCursor(query.cursor) : undefined,
      limit: query.limit,
    });
    const last = result.items.at(-1);
    const body: TransactionList = {
      items: result.items.map((t) => toSummary(t, userId)),
      nextCursor: result.hasMore && last ? encodeCursor(last.updatedAt, last.id) : null,
    };
    res.json(body);
  });

  router.get('/transactions/:id', auth, async (req, res) => {
    const { userId } = getAuth(res);
    const found = await data.getTransaction(txnId(req.params.id), userId);
    if (!found) throw new AppError(404, 'NOT_FOUND', 'The requested resource was not found.');
    res.json(toDetail(found, userId));
  });

  router.post('/transactions/:id/cancel', auth, async (req, res) => {
    const { userId } = getAuth(res);
    z.strictObject({}).parse(req.body ?? {});
    res.json(toDetail(await data.cancelTransaction(txnId(req.params.id), userId), userId));
  });

  router.post('/transactions/:id/payment', auth, once, async (req, res) => {
    const { userId } = getAuth(res);
    const id = txnId(req.params.id);
    const body = paymentBodySchema.parse(req.body ?? {});
    const updated = await data.simulatePayment(id, userId, body.outcome, newPaymentReference());
    res.json(toDetail(updated, userId));
  });

  router.post('/transactions/:id/dispatch', auth, async (req, res) => {
    const { userId } = getAuth(res);
    const id = txnId(req.params.id);
    const body = dispatchBodySchema.parse(req.body ?? {});
    const updated = await data.markDispatched(id, userId, {
      carrier: body.carrier,
      trackingRef: body.trackingRef,
      otpCiphertext: encryptOtp(generateOtp(), deps.env.OTP_ENCRYPTION_KEY),
    });
    res.json(toDetail(updated, userId));
  });

  return router;
}
