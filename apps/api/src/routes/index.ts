import { Router } from 'express';
import type { Env } from '../config/env.js';
import type { DataLayer } from '../data/dataLayer.js';
import { adminRouter } from './admin.js';
import { completionRouter } from './completion.js';
import { deliveryRouter } from './delivery.js';
import { disputesRouter } from './disputes.js';
import { evidenceRouter } from './evidence.js';
import { healthRouter } from './health.js';
import type { RateLimitConfig } from '../middleware/rateLimit.js';
import { meRouter } from './me.js';
import { shareRouter } from './share.js';
import { transactionsRouter } from './transactions.js';

export interface RouterDeps {
  env: Env;
  data: DataLayer;
  shareRateLimit?: RateLimitConfig | undefined;
  courierRateLimit?: RateLimitConfig | undefined;
}

export function apiRouter(deps: RouterDeps): Router {
  const router = Router();

  // API responses can contain personal and transaction data: never cache them.
  router.use((_req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    next();
  });

  router.use(healthRouter());
  router.use(meRouter(deps));
  router.use(transactionsRouter(deps));
  router.use(deliveryRouter(deps));
  router.use(completionRouter(deps));
  router.use(evidenceRouter(deps));
  router.use(disputesRouter(deps));
  router.use(adminRouter(deps));
  router.use(shareRouter({ ...deps, rateLimit: deps.shareRateLimit }));
  return router;
}
