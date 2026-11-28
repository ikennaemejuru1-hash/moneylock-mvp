import { apiErrorBodySchema, type FieldErrors } from '@moneylock/shared';
import type { z } from 'zod';
import { getApiBaseUrl } from './env';

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly requestId?: string,
    readonly fields?: FieldErrors,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

export interface ApiRequestOptions<T> {
  method?: 'GET' | 'POST' | 'PATCH' | 'DELETE';
  body?: unknown;
  /** Response schema. Responses that don't match are treated as errors. */
  schema: z.ZodType<T>;
  accessToken?: string;
  idempotencyKey?: string;
  signal?: AbortSignal;
  baseUrl?: string;
  fetchImpl?: typeof fetch;
}

const GENERIC_MESSAGE = 'Something went wrong. Please try again.';

export async function apiRequest<T>(path: string, options: ApiRequestOptions<T>): Promise<T> {
  const {
    method = 'GET',
    body,
    schema,
    accessToken,
    idempotencyKey,
    signal,
    baseUrl = getApiBaseUrl(),
    fetchImpl = fetch,
  } = options;

  const headers: Record<string, string> = { Accept: 'application/json' };
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (accessToken) headers.Authorization = `Bearer ${accessToken}`;
  if (idempotencyKey) headers['Idempotency-Key'] = idempotencyKey;

  let response: Response;
  try {
    response = await fetchImpl(`${baseUrl}${path}`, {
      method,
      headers,
      body: body === undefined ? null : JSON.stringify(body),
      credentials: 'same-origin',
      ...(signal ? { signal } : {}),
    });
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') throw error;
    throw new ApiError(0, 'NETWORK_ERROR', 'Unable to reach MoneyLock. Check your connection.');
  }

  const requestId = response.headers.get('x-request-id') ?? undefined;
  const payload: unknown = await response.json().catch(() => undefined);

  if (!response.ok) {
    const parsed = apiErrorBodySchema.safeParse(payload);
    if (parsed.success) {
      const { code, message, fields } = parsed.data.error;
      throw new ApiError(
        response.status,
        code,
        message,
        parsed.data.error.requestId ?? requestId,
        fields,
      );
    }
    throw new ApiError(response.status, 'UNKNOWN_ERROR', GENERIC_MESSAGE, requestId);
  }

  const parsed = schema.safeParse(payload);
  if (!parsed.success) {
    throw new ApiError(response.status, 'INVALID_RESPONSE', GENERIC_MESSAGE, requestId);
  }
  return parsed.data;
}
