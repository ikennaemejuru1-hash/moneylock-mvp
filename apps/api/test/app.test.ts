import { apiErrorBodySchema, healthResponseSchema } from '@moneylock/shared';
import { Router } from 'express';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { loadEnv } from '../src/config/env.js';
import { AppError } from '../src/lib/errors.js';
import { errorHandler } from '../src/middleware/errorHandler.js';
import { buildTestApp, testEnvSource } from './helpers.js';

describe('GET /api/v1/health', () => {
  it('returns a valid health payload', async () => {
    const res = await request(buildTestApp()).get('/api/v1/health');
    expect(res.status).toBe(200);
    expect(healthResponseSchema.parse(res.body).status).toBe('ok');
  });

  it('sets security and no-store headers', async () => {
    const res = await request(buildTestApp()).get('/api/v1/health');
    expect(res.headers['x-powered-by']).toBeUndefined();
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['strict-transport-security']).toBeDefined();
    expect(res.headers['content-security-policy']).toBeDefined();
    expect(res.headers['cache-control']).toBe('no-store');
  });

  it('generates a request ID, or reuses a well-formed incoming one', async () => {
    const generated = await request(buildTestApp()).get('/api/v1/health');
    expect(generated.headers['x-request-id']).toMatch(/^[0-9a-f-]{36}$/);

    const reused = await request(buildTestApp())
      .get('/api/v1/health')
      .set('X-Request-Id', 'trace-12345678');
    expect(reused.headers['x-request-id']).toBe('trace-12345678');

    const replaced = await request(buildTestApp())
      .get('/api/v1/health')
      .set('X-Request-Id', '<script>alert(1)</script>');
    expect(replaced.headers['x-request-id']).not.toContain('<');
  });
});

describe('error handling', () => {
  it('returns the standard error shape for unknown routes', async () => {
    const res = await request(buildTestApp()).get('/api/v1/does-not-exist');
    expect(res.status).toBe(404);
    const body = apiErrorBodySchema.parse(res.body);
    expect(body.error.code).toBe('NOT_FOUND');
    expect(body.error.requestId).toBe(res.headers['x-request-id']);
  });

  it('rejects malformed JSON with 400 MALFORMED_JSON', async () => {
    const res = await request(buildTestApp())
      .post('/api/v1/health')
      .set('Content-Type', 'application/json')
      .send('{"broken":');
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('MALFORMED_JSON');
  });

  it('rejects oversized bodies with 413', async () => {
    const res = await request(buildTestApp())
      .post('/api/v1/health')
      .set('Content-Type', 'application/json')
      .send(JSON.stringify({ data: 'x'.repeat(20 * 1024) }));
    expect(res.status).toBe(413);
    expect(res.body.error.code).toBe('PAYLOAD_TOO_LARGE');
  });
});

describe('errorHandler', () => {
  // Minimal app that exercises the handler directly with routes that throw.
  async function appThatThrows(error: unknown) {
    const { default: express } = await import('express');
    const { pinoHttp } = await import('pino-http');
    const { pino } = await import('pino');
    const app = express();
    app.use(pinoHttp({ logger: pino({ level: 'silent' }) }));
    const router = Router();
    router.get('/boom', () => {
      throw error;
    });
    router.get('/async-boom', async () => {
      await Promise.resolve();
      throw error;
    });
    app.use(router);
    app.use(errorHandler);
    return app;
  }

  it('hides internal error details', async () => {
    const app = await appThatThrows(new Error('database password is hunter2'));
    for (const path of ['/boom', '/async-boom']) {
      const res = await request(app).get(path);
      expect(res.status).toBe(500);
      expect(res.body.error.code).toBe('INTERNAL_ERROR');
      expect(JSON.stringify(res.body)).not.toContain('hunter2');
      expect(res.body.error).not.toHaveProperty('stack');
    }
  });

  it('passes AppError status, code and fields through', async () => {
    const app = await appThatThrows(
      new AppError(403, 'FORBIDDEN', 'Not allowed.', { role: ['Not permitted'] }),
    );
    const res = await request(app).get('/boom');
    expect(res.status).toBe(403);
    expect(res.body.error).toMatchObject({
      code: 'FORBIDDEN',
      message: 'Not allowed.',
      fields: { role: ['Not permitted'] },
    });
  });

  it('maps Zod validation errors to 422 with field errors', async () => {
    const schema = z.object({ title: z.string().min(3) }).strict();
    const result = schema.safeParse({ title: 'x' });
    const app = await appThatThrows(result.error);
    const res = await request(app).get('/boom');
    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe('VALIDATION_FAILED');
    expect(res.body.error.fields.title).toHaveLength(1);
  });
});

describe('rate limiting', () => {
  it('returns 429 RATE_LIMITED once the limit is exceeded', async () => {
    const app = buildTestApp({ rateLimit: { windowMs: 60_000, limit: 2 } });
    await request(app).get('/api/v1/health').expect(200);
    await request(app).get('/api/v1/health').expect(200);
    const res = await request(app).get('/api/v1/health');
    expect(res.status).toBe(429);
    expect(res.body.error.code).toBe('RATE_LIMITED');
  });
});

describe('CORS', () => {
  it('allows origins on the allowlist', async () => {
    const env = loadEnv(testEnvSource({ CORS_ORIGINS: 'https://app.example.com' }));
    const res = await request(buildTestApp({ env }))
      .get('/api/v1/health')
      .set('Origin', 'https://app.example.com');
    expect(res.headers['access-control-allow-origin']).toBe('https://app.example.com');
  });

  it('does not allow origins outside the allowlist', async () => {
    const res = await request(buildTestApp())
      .get('/api/v1/health')
      .set('Origin', 'https://evil.example.com');
    expect(res.headers['access-control-allow-origin']).toBeUndefined();
  });
});
