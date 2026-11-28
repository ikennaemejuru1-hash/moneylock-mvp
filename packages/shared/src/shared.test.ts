import { describe, expect, it } from 'vitest';
import {
  CURRENCY,
  KOBO_PER_NAIRA,
  SIMULATION_NOTICE,
  apiErrorBodySchema,
  classifySupabaseKey,
  healthResponseSchema,
} from './index.js';
import { fakeJwtKey, fakeNewFormatKey } from './testing/fakeKeys.js';

describe('constants', () => {
  it('fixes the MVP currency to NGN with integer kobo', () => {
    expect(CURRENCY).toBe('NGN');
    expect(KOBO_PER_NAIRA).toBe(100);
    expect(Number.isInteger(KOBO_PER_NAIRA)).toBe(true);
  });

  it('states that payments are simulated', () => {
    expect(SIMULATION_NOTICE.toLowerCase()).toContain('simulated');
  });
});

describe('apiErrorBodySchema', () => {
  it('accepts the standard error shape', () => {
    const body = {
      error: {
        code: 'VALIDATION_FAILED',
        message: 'Invalid input',
        requestId: 'abc',
        fields: { title: ['Too short'] },
      },
    };
    expect(apiErrorBodySchema.parse(body)).toEqual(body);
  });

  it('rejects bodies without a code', () => {
    expect(apiErrorBodySchema.safeParse({ error: { message: 'x' } }).success).toBe(false);
  });
});

describe('healthResponseSchema', () => {
  it('accepts a valid health payload', () => {
    const payload = {
      status: 'ok',
      service: 'moneylock-api',
      timestamp: new Date().toISOString(),
    };
    expect(healthResponseSchema.parse(payload)).toEqual(payload);
  });
});

describe('classifySupabaseKey', () => {
  it('recognises new-format keys', () => {
    expect(classifySupabaseKey(fakeNewFormatKey('secret'))).toBe('secret');
    expect(classifySupabaseKey(fakeNewFormatKey('publishable'))).toBe('publishable');
  });

  it('recognises legacy JWT keys by role claim', () => {
    expect(classifySupabaseKey(fakeJwtKey('service_role'))).toBe('secret');
    expect(classifySupabaseKey(fakeJwtKey('anon'))).toBe('publishable');
  });

  it('returns unknown for anything else', () => {
    expect(classifySupabaseKey('not-a-key')).toBe('unknown');
    expect(classifySupabaseKey('a.b.c')).toBe('unknown');
    expect(classifySupabaseKey(fakeJwtKey('authenticated'))).toBe('unknown');
  });
});
