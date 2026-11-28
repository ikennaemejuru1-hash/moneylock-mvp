import { fakeJwtKey, fakeNewFormatKey } from '@moneylock/shared/testing';
import { describe, expect, it } from 'vitest';
import { WebEnvError, parseWebEnv } from './env';

const valid = {
  VITE_SUPABASE_URL: 'https://example.supabase.co',
  VITE_SUPABASE_ANON_KEY: fakeNewFormatKey('publishable'),
};

describe('parseWebEnv', () => {
  it('accepts publishable and legacy anon keys', () => {
    expect(parseWebEnv(valid).apiBaseUrl).toBe('/api/v1');
    expect(
      parseWebEnv({ ...valid, VITE_SUPABASE_ANON_KEY: fakeJwtKey('anon') }).supabaseAnonKey,
    ).toBe(fakeJwtKey('anon'));
  });

  it.each([
    ['new-format secret key', fakeNewFormatKey('secret')],
    ['legacy service_role JWT', fakeJwtKey('service_role')],
  ])('refuses a %s in the browser without echoing it', (_label, key) => {
    let error: unknown;
    try {
      parseWebEnv({ ...valid, VITE_SUPABASE_ANON_KEY: key });
    } catch (e) {
      error = e;
    }
    expect(error).toBeInstanceOf(WebEnvError);
    expect((error as WebEnvError).message).toMatch(/SECRET/);
    expect((error as WebEnvError).message).not.toContain(key);
  });

  it('reports missing variables by name', () => {
    expect(() => parseWebEnv({})).toThrow(/VITE_SUPABASE_URL: Required/);
  });

  it('strips trailing slashes from the API base URL', () => {
    expect(
      parseWebEnv({ ...valid, VITE_API_BASE_URL: 'https://api.example.com/v1/' }).apiBaseUrl,
    ).toBe('https://api.example.com/v1');
  });
});
