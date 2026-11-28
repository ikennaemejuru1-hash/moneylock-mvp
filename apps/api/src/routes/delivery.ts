import {
  OTP_MAX_ATTEMPTS,
  otpBodySchema,
  shareTokenSchema,
  type CourierLinkIssued,
  type CourierView,
  type DeliveryOtpResponse,
} from '@moneylock/shared';
import { Router, type RequestHandler } from 'express';
import { z } from 'zod';
import type { Env } from '../config/env.js';
import type { DataLayer, OtpCheck } from '../data/dataLayer.js';
import { AppError } from '../lib/errors.js';
import { newShareToken } from '../lib/ids.js';
import { decryptOtp, encryptOtp, generateOtp, hashToken, otpMatches } from '../lib/otp.js';
import { getAuth, requireAuth } from '../middleware/auth.js';
import { createRateLimiter, type RateLimitConfig } from '../middleware/rateLimit.js';
import { toDetail } from './dto.js';

export const DEFAULT_COURIER_RATE_LIMIT: RateLimitConfig = { windowMs: 60_000, limit: 20 };

const idSchema = z.uuid();

function txnId(raw: string | string[] | undefined): string {
  const parsed = idSchema.safeParse(raw);
  if (!parsed.success)
    throw new AppError(404, 'NOT_FOUND', 'The requested resource was not found.');
  return parsed.data;
}

function courierToken(raw: string | string[] | undefined): string {
  const parsed = shareTokenSchema.safeParse(raw);
  if (!parsed.success) throw new AppError(404, 'NOT_FOUND', 'This link was not found.');
  return parsed.data;
}

/**
 * Delivery code (OTP) endpoints for the buyer and seller, and the courier link (design 6).
 * The code is never logged, never put in an error and never written to the audit log.
 */
export function deliveryRouter(deps: {
  data: DataLayer;
  env: Env;
  courierRateLimit?: RateLimitConfig | undefined;
}): Router {
  const { data, env } = deps;
  const router = Router();
  const auth: RequestHandler = requireAuth({
    data,
    requireEmailVerified: env.REQUIRE_EMAIL_VERIFIED,
  });

  /** Compares in constant time and records the verdict. Throws the matching AppError. */
  async function verify(
    check: OtpCheck,
    submitted: string,
    who: { actorId: string; tokenHash?: undefined } | { actorId?: undefined; tokenHash: string },
  ): Promise<void> {
    if (check.locked) throw new AppError(422, 'OTP_LOCKED', lockedMessage());
    const matched = otpMatches(decryptOtp(check.ciphertext, env.OTP_ENCRYPTION_KEY), submitted);
    const result = await data.verifyDeliveryOtp({
      txnId: check.txnId,
      actorId: who.actorId ?? null,
      tokenHash: who.tokenHash ?? null,
      issuedAt: check.issuedAt,
      matched,
    });
    if (result.outcome === 'INCORRECT') {
      const left = result.attemptsRemaining;
      throw new AppError(
        422,
        'OTP_INCORRECT',
        `That code is not correct. ${String(left)} ${left === 1 ? 'attempt' : 'attempts'} left.`,
      );
    }
    if (result.outcome === 'LOCKED') throw new AppError(422, 'OTP_LOCKED', lockedMessage());
  }

  function lockedMessage(): string {
    return `Too many incorrect attempts (${String(OTP_MAX_ATTEMPTS)}). The buyer must issue a new delivery code to continue.`;
  }

  // Buyer: view the code. Decrypted only here, only for the buyer, never cached.
  router.get('/transactions/:id/delivery/otp', auth, async (req, res) => {
    const { userId } = getAuth(res);
    const check = await data.getOtpForCheck(txnId(req.params.id), userId, 'BUYER');
    const body: DeliveryOtpResponse = {
      code: decryptOtp(check.ciphertext, env.OTP_ENCRYPTION_KEY),
      issuedAt: check.issuedAt,
      expiresAt: check.expiresAt,
      attemptsRemaining: Math.max(OTP_MAX_ATTEMPTS - check.failedAttempts, 0),
      locked: check.locked,
      expired: Date.parse(check.expiresAt) <= Date.now(),
    };
    res.setHeader('Cache-Control', 'no-store');
    res.json(body);
  });

  router.post('/transactions/:id/delivery/otp/reissue', auth, async (req, res) => {
    const { userId } = getAuth(res);
    z.strictObject({}).parse(req.body ?? {});
    const updated = await data.reissueOtp(
      txnId(req.params.id),
      userId,
      encryptOtp(generateOtp(), env.OTP_ENCRYPTION_KEY),
    );
    res.json(toDetail(updated, userId));
  });

  // Seller: enter the code the buyer read out.
  router.post('/transactions/:id/delivery/verify', auth, async (req, res) => {
    const { userId } = getAuth(res);
    const id = txnId(req.params.id);
    const body = otpBodySchema.parse(req.body ?? {});
    const check = await data.getOtpForCheck(id, userId, 'SELLER');
    await verify(check, body.otp, { actorId: userId });
    const after = await data.getTransaction(id, userId);
    if (!after) throw new AppError(404, 'NOT_FOUND', 'The requested resource was not found.');
    res.json(toDetail(after, userId));
  });

  router.post('/transactions/:id/courier-link', auth, async (req, res) => {
    const { userId } = getAuth(res);
    z.strictObject({}).parse(req.body ?? {});
    const token = newShareToken();
    const updated = await data.issueCourierLink(txnId(req.params.id), userId, hashToken(token));
    const body: CourierLinkIssued = {
      token,
      expiresAt: updated.courierLink?.expiresAt ?? '',
    };
    res.status(201).json(body);
  });

  router.delete('/transactions/:id/courier-link', auth, async (req, res) => {
    const { userId } = getAuth(res);
    res.json(toDetail(await data.revokeCourierLink(txnId(req.params.id), userId), userId));
  });

  // Courier: no account. The token authorises code entry for one transaction and nothing else.
  router.use('/courier', createRateLimiter(deps.courierRateLimit ?? DEFAULT_COURIER_RATE_LIMIT));

  router.get('/courier/:token', async (req, res) => {
    const view: CourierView = await data.getCourierView(hashToken(courierToken(req.params.token)));
    res.json(view);
  });

  router.post('/courier/:token/verify', async (req, res) => {
    const tokenHash = hashToken(courierToken(req.params.token));
    const body = otpBodySchema.parse(req.body ?? {});
    const check = await data.getOtpForCourier(tokenHash);
    await verify(check, body.otp, { tokenHash });
    res.json({ delivered: true });
  });

  return router;
}
