import { apiErrorBodySchema, meResponseSchema } from '@moneylock/shared';
import express from 'express';
import request from 'supertest';
import { pino } from 'pino';
import { describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { loadEnv } from '../src/config/env.js';
import { getAuth, requireAdmin, requireAuth } from '../src/middleware/auth.js';
import { errorHandler } from '../src/middleware/errorHandler.js';
import { FakeDataLayer } from './fakeDataLayer.js';
import { testEnvSource } from './helpers.js';

const USER_ID = '11111111-1111-4111-8111-111111111111';
const ADMIN_ID = '22222222-2222-4222-8222-222222222222';

function setup(envOverrides: Record<string, string | undefined> = {}) {
  const data = new FakeDataLayer();
  const user = data.addUser(USER_ID, { fullName: 'Ada Buyer' });
  const admin = data.addUser(ADMIN_ID, { role: 'admin' });
  const env = loadEnv(testEnvSource(envOverrides));
  const app = createApp({ env, logger: pino({ level: 'silent' }), data });

  // A throwaway admin-only route to exercise requireAdmin until real admin routes exist.
  const guarded = express();
  guarded.get(
    '/admin-only',
    requireAuth({ data, requireEmailVerified: env.REQUIRE_EMAIL_VERIFIED }),
    requireAdmin,
    (_req, res) => {
      res.json({ ok: true });
    },
  );
  guarded.get('/whoami', requireAuth({ data, requireEmailVerified: false }), (_req, res) => {
    res.json({ id: getAuth(res).userId });
  });
  guarded.use(errorHandler);
  return { data, user, admin, app, guarded };
}

describe('GET /api/v1/me', () => {
  it('returns 401 without a token', async () => {
    const { app } = setup();
    const res = await request(app).get('/api/v1/me');
    expect(res.status).toBe(401);
    expect(apiErrorBodySchema.parse(res.body).error.code).toBe('UNAUTHENTICATED');
  });

  it('returns 401 for malformed, unknown or profile-less tokens', async () => {
    const { app, data } = setup();
    data.addOrphanToken('orphan');
    for (const header of ['Basic abc', 'Bearer', 'Bearer not-a-real-token', 'Bearer orphan']) {
      const res = await request(app).get('/api/v1/me').set('Authorization', header);
      expect(res.status, header).toBe(401);
    }
  });

  it('returns the profile for a valid token', async () => {
    const { app, user } = setup();
    const res = await request(app).get('/api/v1/me').set('Authorization', `Bearer ${user.token}`);
    expect(res.status).toBe(200);
    expect(meResponseSchema.parse(res.body)).toEqual({
      id: USER_ID,
      fullName: 'Ada Buyer',
      email: `${USER_ID}@example.com`,
      role: 'user',
      emailVerified: true,
    });
    expect(res.headers['cache-control']).toBe('no-store');
  });

  it('still serves unverified users so the UI can prompt them', async () => {
    const { app, data } = setup({ REQUIRE_EMAIL_VERIFIED: 'true' });
    const u = data.addUser('33333333-3333-4333-8333-333333333333', { emailVerified: false });
    const res = await request(app).get('/api/v1/me').set('Authorization', `Bearer ${u.token}`);
    expect(res.status).toBe(200);
    expect(res.body.emailVerified).toBe(false);
  });
});

describe('requireAuth and requireAdmin', () => {
  it('rejects unauthenticated requests with 401', async () => {
    const { guarded } = setup();
    expect((await request(guarded).get('/admin-only')).status).toBe(401);
  });

  it('rejects non-admins with 403 and allows admins', async () => {
    const { guarded, user, admin } = setup();
    const denied = await request(guarded)
      .get('/admin-only')
      .set('Authorization', `Bearer ${user.token}`);
    expect(denied.status).toBe(403);
    expect(denied.body.error.code).toBe('FORBIDDEN');

    const allowed = await request(guarded)
      .get('/admin-only')
      .set('Authorization', `Bearer ${admin.token}`);
    expect(allowed.status).toBe(200);
  });

  it('responds 403 EMAIL_NOT_VERIFIED on protected routes when verification is required', async () => {
    const { data } = setup();
    const unverified = data.addUser('44444444-4444-4444-8444-444444444444', {
      emailVerified: false,
    });
    const strict = express();
    strict.get('/protected', requireAuth({ data, requireEmailVerified: true }), (_req, res) => {
      res.json({ ok: true });
    });
    strict.use(errorHandler);
    const res = await request(strict)
      .get('/protected')
      .set('Authorization', `Bearer ${unverified.token}`);
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('EMAIL_NOT_VERIFIED');
  });
});
