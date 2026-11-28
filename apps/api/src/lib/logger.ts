import type { IncomingMessage, ServerResponse } from 'node:http';
import { pino, type Logger } from 'pino';
import type { Env } from '../config/env.js';

/**
 * Paths removed from every log line. Request bodies are never logged; these cover any object
 * we log explicitly.
 */
export const REDACT_PATHS = [
  '*.password',
  '*.otp',
  '*.token',
  '*.accessToken',
  '*.refreshToken',
  '*.serviceRoleKey',
  '*.apiKey',
];

/** Path segments that carry bearer-style tokens (share and courier links). */
const TOKEN_PATH = /\/(share|courier)\/[^/?#]+/g;

/** Removes tokens from paths and drops the query string. */
export function sanitizeUrl(url: string | undefined): string | undefined {
  if (!url) return url;
  const path = url.split('?')[0] ?? '';
  return path.replace(TOKEN_PATH, '/$1/[REDACTED]');
}

/** Minimal request/response fields: no headers, so no Authorization or cookies, ever. */
export const httpSerializers = {
  req: (req: IncomingMessage & { id?: unknown; originalUrl?: string }) => ({
    id: req.id,
    method: req.method,
    url: sanitizeUrl(req.originalUrl ?? req.url),
  }),
  res: (res: ServerResponse) => ({ statusCode: res.statusCode }),
};

export function createLogger(env: Pick<Env, 'LOG_LEVEL' | 'NODE_ENV'>): Logger {
  return pino({
    level: env.LOG_LEVEL,
    base: { service: 'moneylock-api', env: env.NODE_ENV },
    redact: { paths: REDACT_PATHS, censor: '[REDACTED]' },
    timestamp: pino.stdTimeFunctions.isoTime,
  });
}
