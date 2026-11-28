import { createHash } from 'node:crypto';
import type { RequestHandler } from 'express';
import { z } from 'zod';
import type { DataLayer } from '../data/dataLayer.js';
import { AppError } from '../lib/errors.js';
import { getAuth } from './auth.js';

const keySchema = z.uuid();

/**
 * Requires an `Idempotency-Key` (UUID) header and makes the request safe to retry (design 8.5).
 * Must run after requireAuth. A repeat with the same body replays the stored response; a
 * repeat with a different body or endpoint is a 409. Failed requests release the key so the
 * client can retry with it.
 */
export function idempotent(data: DataLayer): RequestHandler {
  return (req, res, next) => {
    void (async () => {
      const parsed = keySchema.safeParse(req.header('idempotency-key'));
      if (!parsed.success) {
        throw new AppError(400, 'BAD_REQUEST', 'An Idempotency-Key header (UUID) is required.');
      }
      const key = parsed.data;
      const { userId } = getAuth(res);
      const endpoint = `${req.method} ${req.baseUrl}${req.path}`;
      const requestHash = createHash('sha256')
        .update(JSON.stringify(req.body ?? null))
        .digest('hex');

      const claim = await data.claimIdempotencyKey(userId, key, endpoint, requestHash);
      if (claim.state === 'mismatch') {
        throw new AppError(
          409,
          'IDEMPOTENCY_KEY_REUSED',
          'This Idempotency-Key was already used for a different request.',
        );
      }
      if (claim.state === 'in_progress') {
        throw new AppError(
          409,
          'IDEMPOTENCY_KEY_REUSED',
          'A request with this Idempotency-Key is still being processed.',
        );
      }
      if (claim.state === 'replay') {
        res.setHeader('Idempotent-Replay', 'true');
        res.status(claim.status).json(claim.body);
        return;
      }

      // Persist the outcome before the response is sent, so a retry never races the original.
      const send = res.json.bind(res);
      res.json = (body: unknown) => {
        const settle =
          res.statusCode < 400
            ? data.completeIdempotencyKey(userId, key, res.statusCode, body)
            : data.releaseIdempotencyKey(userId, key);
        void settle.catch(() => undefined).finally(() => send(body));
        return res;
      };
      next();
    })().catch(next);
  };
}
