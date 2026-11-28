import { Router } from 'express';
import { healthRouter } from './health.js';

export function apiRouter(): Router {
  const router = Router();

  // API responses can contain personal and transaction data: never cache them.
  router.use((_req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    next();
  });

  router.use(healthRouter());
  return router;
}
