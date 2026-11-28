import { API_BASE_PATH } from '@moneylock/shared';
import cors from 'cors';
import express, { type Express } from 'express';
import helmet from 'helmet';
import type { Logger } from 'pino';
import { pinoHttp } from 'pino-http';
import type { Env } from './config/env.js';
import { createSupabaseDataLayer, type DataLayer } from './data/dataLayer.js';
import { createSupabaseAdminClient } from './lib/supabase.js';
import { createLogger, httpSerializers } from './lib/logger.js';
import { errorHandler, notFoundHandler } from './middleware/errorHandler.js';
import {
  DEFAULT_GLOBAL_RATE_LIMIT,
  createRateLimiter,
  type RateLimitConfig,
} from './middleware/rateLimit.js';
import { genRequestId } from './middleware/requestId.js';
import { apiRouter } from './routes/index.js';

export const JSON_BODY_LIMIT = '16kb';

export interface AppOptions {
  env: Env;
  logger?: Logger;
  rateLimit?: RateLimitConfig;
  /** Overrides the /share/* limiter (60 per minute by default). Tests lower it. */
  shareRateLimit?: RateLimitConfig;
  /** Overrides the /courier/* limiter (20 per minute by default). Tests lower it. */
  courierRateLimit?: RateLimitConfig;
  /** Defaults to the Supabase-backed implementation. Tests inject an in-memory fake. */
  data?: DataLayer;
}

export function createApp({
  env,
  logger,
  rateLimit,
  shareRateLimit,
  courierRateLimit,
  data,
}: AppOptions): Express {
  const log = logger ?? createLogger(env);
  const app = express();

  app.disable('x-powered-by');
  app.set('trust proxy', env.TRUST_PROXY_HOPS);

  app.use(
    pinoHttp({
      logger: log,
      genReqId: genRequestId,
      serializers: httpSerializers,
      // Pass raw req/res to our serializers so only the fields they pick are ever logged.
      wrapSerializers: false,
      customLogLevel: (_req, res, err) =>
        err || res.statusCode >= 500 ? 'error' : res.statusCode >= 400 ? 'warn' : 'info',
    }),
  );
  app.use(helmet());
  app.use(
    cors({
      origin: env.CORS_ORIGINS,
      methods: ['GET', 'POST', 'PATCH', 'DELETE'],
      allowedHeaders: ['Authorization', 'Content-Type', 'Idempotency-Key', 'X-Request-Id'],
      exposedHeaders: ['X-Request-Id'],
      maxAge: 600,
    }),
  );
  app.use(express.json({ limit: JSON_BODY_LIMIT }));
  app.use(createRateLimiter(rateLimit ?? DEFAULT_GLOBAL_RATE_LIMIT));

  app.use(
    API_BASE_PATH,
    apiRouter({
      env,
      data: data ?? createSupabaseDataLayer(createSupabaseAdminClient(env)),
      shareRateLimit,
      courierRateLimit,
    }),
  );

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}
