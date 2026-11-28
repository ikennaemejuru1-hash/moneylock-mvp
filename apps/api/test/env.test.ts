import { fakeJwtKey, fakeNewFormatKey } from '@moneylock/shared/testing';
import { describe, expect, it } from 'vitest';
import { EnvValidationError, loadEnv } from '../src/config/env.js';
import { testEnvSource } from './helpers.js';

function captureIssues(source: Record<string, string | undefined>): string[] {
  try {
    loadEnv(source);
  } catch (error) {
    if (error instanceof EnvValidationError) return error.issues;
    throw error;
  }
  throw new Error('expected loadEnv to throw');
}

describe('loadEnv', () => {
  it('parses a valid configuration and applies defaults', () => {
    const env = loadEnv(testEnvSource({ NODE_ENV: undefined, LOG_LEVEL: undefined }));
    expect(env.NODE_ENV).toBe('development');
    expect(env.PORT).toBe(4000);
    expect(env.LOG_LEVEL).toBe('info');
    expect(env.CORS_ORIGINS).toEqual([]);
    expect(env.TRUST_PROXY_HOPS).toBe(0);
    expect(env.REQUIRE_EMAIL_VERIFIED).toBe(false);
  });

  it('reports every missing required variable by name', () => {
    const issues = captureIssues({});
    expect(issues).toEqual(
      expect.arrayContaining([
        expect.stringMatching(/^SUPABASE_URL:/),
        expect.stringMatching(/^SUPABASE_SERVICE_ROLE_KEY:/),
        expect.stringMatching(/^OTP_ENCRYPTION_KEY:/),
      ]),
    );
  });

  it('never includes secret values in error messages', () => {
    const publishable = fakeNewFormatKey('publishable');
    const error = (() => {
      try {
        loadEnv(testEnvSource({ SUPABASE_SERVICE_ROLE_KEY: publishable, SUPABASE_URL: 'nope' }));
      } catch (e) {
        return e as Error;
      }
      return undefined;
    })();
    expect(error).toBeInstanceOf(EnvValidationError);
    expect(error?.message).not.toContain(publishable);
    expect(error?.message).not.toContain('nope');
  });

  it('rejects a publishable or anon key as the service-role key', () => {
    for (const key of [fakeNewFormatKey('publishable'), fakeJwtKey('anon')]) {
      const issues = captureIssues(testEnvSource({ SUPABASE_SERVICE_ROLE_KEY: key }));
      expect(issues.join('\n')).toMatch(/SUPABASE_SERVICE_ROLE_KEY: .*secret/);
    }
  });

  it('accepts a new-format secret key', () => {
    const env = loadEnv(testEnvSource({ SUPABASE_SERVICE_ROLE_KEY: fakeNewFormatKey('secret') }));
    expect(env.SUPABASE_SERVICE_ROLE_KEY).toBe(fakeNewFormatKey('secret'));
  });

  it('requires OTP_ENCRYPTION_KEY to be 32 base64 bytes and never echoes it', () => {
    const short = Buffer.alloc(16, 1).toString('base64');
    const issues = captureIssues(testEnvSource({ OTP_ENCRYPTION_KEY: short }));
    expect(issues).toContain('OTP_ENCRYPTION_KEY: Must be 32 random bytes, base64 encoded');
    expect(issues.join('\n')).not.toContain(short);
  });

  it('requires https for Supabase in production', () => {
    const issues = captureIssues(
      testEnvSource({ NODE_ENV: 'production', SUPABASE_URL: 'http://example.supabase.co' }),
    );
    expect(issues).toContain('SUPABASE_URL: Must use https in production');
  });

  it('parses and validates CORS origins', () => {
    const env = loadEnv(
      testEnvSource({ CORS_ORIGINS: 'http://localhost:5173, https://app.example.com' }),
    );
    expect(env.CORS_ORIGINS).toEqual(['http://localhost:5173', 'https://app.example.com']);

    const issues = captureIssues(testEnvSource({ CORS_ORIGINS: 'https://app.example.com/path' }));
    expect(issues.join('\n')).toMatch(/^CORS_ORIGINS/);
  });

  it('only accepts literal true/false for boolean flags', () => {
    expect(loadEnv(testEnvSource({ REQUIRE_EMAIL_VERIFIED: 'true' })).REQUIRE_EMAIL_VERIFIED).toBe(
      true,
    );
    const issues = captureIssues(testEnvSource({ REQUIRE_EMAIL_VERIFIED: 'yes' }));
    expect(issues.join('\n')).toMatch(/^REQUIRE_EMAIL_VERIFIED/);
  });
});
