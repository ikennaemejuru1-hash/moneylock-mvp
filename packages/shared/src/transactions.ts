import { z } from 'zod';
import {
  CURRENCY,
  EVIDENCE_MAX_IMAGE_BYTES,
  EVIDENCE_MAX_VIDEO_BYTES,
  EVIDENCE_MIME_TYPES,
  OTP_LENGTH,
} from './constants.js';
import { MAX_AMOUNT_KOBO, MIN_AMOUNT_KOBO } from './money.js';
import {
  DISPUTE_CATEGORIES,
  DISPUTE_OUTCOMES,
  DISPUTE_STATUSES,
  INSPECTION_RESULTS,
  PARTY_ROLES,
  TXN_STATUSES,
} from './stateMachine.js';

export const partyRoleSchema = z.enum(PARTY_ROLES);
export const txnStatusSchema = z.enum(TXN_STATUSES);
export const DELIVERY_METHODS = ['COURIER', 'SELLER_DELIVERY', 'PICKUP'] as const;
export const deliveryMethodSchema = z.enum(DELIVERY_METHODS);
export type DeliveryMethod = z.infer<typeof deliveryMethodSchema>;

export const DELIVERY_METHOD_LABELS: Record<DeliveryMethod, string> = {
  COURIER: 'Courier',
  SELLER_DELIVERY: 'Seller delivers',
  PICKUP: 'Buyer collects (pickup)',
};

/** Share and courier tokens are 32 random bytes encoded as base64url. */
export const SHARE_TOKEN_LENGTH = 43;
export const shareTokenSchema = z.string().regex(/^[A-Za-z0-9_-]{43}$/, 'Invalid link');

/* Request bodies. Strict: unknown keys are rejected with 422. */

export const createTransactionBodySchema = z.strictObject({
  creatorRole: partyRoleSchema,
  title: z
    .string()
    .trim()
    .min(3, 'Must be at least 3 characters')
    .max(120, 'Must be at most 120 characters'),
  description: z.string().trim().max(2000, 'Must be at most 2000 characters'),
  amountKobo: z
    .number()
    .int('Must be a whole number of kobo')
    .min(MIN_AMOUNT_KOBO, 'The minimum price is ₦100')
    .max(MAX_AMOUNT_KOBO, 'The maximum price is ₦10,000,000'),
  currency: z.literal(CURRENCY, 'Only NGN is supported').optional(),
  deliveryMethod: deliveryMethodSchema,
  deliveryNotes: z.string().trim().max(500, 'Must be at most 500 characters').optional(),
  estDeliveryDays: z
    .number()
    .int('Must be a whole number of days')
    .min(1, 'Must be at least 1 day')
    .max(60, 'Must be at most 60 days'),
});
export type CreateTransactionBody = z.infer<typeof createTransactionBodySchema>;

export const acceptBodySchema = z.strictObject({
  acceptTerms: z.literal(true, 'You must accept the terms to continue'),
});

export const PAYMENT_OUTCOMES = ['SUCCESS', 'FAILURE'] as const;
export const paymentBodySchema = z.strictObject({ outcome: z.enum(PAYMENT_OUTCOMES) });
export type PaymentOutcome = (typeof PAYMENT_OUTCOMES)[number];

export const dispatchBodySchema = z.strictObject({
  carrier: z.string().trim().max(80, 'Must be at most 80 characters').optional(),
  trackingRef: z.string().trim().max(80, 'Must be at most 80 characters').optional(),
});

export const otpBodySchema = z.strictObject({
  otp: z.string().regex(new RegExp(`^\\d{${OTP_LENGTH}}$`), `Enter the ${OTP_LENGTH}-digit code`),
});

export const inspectionResultSchema = z.enum(INSPECTION_RESULTS);
export const inspectionBodySchema = z.strictObject({ result: inspectionResultSchema });

export const finalAcceptanceBodySchema = z.strictObject({
  confirm: z.literal(true, 'You must confirm to complete the transaction'),
});

export const EVIDENCE_CONTEXTS = ['INSPECTION', 'DISPUTE'] as const;
const evidenceMimeSchema = z.enum(
  Object.keys(EVIDENCE_MIME_TYPES) as [keyof typeof EVIDENCE_MIME_TYPES],
  { error: 'Use a JPEG, PNG, WebP or HEIC photo, or an MP4, MOV or WebM video' },
);

export const evidenceRequestBodySchema = z
  .strictObject({
    context: z.enum(EVIDENCE_CONTEXTS),
    fileName: z.string().trim().min(1, 'Required').max(200, 'Must be at most 200 characters'),
    mimeType: evidenceMimeSchema,
    sizeBytes: z.number().int().min(1, 'The file is empty'),
  })
  .superRefine((body, ctx) => {
    const kind = EVIDENCE_MIME_TYPES[body.mimeType]?.kind;
    const max = kind === 'video' ? EVIDENCE_MAX_VIDEO_BYTES : EVIDENCE_MAX_IMAGE_BYTES;
    if (body.sizeBytes > max) {
      ctx.addIssue({
        code: 'custom',
        path: ['sizeBytes'],
        message:
          kind === 'video' ? 'Videos must be 50 MB or smaller' : 'Photos must be 10 MB or smaller',
      });
    }
  });
export type EvidenceRequestBody = z.infer<typeof evidenceRequestBodySchema>;

export const evidenceItemSchema = z.object({
  id: z.uuid(),
  context: z.enum(['INSPECTION', 'DISPUTE']),
  fileName: z.string(),
  mimeType: z.string(),
  sizeBytes: z.number().int(),
  uploaderRole: partyRoleSchema.nullable(),
  createdAt: z.string(),
});
export type EvidenceItem = z.infer<typeof evidenceItemSchema>;

export const evidenceUploadSchema = z.object({
  evidenceId: z.uuid(),
  uploadUrl: z.string(),
  expiresInSeconds: z.number().int(),
});
export type EvidenceUpload = z.infer<typeof evidenceUploadSchema>;

export const evidenceViewSchema = z.object({
  url: z.string(),
  expiresInSeconds: z.number().int(),
});
export type EvidenceView = z.infer<typeof evidenceViewSchema>;

export const MAX_PAGE_SIZE = 50;
export const DEFAULT_PAGE_SIZE = 20;
export const listTransactionsQuerySchema = z.strictObject({
  as: partyRoleSchema,
  status: txnStatusSchema.optional(),
  cursor: z.string().max(200).optional(),
  limit: z.coerce.number().int().min(1).max(MAX_PAGE_SIZE).default(DEFAULT_PAGE_SIZE),
});

/* Responses. */

export const paymentStatusSchema = z.enum(['FAILED', 'SECURED', 'RELEASED', 'REFUNDED']);

export const transactionSummarySchema = z.object({
  id: z.uuid(),
  reference: z.string(),
  title: z.string(),
  amountKobo: z.number().int(),
  currency: z.literal(CURRENCY),
  status: txnStatusSchema,
  myRole: partyRoleSchema,
  counterpartyName: z.string().nullable(),
  /** Short label such as "Pay now" when the current user must act. */
  actionNeeded: z.string().nullable(),
  updatedAt: z.string(),
});
export type TransactionSummary = z.infer<typeof transactionSummarySchema>;

export const transactionListSchema = z.object({
  items: z.array(transactionSummarySchema),
  nextCursor: z.string().nullable(),
});
export type TransactionList = z.infer<typeof transactionListSchema>;

export const timelineEventSchema = z.object({
  action: z.string(),
  fromStatus: txnStatusSchema.nullable(),
  toStatus: txnStatusSchema.nullable(),
  actorPartyRole: partyRoleSchema.nullable(),
  createdAt: z.string(),
});
export type TimelineEvent = z.infer<typeof timelineEventSchema>;

export const paymentSchema = z.object({
  reference: z.string(),
  status: paymentStatusSchema,
  amountKobo: z.number().int(),
  createdAt: z.string(),
});
export type Payment = z.infer<typeof paymentSchema>;

/** State of the delivery code. Never contains the code itself. */
export const deliveryCodeStateSchema = z.object({
  issuedAt: z.string(),
  expiresAt: z.string(),
  failedAttempts: z.number().int(),
  attemptsRemaining: z.number().int(),
  locked: z.boolean(),
  expired: z.boolean(),
});
export type DeliveryCodeState = z.infer<typeof deliveryCodeStateSchema>;

/** Returned to the buyer only, with Cache-Control: no-store. */
export const deliveryOtpResponseSchema = z.object({
  code: z.string().regex(/^\d{6}$/),
  issuedAt: z.string(),
  expiresAt: z.string(),
  attemptsRemaining: z.number().int(),
  locked: z.boolean(),
  expired: z.boolean(),
});
export type DeliveryOtpResponse = z.infer<typeof deliveryOtpResponseSchema>;

/** The link token is returned once, when it is issued. Only its hash is stored. */
export const courierLinkIssuedSchema = z.object({
  token: shareTokenSchema,
  expiresAt: z.string(),
});
export type CourierLinkIssued = z.infer<typeof courierLinkIssuedSchema>;

/** All a courier may see (Req 9.3). */
export const courierViewSchema = z.object({
  title: z.string(),
  buyerFirstName: z.string(),
});
export type CourierView = z.infer<typeof courierViewSchema>;

export const courierVerifyResponseSchema = z.object({ delivered: z.literal(true) });

export const disputeCategorySchema = z.enum(DISPUTE_CATEGORIES);
export const disputeStatusSchema = z.enum(DISPUTE_STATUSES);
export const disputeOutcomeSchema = z.enum(DISPUTE_OUTCOMES);

/** The dispute on a transaction, as shown on the transaction page (the active one if any). */
export const disputeSummarySchema = z.object({
  id: z.uuid(),
  reference: z.string(),
  status: disputeStatusSchema,
  category: disputeCategorySchema,
  outcome: disputeOutcomeSchema.nullable(),
  raisedByRole: partyRoleSchema.nullable(),
  createdAt: z.string(),
});
export type DisputeSummary = z.infer<typeof disputeSummarySchema>;

export const transactionDetailSchema = transactionSummarySchema.extend({
  description: z.string(),
  deliveryMethod: deliveryMethodSchema,
  deliveryNotes: z.string().nullable(),
  estDeliveryDays: z.number().int(),
  creatorRole: partyRoleSchema,
  isCreator: z.boolean(),
  buyerName: z.string().nullable(),
  sellerName: z.string().nullable(),
  /** Only returned to the creator, who needs it to copy the share link. */
  shareToken: z.string().nullable(),
  carrier: z.string().nullable(),
  trackingRef: z.string().nullable(),
  createdAt: z.string(),
  acceptedAt: z.string().nullable(),
  paidAt: z.string().nullable(),
  dispatchedAt: z.string().nullable(),
  cancelledAt: z.string().nullable(),
  deliveredAt: z.string().nullable(),
  inspectionResult: inspectionResultSchema.nullable(),
  inspectedAt: z.string().nullable(),
  completedAt: z.string().nullable(),
  /** Uploaded and verified files. Never contains storage paths or URLs. */
  evidence: z.array(evidenceItemSchema),
  /** Null once the code is used or before dispatch. */
  deliveryCode: deliveryCodeStateSchema.nullable(),
  /** Seller only: the active courier link, if any. */
  courierLink: z.object({ expiresAt: z.string() }).nullable(),
  payment: paymentSchema.nullable(),
  failedPaymentAttempts: z.number().int(),
  /** The active dispute, or the latest resolved one. */
  dispute: disputeSummarySchema.nullable(),
  timeline: z.array(timelineEventSchema),
});
export type TransactionDetail = z.infer<typeof transactionDetailSchema>;

/** What anyone holding a share link may see. No emails, phone numbers or internal IDs. */
export const sharePreviewSchema = z.object({
  title: z.string(),
  description: z.string(),
  amountKobo: z.number().int(),
  currency: z.literal(CURRENCY),
  deliveryMethod: deliveryMethodSchema,
  deliveryNotes: z.string().nullable(),
  estDeliveryDays: z.number().int(),
  status: txnStatusSchema,
  creatorName: z.string(),
  creatorRole: partyRoleSchema,
});
export type SharePreview = z.infer<typeof sharePreviewSchema>;

export const declineResponseSchema = z.object({ status: txnStatusSchema });
