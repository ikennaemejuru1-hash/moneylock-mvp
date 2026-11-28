import { KOBO_PER_NAIRA } from './constants.js';

export const MIN_AMOUNT_KOBO = 10_000; // ₦100
export const MAX_AMOUNT_KOBO = 1_000_000_000; // ₦10,000,000

/**
 * Parses a typed naira amount ("1,234.5", "₦500", "500.00") into integer kobo using string
 * handling only. Returns null for anything that is not a plain non-negative amount with at
 * most two decimal places. Range checks are the caller's job (see isValidAmountKobo).
 */
export function parseNairaToKobo(input: string): number | null {
  const cleaned = input.trim().replace(/^₦\s*/, '');
  if (!/^(\d{1,3}(,\d{3})+|\d+)(\.\d{1,2})?$/.test(cleaned)) return null;
  const [whole = '', fraction = ''] = cleaned.replace(/,/g, '').split('.');
  if (whole.length > 12) return null;
  const kobo = Number(whole) * KOBO_PER_NAIRA + Number(fraction.padEnd(2, '0'));
  return Number.isSafeInteger(kobo) ? kobo : null;
}

export function isValidAmountKobo(kobo: number): boolean {
  return Number.isSafeInteger(kobo) && kobo >= MIN_AMOUNT_KOBO && kobo <= MAX_AMOUNT_KOBO;
}

/** Formats integer kobo as "₦1,234.56". Always shows two decimals; no floating-point maths. */
export function formatKobo(kobo: number): string {
  if (!Number.isSafeInteger(kobo)) throw new RangeError('Amount must be an integer number of kobo');
  const negative = kobo < 0;
  const abs = Math.abs(kobo);
  const naira = Math.floor(abs / KOBO_PER_NAIRA);
  const rest = String(abs % KOBO_PER_NAIRA).padStart(2, '0');
  const grouped = String(naira).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return `${negative ? '-' : ''}₦${grouped}.${rest}`;
}
