import { fakeJwtKey } from '@moneylock/shared/testing';
import { pino } from 'pino';
import { createApp, type AppOptions } from '../src/app.js';
import { loadEnv } from '../src/config/env.js';

export function testEnvSource(overrides: Record<string, string | undefined> = {}) {
  return {
    NODE_ENV: 'test',
    LOG_LEVEL: 'silent',
    SUPABASE_URL: 'http://127.0.0.1:54321',
    SUPABASE_SERVICE_ROLE_KEY: fakeJwtKey('service_role'),
    ...overrides,
  };
}

export function buildTestApp(options: Partial<AppOptions> = {}) {
  const env = loadEnv(testEnvSource());
  return createApp({ env, logger: pino({ level: 'silent' }), ...options });
}
