import { randomUUID } from 'node:crypto';
import { courierLinkIssuedSchema, deliveryOtpResponseSchema } from '@moneylock/shared';
import { pino } from 'pino';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { loadEnv } from '../src/config/env.js';
import { decryptOtp, encryptOtp, generateOtp, hashToken, otpMatches } from '../src/lib/otp.js';
import { FakeDataLayer } from './fakeDataLayer.js';
import { testEnvSource } from './helpers.js';

const KEY = testEnvSource().OTP_ENCRYPTION_KEY;

describe('OTP crypto', () => {
  it('generates zero-padded 6-digit codes', () => {
    for (let i = 0; i < 200; i += 1) expect(generateOtp()).toMatch(/^\d{6}$/);
  });

  it('round-trips through AES-256-GCM with a fresh IV each time', () => {
    const a = encryptOtp('042917', KEY);
    const b = encryptOtp('042917', KEY);
    expect(a).not.toBe(b);
    expect(a).not.toContain('042917');
    expect(decryptOtp(a, KEY)).toBe('042917');
  });

  it('fails to decrypt with the wrong key or tampered data', () => {
    const wrongKey = Buffer.alloc(32, 9).toString('base64');
    const sealed = encryptOtp('123456', KEY);
    expect(() => decryptOtp(sealed, wrongKey)).toThrow();
    const [iv, tag, body] = sealed.split('.');
    const flipped = Buffer.from(body ?? '', 'base64url');
    flipped[0] = (flipped[0] ?? 0) ^ 1;
    expect(() => decryptOtp(`${iv}.${tag}.${flipped.toString('base64url')}`, KEY)).toThrow();
  });

  it('compares codes exactly', () => {
    expect(otpMatches('123456', '123456')).toBe(true);
    expect(otpMatches('123456', '123457')).toBe(false);
    expect(otpMatches('123456', '12345')).toBe(false);
  });

  it('hashes tokens to a stable hex digest', () => {
    expect(hashToken('abc')).toMatch(/^[0-9a-f]{64}$/);
    expect(hashToken('abc')).toBe(hashToken('abc'));
  });
});

describe('OTP never reaches the logs', () => {
  it('keeps the code and the courier token out of every log line', async () => {
    const lines: string[] = [];
    const logger = pino(
      { level: 'trace' },
      {
        write: (line: string) => {
          lines.push(line);
        },
      },
    );
    const data = new FakeDataLayer();
    const seller = data.addUser(randomUUID(), { fullName: 'Sam Seller' });
    const buyer = data.addUser(randomUUID(), { fullName: 'Bola Buyer' });
    const app = createApp({
      env: loadEnv(testEnvSource({ LOG_LEVEL: 'trace' })),
      logger,
      data,
      rateLimit: { windowMs: 60_000, limit: 1000 },
    });
    const as = (u: { token: string }) => ({ Authorization: `Bearer ${u.token}` });
    const post = (path: string, u: { token: string }, body: object, key?: string) =>
      request(app)
        .post(`/api/v1${path}`)
        .set(as(u))
        .set('Idempotency-Key', key ?? randomUUID())
        .send(body);

    const created = await post('/transactions', seller, {
      creatorRole: 'SELLER',
      title: 'Used phone',
      description: '',
      amountKobo: 500_000,
      deliveryMethod: 'COURIER',
      estDeliveryDays: 3,
    });
    const id = created.body.id as string;
    await post(`/share/${created.body.shareToken as string}/accept`, buyer, { acceptTerms: true });
    await post(`/transactions/${id}/payment`, buyer, { outcome: 'SUCCESS' });
    await post(`/transactions/${id}/dispatch`, seller, {});
    const code = deliveryOtpResponseSchema.parse(
      (await request(app).get(`/api/v1/transactions/${id}/delivery/otp`).set(as(buyer))).body,
    ).code;
    const link = courierLinkIssuedSchema.parse(
      (await post(`/transactions/${id}/courier-link`, seller, {})).body,
    );
    const wrong = code === '000000' ? '000001' : '000000';
    await post(`/transactions/${id}/delivery/verify`, seller, { otp: wrong });
    await request(app).post(`/api/v1/courier/${link.token}/verify`).send({ otp: wrong });
    await request(app).post(`/api/v1/courier/${link.token}/verify`).send({ otp: code });

    expect(lines.length).toBeGreaterThan(0);
    const all = lines.join('\n');
    expect(all).not.toContain(link.token);
    expect(all).not.toContain(`"otp":"${code}"`);
    expect(all).not.toMatch(new RegExp(`(?<![0-9a-f-])${code}(?![0-9a-f])`));
  });
});

describe('courier rate limit (design 8.6)', () => {
  it('returns 429 after the configured number of requests', async () => {
    const app = createApp({
      env: loadEnv(testEnvSource()),
      logger: pino({ level: 'silent' }),
      data: new FakeDataLayer(),
      courierRateLimit: { windowMs: 60_000, limit: 2 },
    });
    const token = 'D'.repeat(43);
    const codes: number[] = [];
    for (let i = 0; i < 4; i += 1) {
      codes.push(
        (await request(app).post(`/api/v1/courier/${token}/verify`).send({ otp: '123456' })).status,
      );
    }
    expect(codes).toEqual([404, 404, 429, 429]);
  });
});
