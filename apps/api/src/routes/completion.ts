import { finalAcceptanceBodySchema, inspectionBodySchema } from '@moneylock/shared';
import { Router, type RequestHandler } from 'express';
import { z } from 'zod';
import type { Env } from '../config/env.js';
import type { DataLayer } from '../data/dataLayer.js';
import { AppError } from '../lib/errors.js';
import { getAuth, requireAuth } from '../middleware/auth.js';
import { idempotent } from '../middleware/idempotency.js';
import { toDetail } from './dto.js';

const idSchema = z.uuid();

function txnId(raw: string | string[] | undefined): string {
  const parsed = idSchema.safeParse(raw);
  if (!parsed.success)
    throw new AppError(404, 'NOT_FOUND', 'The requested resource was not found.');
  return parsed.data;
}

/**
 * Buyer inspection and final acceptance. These are separate steps with separate audit events;
 * delivery verification (the OTP) leads to neither.
 */
export function completionRouter(deps: { data: DataLayer; env: Env }): Router {
  const { data } = deps;
  const router = Router();
  const auth: RequestHandler = requireAuth({
    data,
    requireEmailVerified: deps.env.REQUIRE_EMAIL_VERIFIED,
  });
  const once = idempotent(data);

  router.post('/transactions/:id/inspection', auth, async (req, res) => {
    const { userId } = getAuth(res);
    const id = txnId(req.params.id);
    const body = inspectionBodySchema.parse(req.body ?? {});
    res.json(toDetail(await data.recordInspection(id, userId, body.result), userId));
  });

  router.post('/transactions/:id/final-acceptance', auth, once, async (req, res) => {
    const { userId } = getAuth(res);
    const id = txnId(req.params.id);
    finalAcceptanceBodySchema.parse(req.body ?? {});
    res.json(toDetail(await data.finalAcceptance(id, userId), userId));
  });

  return router;
}
