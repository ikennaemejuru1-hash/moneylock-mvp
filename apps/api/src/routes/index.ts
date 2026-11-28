import { Router } from 'express';
import type { Env } from '../config/env.js';
import type { DataLayer } from '../data/dataLayer.js';
import { healthRouter } from './health.js';
import { meRouter } from './me.js';

export interface RouterDeps {
  env: Env;
  data: DataLayer;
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
  return router;
}
