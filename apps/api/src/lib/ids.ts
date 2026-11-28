import { randomBytes, randomInt } from 'node:crypto';

// No 0/O/1/I/L so references are easy to read out over the phone.
const ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';

function code(length: number): string {
  let out = '';
  for (let i = 0; i < length; i += 1) out += ALPHABET[randomInt(ALPHABET.length)];
  return out;
}

export const newTransactionReference = (): string => `ML-${code(8)}`;
export const newDisputeReference = (): string => `DSP-${code(6)}`;
export const newPaymentReference = (): string => `SIM-${code(8)}`;

/** 32 random bytes as base64url (43 characters, 256 bits). */
export const newShareToken = (): string => randomBytes(32).toString('base64url');
