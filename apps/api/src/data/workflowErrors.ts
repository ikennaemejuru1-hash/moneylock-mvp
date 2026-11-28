import type { ErrorCode } from '@moneylock/shared';
import { AppError } from '../lib/errors.js';

/**
 * Workflow failures raised by SQL functions as 'ML:<CODE>'. The in-memory fake throws the same
 * errors, so both data layers behave identically.
 */
const WORKFLOW_ERRORS = {
  NOT_FOUND: [404, 'The requested resource was not found.'],
  FORBIDDEN: [403, 'You do not have permission to do this.'],
  INVALID_TRANSITION: [409, 'This action is not available in the current state.'],
  ALREADY_ACCEPTED: [409, 'This transaction has already been accepted.'],
  PAYMENT_ALREADY_SECURED: [409, 'Payment has already been secured for this transaction.'],
  OTP_EXPIRED: [410, 'This delivery code has expired. Ask the buyer for a new one.'],
  LINK_EXPIRED: [410, 'This link is no longer active.'],
  OTP_LOCKED: [
    422,
    'Too many incorrect attempts. The buyer must issue a new delivery code to continue.',
  ],
  INSPECTION_REQUIRED: [
    409,
    'Final acceptance needs an inspection answer of "Yes, product received as expected."',
  ],
  ACTIVE_DISPUTE: [409, 'A dispute is open on this transaction.'],
  VALIDATION_FAILED: [422, 'The request was not valid.'],
  EVIDENCE_LIMIT: [
    422,
    'You have reached the maximum number of files for this step.',
    'VALIDATION_FAILED',
  ],
  BAD_REQUEST: [400, 'The request could not be processed.'],
} as const satisfies Record<string, readonly [number, string, ErrorCode?]>;

export type WorkflowErrorCode = keyof typeof WORKFLOW_ERRORS;

export function workflowError(code: WorkflowErrorCode, message?: string): AppError {
  const [status, defaultMessage, apiCode] = WORKFLOW_ERRORS[code] as readonly [
    number,
    string,
    ErrorCode?,
  ];
  return new AppError(status, apiCode ?? (code as ErrorCode), message ?? defaultMessage);
}

/** Maps a Postgres error message such as 'ML:INVALID_TRANSITION' to an AppError, if it is one. */
export function parseWorkflowError(message: string | undefined): AppError | undefined {
  const match = /ML:([A-Z_]+)/.exec(message ?? '');
  const code = match?.[1];
  if (code && code in WORKFLOW_ERRORS) return workflowError(code as WorkflowErrorCode);
  return undefined;
}
