import { z } from 'zod';

/**
 * Error codes returned by the API. Later phases add workflow-specific codes
 * (see design.md §8.3); every code must be listed here so clients can rely on them.
 */
export const ERROR_CODES = [
  'BAD_REQUEST',
  'MALFORMED_JSON',
  'UNAUTHENTICATED',
  'FORBIDDEN',
  'EMAIL_NOT_VERIFIED',
  'NOT_FOUND',
  'INVALID_TRANSITION',
  'ALREADY_ACCEPTED',
  'PAYMENT_ALREADY_SECURED',
  'INSPECTION_REQUIRED',
  'ACTIVE_DISPUTE',
  'OTP_EXPIRED',
  'LINK_EXPIRED',
  'OTP_INCORRECT',
  'OTP_LOCKED',
  'IDEMPOTENCY_KEY_REUSED',
  'PAYLOAD_TOO_LARGE',
  'VALIDATION_FAILED',
  'RATE_LIMITED',
  'INTERNAL_ERROR',
] as const;

export type ErrorCode = (typeof ERROR_CODES)[number];

export const fieldErrorsSchema = z.record(z.string(), z.array(z.string()));
export type FieldErrors = z.infer<typeof fieldErrorsSchema>;

/**
 * Shape of every non-2xx API response body.
 * `code` is a plain string on the client side so that an older client can still
 * parse an error code introduced by a newer server.
 */
export const apiErrorBodySchema = z.object({
  error: z.object({
    code: z.string().min(1),
    message: z.string(),
    requestId: z.string().optional(),
    fields: fieldErrorsSchema.optional(),
  }),
});

export type ApiErrorBody = z.infer<typeof apiErrorBodySchema>;
