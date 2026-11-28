import { acceptBodySchema, shareTokenSchema } from '@moneylock/shared';
import { Router, type RequestHandler } from 'express';
import type { Env } from '../config/env.js';
import type { DataLayer } from '../data/dataLayer.js';
import { AppError } from '../lib/errors.js';
import { getAuth, requireAuth } from '../middleware/auth.js';
import { createRateLimiter, type RateLimitConfig } from '../middleware/rateLimit.js';
import { toDetail } from './dto.js';

export const DEFAULT_SHARE_RATE_LIMIT: RateLimitConfig = { windowMs: 60_000, limit: 60 };

function token(raw: string | string[] | undefined): string {
  const parsed = shareTokenSchema.safeParse(raw);
  if (!parsed.success) throw new AppError(404, 'NOT_FOUND', 'This link was not found.');
  return parsed.data;
}

export function shareRouter(deps: {
  data: DataLayer;
  env: Env;
  rateLimit?: RateLimitConfig | undefined;
}): Router {
  const { data } = deps;
  const router = Router();
  const auth: RequestHandler = requireAuth({
    data,
    requireEmailVerified: deps.env.REQUIRE_EMAIL_VERIFIED,
  });

  router.use('/share', createRateLimiter(deps.rateLimit ?? DEFAULT_SHARE_RATE_LIMIT));

  router.get('/share/:token', async (req, res) => {
    const preview = await data.getSharePreview(token(req.params.token));
    if (!preview) throw new AppError(404, 'NOT_FOUND', 'This link was not found.');
    res.json(preview);
  });

  router.post('/share/:token/accept', auth, async (req, res) => {
    const { userId } = getAuth(res);
    const shareToken = token(req.params.token);
    acceptBodySchema.parse(req.body ?? {});
    res.json(toDetail(await data.acceptTransaction(shareToken, userId), userId));
  });

  router.post('/share/:token/decline', auth, async (req, res) => {
    const { userId } = getAuth(res);
    res.json(await data.declineTransaction(token(req.params.token), userId));
  });

  return router;
}
