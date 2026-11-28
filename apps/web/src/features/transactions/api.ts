import {
  courierLinkIssuedSchema,
  courierVerifyResponseSchema,
  courierViewSchema,
  declineResponseSchema,
  evidenceItemSchema,
  evidenceUploadSchema,
  evidenceViewSchema,
  deliveryOtpResponseSchema,
  sharePreviewSchema,
  transactionDetailSchema,
  transactionListSchema,
  type CreateTransactionBody,
  type EvidenceRequestBody,
  type InspectionResult,
  type PartyRole,
  type PaymentOutcome,
  type TxnStatus,
} from '@moneylock/shared';
import { apiRequest } from '../../lib/apiClient';

/** Typed calls to the transaction endpoints. All need the signed-in user's access token. */
export const transactionsApi = {
  list: (
    accessToken: string,
    params: { as: PartyRole; status?: TxnStatus | undefined; cursor?: string | undefined },
  ) => {
    const query = new URLSearchParams({ as: params.as });
    if (params.status) query.set('status', params.status);
    if (params.cursor) query.set('cursor', params.cursor);
    return apiRequest(`/transactions?${query.toString()}`, {
      schema: transactionListSchema,
      accessToken,
    });
  },

  get: (accessToken: string, id: string) =>
    apiRequest(`/transactions/${encodeURIComponent(id)}`, {
      schema: transactionDetailSchema,
      accessToken,
    }),

  create: (accessToken: string, body: CreateTransactionBody, idempotencyKey: string) =>
    apiRequest('/transactions', {
      method: 'POST',
      body,
      schema: transactionDetailSchema,
      accessToken,
      idempotencyKey,
    }),

  cancel: (accessToken: string, id: string) =>
    apiRequest(`/transactions/${encodeURIComponent(id)}/cancel`, {
      method: 'POST',
      body: {},
      schema: transactionDetailSchema,
      accessToken,
    }),

  pay: (accessToken: string, id: string, outcome: PaymentOutcome, idempotencyKey: string) =>
    apiRequest(`/transactions/${encodeURIComponent(id)}/payment`, {
      method: 'POST',
      body: { outcome },
      schema: transactionDetailSchema,
      accessToken,
      idempotencyKey,
    }),

  dispatch: (accessToken: string, id: string, body: { carrier?: string; trackingRef?: string }) =>
    apiRequest(`/transactions/${encodeURIComponent(id)}/dispatch`, {
      method: 'POST',
      body,
      schema: transactionDetailSchema,
      accessToken,
    }),

  getOtp: (accessToken: string, id: string) =>
    apiRequest(`/transactions/${encodeURIComponent(id)}/delivery/otp`, {
      schema: deliveryOtpResponseSchema,
      accessToken,
    }),

  reissueOtp: (accessToken: string, id: string) =>
    apiRequest(`/transactions/${encodeURIComponent(id)}/delivery/otp/reissue`, {
      method: 'POST',
      body: {},
      schema: transactionDetailSchema,
      accessToken,
    }),

  verifyOtp: (accessToken: string, id: string, otp: string) =>
    apiRequest(`/transactions/${encodeURIComponent(id)}/delivery/verify`, {
      method: 'POST',
      body: { otp },
      schema: transactionDetailSchema,
      accessToken,
    }),

  issueCourierLink: (accessToken: string, id: string) =>
    apiRequest(`/transactions/${encodeURIComponent(id)}/courier-link`, {
      method: 'POST',
      body: {},
      schema: courierLinkIssuedSchema,
      accessToken,
    }),

  revokeCourierLink: (accessToken: string, id: string) =>
    apiRequest(`/transactions/${encodeURIComponent(id)}/courier-link`, {
      method: 'DELETE',
      schema: transactionDetailSchema,
      accessToken,
    }),

  inspect: (accessToken: string, id: string, result: InspectionResult) =>
    apiRequest(`/transactions/${encodeURIComponent(id)}/inspection`, {
      method: 'POST',
      body: { result },
      schema: transactionDetailSchema,
      accessToken,
    }),

  finalAcceptance: (accessToken: string, id: string, idempotencyKey: string) =>
    apiRequest(`/transactions/${encodeURIComponent(id)}/final-acceptance`, {
      method: 'POST',
      body: { confirm: true },
      schema: transactionDetailSchema,
      accessToken,
      idempotencyKey,
    }),

  requestEvidenceUpload: (accessToken: string, id: string, body: EvidenceRequestBody) =>
    apiRequest(`/transactions/${encodeURIComponent(id)}/evidence`, {
      method: 'POST',
      body,
      schema: evidenceUploadSchema,
      accessToken,
    }),

  completeEvidence: (accessToken: string, evidenceId: string) =>
    apiRequest(`/evidence/${encodeURIComponent(evidenceId)}/complete`, {
      method: 'POST',
      body: {},
      schema: evidenceItemSchema,
      accessToken,
    }),

  evidenceViewUrl: (accessToken: string, evidenceId: string) =>
    apiRequest(`/evidence/${encodeURIComponent(evidenceId)}/url`, {
      schema: evidenceViewSchema,
      accessToken,
    }),

  sharePreview: (token: string) =>
    apiRequest(`/share/${encodeURIComponent(token)}`, { schema: sharePreviewSchema }),

  accept: (accessToken: string, token: string) =>
    apiRequest(`/share/${encodeURIComponent(token)}/accept`, {
      method: 'POST',
      body: { acceptTerms: true },
      schema: transactionDetailSchema,
      accessToken,
    }),

  decline: (accessToken: string, token: string) =>
    apiRequest(`/share/${encodeURIComponent(token)}/decline`, {
      method: 'POST',
      body: {},
      schema: declineResponseSchema,
      accessToken,
    }),
};

/** Courier endpoints need no account: the link token is the credential. */
export const courierApi = {
  view: (token: string) =>
    apiRequest(`/courier/${encodeURIComponent(token)}`, { schema: courierViewSchema }),

  verify: (token: string, otp: string) =>
    apiRequest(`/courier/${encodeURIComponent(token)}/verify`, {
      method: 'POST',
      body: { otp },
      schema: courierVerifyResponseSchema,
    }),
};
