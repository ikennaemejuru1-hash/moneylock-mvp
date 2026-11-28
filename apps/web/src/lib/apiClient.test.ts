import { healthResponseSchema } from '@moneylock/shared';
import { describe, expect, it, vi } from 'vitest';
import { ApiError, apiRequest } from './apiClient';

function jsonResponse(status: number, body: unknown, headers: Record<string, string> = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', ...headers },
  });
}

const health = { status: 'ok', service: 'moneylock-api', timestamp: new Date().toISOString() };

describe('apiRequest', () => {
  it('returns the parsed body and sends auth and idempotency headers', async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(jsonResponse(200, health));
    const result = await apiRequest('/health', {
      schema: healthResponseSchema,
      baseUrl: '/api/v1',
      accessToken: 'token-123',
      idempotencyKey: 'key-1',
      fetchImpl,
    });
    expect(result).toEqual(health);
    const [url, init] = fetchImpl.mock.calls[0]!;
    expect(url).toBe('/api/v1/health');
    expect(init?.headers).toMatchObject({
      Authorization: 'Bearer token-123',
      'Idempotency-Key': 'key-1',
    });
  });

  it('turns the standard error body into an ApiError', async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(
      jsonResponse(422, {
        error: {
          code: 'VALIDATION_FAILED',
          message: 'Some fields are invalid.',
          requestId: 'req-1',
          fields: { title: ['Too short'] },
        },
      }),
    );
    const error = await apiRequest('/x', {
      schema: healthResponseSchema,
      baseUrl: '',
      fetchImpl,
    }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({
      status: 422,
      code: 'VALIDATION_FAILED',
      requestId: 'req-1',
      fields: { title: ['Too short'] },
    });
  });

  it('uses a generic message for non-standard error bodies', async () => {
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockResolvedValue(new Response('<html>502</html>', { status: 502 }));
    await expect(
      apiRequest('/x', { schema: healthResponseSchema, baseUrl: '', fetchImpl }),
    ).rejects.toMatchObject({ status: 502, code: 'UNKNOWN_ERROR' });
  });

  it('rejects responses that do not match the schema', async () => {
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockResolvedValue(jsonResponse(200, { status: 'nope' }));
    await expect(
      apiRequest('/x', { schema: healthResponseSchema, baseUrl: '', fetchImpl }),
    ).rejects.toMatchObject({ code: 'INVALID_RESPONSE' });
  });

  it('reports network failures as NETWORK_ERROR', async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockRejectedValue(new TypeError('Failed to fetch'));
    await expect(
      apiRequest('/x', { schema: healthResponseSchema, baseUrl: '', fetchImpl }),
    ).rejects.toMatchObject({ status: 0, code: 'NETWORK_ERROR' });
  });
});
