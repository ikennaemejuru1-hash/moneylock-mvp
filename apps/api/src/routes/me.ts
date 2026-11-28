import type { MeResponse } from '@moneylock/shared';
import { Router } from 'express';
import type { Env } from '../config/env.js';
import type { DataLayer } from '../data/dataLayer.js';
import { getAuth, requireAuth } from '../middleware/auth.js';

export function meRouter(deps: { data: DataLayer; env: Env }): Router {
  const router = Router();

  router.get(
    '/me',
    requireAuth({
      data: deps.data,
      requireEmailVerified: deps.env.REQUIRE_EMAIL_VERIFIED,
      allowUnverified: true,
    }),
    (_req, res) => {
      const { profile, emailVerified } = getAuth(res);
      const body: MeResponse = {
        id: profile.id,
        fullName: profile.fullName,
        email: profile.email,
        role: profile.role,
        emailVerified,
      };
      res.json(body);
    },
  );

  return router;
}
