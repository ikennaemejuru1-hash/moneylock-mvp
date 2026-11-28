import type { ErrorCode, FieldErrors } from '@moneylock/shared';

/**
 * An expected, client-facing error. Anything thrown that is not an AppError is treated
 * as an internal error and its details are never sent to the client.
 */
export class AppError extends Error {
  readonly status: number;
  readonly code: ErrorCode;
  readonly fields: FieldErrors | undefined;

  constructor(status: number, code: ErrorCode, message: string, fields?: FieldErrors) {
    super(message);
    this.name = 'AppError';
    this.status = status;
    this.code = code;
    this.fields = fields;
  }
}
