import { describe, expect, it } from 'vitest';
import { formatKobo, isValidAmountKobo, parseNairaToKobo } from './money.js';

describe('parseNairaToKobo', () => {
  it.each([
    ['100', 10_000],
    ['100.5', 10_050],
    ['100.05', 10_005],
    ['1,234.56', 123_456],
    ['₦ 2,500', 250_000],
    ['0.01', 1],
    ['0', 0],
    ['10000000', 1_000_000_000],
    ['  500  ', 50_000],
  ])('parses %s', (input, kobo) => {
    expect(parseNairaToKobo(input)).toBe(kobo);
  });

  it.each([
    '',
    'abc',
    '-5',
    '1.234',
    '1.',
    '.5',
    '1,23',
    '1e5',
    '1,2345',
    '$5',
    '1 000',
    '99999999999999',
  ])('rejects %j', (input) => {
    expect(parseNairaToKobo(input)).toBeNull();
  });

  it('avoids floating-point drift (19.99 and 0.07 style values)', () => {
    expect(parseNairaToKobo('19.99')).toBe(1999);
    expect(parseNairaToKobo('1.15')).toBe(115);
    expect(parseNairaToKobo('0.07')).toBe(7);
  });
});

describe('formatKobo', () => {
  it.each([
    [0, '₦0.00'],
    [1, '₦0.01'],
    [10_000, '₦100.00'],
    [123_456, '₦1,234.56'],
    [1_000_000_000, '₦10,000,000.00'],
    [-250, '-₦2.50'],
  ])('formats %d', (kobo, text) => {
    expect(formatKobo(kobo)).toBe(text);
  });

  it('rejects non-integers', () => {
    expect(() => formatKobo(1.5)).toThrow(RangeError);
  });

  it('round-trips with the parser', () => {
    for (const kobo of [10_000, 10_001, 99_999, 123_456_789, 1_000_000_000]) {
      expect(parseNairaToKobo(formatKobo(kobo))).toBe(kobo);
    }
  });
});

describe('isValidAmountKobo', () => {
  it('enforces the 100 naira to 10 million naira range', () => {
    expect(isValidAmountKobo(9_999)).toBe(false);
    expect(isValidAmountKobo(10_000)).toBe(true);
    expect(isValidAmountKobo(1_000_000_000)).toBe(true);
    expect(isValidAmountKobo(1_000_000_001)).toBe(false);
    expect(isValidAmountKobo(10_000.5)).toBe(false);
    expect(isValidAmountKobo(Number.NaN)).toBe(false);
  });
});
