import { Writable } from 'node:stream';
import { pino } from 'pino';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { loadEnv } from '../src/config/env.js';
import { sanitizeUrl } from '../src/lib/logger.js';
import { testEnvSource } from './helpers.js';

function captureLogs() {
  const lines: string[] = [];
  const stream = new Writable({
    write(chunk, _encoding, callback) {
      lines.push(String(chunk));
      callback();
    },
  });
  return { lines, logger: pino({ level: 'info' }, stream) };
}

describe('sanitizeUrl', () => {
  it('masks share and courier tokens and drops query strings', () => {
    expect(sanitizeUrl('/api/v1/share/abc123XYZ/accept?x=1')).toBe(
      '/api/v1/share/[REDACTED]/accept',
    );
    expect(sanitizeUrl('/api/v1/courier/tok_en-9')).toBe('/api/v1/courier/[REDACTED]');
    expect(sanitizeUrl('/api/v1/health')).toBe('/api/v1/health');
  });
});

describe('request logging', () => {
  it('never logs headers, credentials or URL tokens', async () => {
    const { lines, logger } = captureLogs();
    const app = createApp({ env: loadEnv(testEnvSource()), logger });

    await request(app)
      .get('/api/v1/share/secret-share-token-value?otp=123456')
      .set('Authorization', 'Bearer very-secret-access-token')
      .set('Cookie', 'session=very-secret-cookie');

    const output = lines.join('\n');
    expect(output).toContain('"statusCode":404');
    expect(output).toContain('/api/v1/share/[REDACTED]');
    for (const secret of [
      'very-secret-access-token',
      'very-secret-cookie',
      'secret-share-token-value',
      '123456',
    ]) {
      expect(output).not.toContain(secret);
    }
  });
});
