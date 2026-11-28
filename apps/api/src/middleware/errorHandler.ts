import type { ApiErrorBody } from '@moneylock/shared';
import type { ErrorRequestHandler, RequestHandler } from 'express';
import { ZodError, z } from 'zod';
import { AppError } from '../lib/errors.js';

export const notFoundHandler: RequestHandler = (_req, _res, next) => {
  next(new AppError(404, 'NOT_FOUND', 'The requested resource was not found.'));
};

/** Errors raised by express.json() carry a `type` and `status`. */
function isBodyParserError(err: unknown): err is { type: string; status: number } {
  return (
    typeof err === 'object' &&
    err !== null &&
    'type' in err &&
    typeof (err as { type: unknown }).type === 'string' &&
    'status' in err
  );
}

function toAppError(err: unknown): AppError | undefined {
  if (err instanceof AppError) return err;

  if (err instanceof ZodError) {
    const flattened = z.flattenError(err);
    const fields: Record<string, string[]> = {};
    for (const [key, messages] of Object.entries(flattened.fieldErrors)) {
      if (Array.isArray(messages) && messages.length > 0) fields[key] = messages as string[];
    }
    if (flattened.formErrors.length > 0) fields._root = flattened.formErrors;
    return new AppError(422, 'VALIDATION_FAILED', 'Some fields are invalid.', fields);
  }

  if (isBodyParserError(err)) {
    if (err.type === 'entity.parse.failed') {
      return new AppError(400, 'MALFORMED_JSON', 'The request body is not valid JSON.');
    }
    if (err.type === 'entity.too.large') {
      return new AppError(413, 'PAYLOAD_TOO_LARGE', 'The request body is too large.');
    }
    return new AppError(400, 'BAD_REQUEST', 'The request could not be processed.');
  }

  return undefined;
}

export const errorHandler: ErrorRequestHandler = (err, req, res, next) => {
  if (res.headersSent) {
    next(err);
    return;
  }

  const requestId = String(req.id);
  const appError = toAppError(err);

  if (appError) {
    if (appError.status >= 500) req.log.error({ err }, 'request failed');
    const body: ApiErrorBody = {
      error: {
        code: appError.code,
        message: appError.message,
        requestId,
        ...(appError.fields ? { fields: appError.fields } : {}),
      },
    };
    res.status(appError.status).json(body);
    return;
  }

  // Unexpected error: log full detail server-side, return a generic message.
  req.log.error({ err }, 'unhandled error');
  const body: ApiErrorBody = {
    error: {
      code: 'INTERNAL_ERROR',
      message: 'Something went wrong. Please try again.',
      requestId,
    },
  };
  res.status(500).json(body);
};
