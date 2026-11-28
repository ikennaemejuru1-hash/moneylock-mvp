import { describe, expect, it } from 'vitest';
import {
  acceptBodySchema,
  createTransactionBodySchema,
  dispatchBodySchema,
  listTransactionsQuerySchema,
  paymentBodySchema,
  shareTokenSchema,
} from './transactions.js';

const valid = {
  creatorRole: 'SELLER',
  title: 'Used phone',
  description: 'Good condition',
  amountKobo: 500_000,
  deliveryMethod: 'COURIER',
  estDeliveryDays: 3,
};

describe('createTransactionBodySchema', () => {
  it('accepts a valid body and trims text', () => {
    const r = createTransactionBodySchema.parse({ ...valid, title: '  Used phone  ' });
    expect(r.title).toBe('Used phone');
  });

  it.each([
    ['short title', { title: 'ab' }, 'title'],
    ['long title', { title: 'a'.repeat(121) }, 'title'],
    ['long description', { description: 'a'.repeat(2001) }, 'description'],
    ['price below minimum', { amountKobo: 9_999 }, 'amountKobo'],
    ['price above maximum', { amountKobo: 1_000_000_001 }, 'amountKobo'],
    ['fractional kobo', { amountKobo: 10_000.5 }, 'amountKobo'],
    ['string price', { amountKobo: '500000' }, 'amountKobo'],
    ['bad currency', { currency: 'USD' }, 'currency'],
    ['bad role', { creatorRole: 'ADMIN' }, 'creatorRole'],
    ['bad delivery method', { deliveryMethod: 'DRONE' }, 'deliveryMethod'],
    ['long notes', { deliveryNotes: 'a'.repeat(501) }, 'deliveryNotes'],
    ['zero days', { estDeliveryDays: 0 }, 'estDeliveryDays'],
    ['61 days', { estDeliveryDays: 61 }, 'estDeliveryDays'],
  ])('rejects %s', (_name, patch, field) => {
    const r = createTransactionBodySchema.safeParse({ ...valid, ...patch });
    expect(r.success).toBe(false);
    if (!r.success) expect(r.error.issues.some((i) => i.path[0] === field)).toBe(true);
  });

  it('rejects unknown keys', () => {
    expect(createTransactionBodySchema.safeParse({ ...valid, status: 'COMPLETED' }).success).toBe(
      false,
    );
  });

  it('accepts NGN and the boundary values', () => {
    expect(
      createTransactionBodySchema.safeParse({
        ...valid,
        currency: 'NGN',
        amountKobo: 10_000,
        estDeliveryDays: 60,
        title: 'abc',
        description: '',
      }).success,
    ).toBe(true);
    expect(
      createTransactionBodySchema.safeParse({ ...valid, amountKobo: 1_000_000_000 }).success,
    ).toBe(true);
  });
});

describe('other schemas', () => {
  it('requires acceptTerms to be exactly true', () => {
    expect(acceptBodySchema.safeParse({ acceptTerms: true }).success).toBe(true);
    expect(acceptBodySchema.safeParse({ acceptTerms: false }).success).toBe(false);
    expect(acceptBodySchema.safeParse({}).success).toBe(false);
  });

  it('only allows SUCCESS or FAILURE for payment', () => {
    expect(paymentBodySchema.safeParse({ outcome: 'SUCCESS' }).success).toBe(true);
    expect(paymentBodySchema.safeParse({ outcome: 'FAILURE' }).success).toBe(true);
    expect(paymentBodySchema.safeParse({ outcome: 'MAYBE' }).success).toBe(false);
    expect(paymentBodySchema.safeParse({ outcome: 'SUCCESS', amount: 1 }).success).toBe(false);
  });

  it('limits carrier and tracking reference to 80 characters', () => {
    expect(dispatchBodySchema.safeParse({}).success).toBe(true);
    expect(dispatchBodySchema.safeParse({ carrier: 'a'.repeat(81) }).success).toBe(false);
    expect(dispatchBodySchema.safeParse({ trackingRef: 'a'.repeat(81) }).success).toBe(false);
  });

  it('validates share tokens as 43 base64url characters', () => {
    expect(shareTokenSchema.safeParse('a'.repeat(43)).success).toBe(true);
    expect(shareTokenSchema.safeParse('a'.repeat(42)).success).toBe(false);
    expect(shareTokenSchema.safeParse(`${'a'.repeat(42)}+`).success).toBe(false);
  });

  it('coerces and bounds list query parameters', () => {
    expect(listTransactionsQuerySchema.parse({ as: 'BUYER' }).limit).toBe(20);
    expect(listTransactionsQuerySchema.parse({ as: 'BUYER', limit: '5' }).limit).toBe(5);
    expect(listTransactionsQuerySchema.safeParse({ as: 'BUYER', limit: '51' }).success).toBe(false);
    expect(listTransactionsQuerySchema.safeParse({ as: 'ADMIN' }).success).toBe(false);
    expect(listTransactionsQuerySchema.safeParse({ as: 'BUYER', status: 'NOPE' }).success).toBe(
      false,
    );
  });
});
