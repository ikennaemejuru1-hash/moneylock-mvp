import { disputeViewSchema, type DisputeCategory, type EvidenceMimeType } from '@moneylock/shared';
import { apiRequest } from '../../lib/apiClient';
import { transactionsApi } from '../transactions/api';

/** Typed calls to the party-side dispute endpoints. */
export const disputesApi = {
  raise: (
    accessToken: string,
    txnId: string,
    body: { category: DisputeCategory; description: string },
    idempotencyKey: string,
  ) =>
    apiRequest(`/transactions/${encodeURIComponent(txnId)}/disputes`, {
      method: 'POST',
      body,
      schema: disputeViewSchema,
      accessToken,
      idempotencyKey,
    }),

  get: (accessToken: string, id: string) =>
    apiRequest(`/disputes/${encodeURIComponent(id)}`, { schema: disputeViewSchema, accessToken }),

  addStatement: (accessToken: string, id: string, body: string) =>
    apiRequest(`/disputes/${encodeURIComponent(id)}/statements`, {
      method: 'POST',
      body: { body },
      schema: disputeViewSchema,
      accessToken,
    }),

  /** Requests a signed URL, uploads the file straight to storage, then confirms it. */
  async uploadEvidence(accessToken: string, txnId: string, file: File): Promise<void> {
    const request = await transactionsApi.requestEvidenceUpload(accessToken, txnId, {
      context: 'DISPUTE',
      fileName: file.name.slice(0, 200),
      mimeType: file.type as EvidenceMimeType,
      sizeBytes: file.size,
    });
    const put = await fetch(request.uploadUrl, {
      method: 'PUT',
      headers: { 'Content-Type': file.type },
      body: file,
    });
    if (!put.ok) throw new Error('upload failed');
    await transactionsApi.completeEvidence(accessToken, request.evidenceId);
  },
};
