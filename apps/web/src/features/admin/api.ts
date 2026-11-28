import {
  adminCaseFileSchema,
  adminDisputeListSchema,
  adminNoteSchema,
  disputeViewSchema,
  type DisputeCategory,
  type DisputeStatus,
  type ResolveDisputeBody,
} from '@moneylock/shared';
import { apiRequest } from '../../lib/apiClient';

/** Admin endpoints. The API checks the role on every call; the UI guard is only a convenience. */
export const adminApi = {
  list: (
    accessToken: string,
    params: {
      status?: DisputeStatus | undefined;
      category?: DisputeCategory | undefined;
      cursor?: string | undefined;
    },
  ) => {
    const query = new URLSearchParams();
    if (params.status) query.set('status', params.status);
    if (params.category) query.set('category', params.category);
    if (params.cursor) query.set('cursor', params.cursor);
    const qs = query.toString();
    return apiRequest(`/admin/disputes${qs ? `?${qs}` : ''}`, {
      schema: adminDisputeListSchema,
      accessToken,
    });
  },

  caseFile: (accessToken: string, id: string) =>
    apiRequest(`/admin/disputes/${encodeURIComponent(id)}`, {
      schema: adminCaseFileSchema,
      accessToken,
    }),

  setStatus: (accessToken: string, id: string, status: 'UNDER_REVIEW' | 'AWAITING_INFORMATION') =>
    apiRequest(`/admin/disputes/${encodeURIComponent(id)}/status`, {
      method: 'PATCH',
      body: { status },
      schema: disputeViewSchema,
      accessToken,
    }),

  addNote: (accessToken: string, id: string, body: string) =>
    apiRequest(`/admin/disputes/${encodeURIComponent(id)}/notes`, {
      method: 'POST',
      body: { body },
      schema: adminNoteSchema,
      accessToken,
    }),

  resolve: (accessToken: string, id: string, body: ResolveDisputeBody, idempotencyKey: string) =>
    apiRequest(`/admin/disputes/${encodeURIComponent(id)}/resolve`, {
      method: 'POST',
      body,
      schema: disputeViewSchema,
      accessToken,
      idempotencyKey,
    }),
};
