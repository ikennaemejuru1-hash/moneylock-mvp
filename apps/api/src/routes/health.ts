import { API_SERVICE_NAME, type HealthResponse } from '@moneylock/shared';
import { Router } from 'express';

/** Liveness only. Deliberately reports nothing about dependencies or configuration. */
export function healthRouter(): Router {
  const router = Router();
  router.get('/health', (_req, res) => {
    const body: HealthResponse = {
      status: 'ok',
      service: API_SERVICE_NAME,
      timestamp: new Date().toISOString(),
    };
    res.json(body);
  });
  return router;
}
