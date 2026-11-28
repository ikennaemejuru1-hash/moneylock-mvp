import { disputeStatementBodySchema, raiseDisputeBodySchema } from '@moneylock/shared';
import { Router, type RequestHandler } from 'express';
import { z } from 'zod';
import type { Env } from '../config/env.js';
import type { DataLayer } from '../data/dataLayer.js';
import { AppError } from '../lib/errors.js';
import { newDisputeReference } from '../lib/ids.js';
import { getAuth, requireAuth } from '../middleware/auth.js';
import { idempotent } from '../middleware/idempotency.js';
import { toDisputeView } from './dto.js';

const idSchema = z.uuid();

function uuid(raw: string | string[] | undefined): string {
  const parsed = idSchema.safeParse(raw);
  if (!parsed.success)
    throw new AppError(404, 'NOT_FOUND', 'The requested resource was not found.');
  return parsed.data;
}

/**
 * Raising a dispute and the party side of it (design 8.1). Admin handling lives in admin.ts.
 * Who may raise, and when, is decided in the database function; this layer validates input.
 */
export function disputesRouter(deps: { data: DataLayer; env: Env }): Router {
  const { data } = deps;
  const router = Router();
  const auth: RequestHandler = requireAuth({
    data,
    requireEmailVerified: deps.env.REQUIRE_EMAIL_VERIFIED,
  });
  const once = idempotent(data);

  router.post('/transactions/:id/disputes', auth, once, async (req, res) => {
    const { userId } = getAuth(res);
    const txn = uuid(req.params.id);
    const body = raiseDisputeBodySchema.parse(req.body ?? {});
    const dispute = await data.raiseDispute(txn, userId, body, newDisputeReference());
    res.status(201).json(toDisputeView(dispute));
  });

  router.get('/disputes/:id', auth, async (req, res) => {
    const { userId } = getAuth(res);
    const dispute = await data.getDispute(uuid(req.params.id), userId);
    if (!dispute) throw new AppError(404, 'NOT_FOUND', 'The requested resource was not found.');
    res.json(toDisputeView(dispute));
  });

  router.post('/disputes/:id/statements', auth, async (req, res) => {
    const { userId } = getAuth(res);
    const id = uuid(req.params.id);
    const body = disputeStatementBodySchema.parse(req.body ?? {});
    res.status(201).json(toDisputeView(await data.addDisputeStatement(id, userId, body.body)));
  });

  return router;
}
