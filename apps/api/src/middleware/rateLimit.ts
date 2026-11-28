import { rateLimit, type Options } from 'express-rate-limit';
import { AppError } from '../lib/errors.js';

export type RateLimitConfig = Pick<Options, 'windowMs' | 'limit'>;

export const DEFAULT_GLOBAL_RATE_LIMIT: RateLimitConfig = {
  windowMs: 15 * 60 * 1000,
  limit: 300,
};

/**
 * In-memory limiter. On Vercel each function instance keeps its own counters, so limits
 * are approximate. Swap in a shared store (e.g. Redis) before a public pilot.
 */
export function createRateLimiter(config: RateLimitConfig) {
  return rateLimit({
    ...config,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    handler: (_req, _res, next) => {
      next(new AppError(429, 'RATE_LIMITED', 'Too many requests. Please try again shortly.'));
    },
  });
}
