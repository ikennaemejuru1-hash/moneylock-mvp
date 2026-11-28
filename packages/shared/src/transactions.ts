import { z } from 'zod';
import { CURRENCY } from './constants.js';
import { MAX_AMOUNT_KOBO, MIN_AMOUNT_KOBO } from './money.js';
import { PARTY_ROLES, TXN_STATUSES } from './stateMachine.js';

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
  payment: paymentSchema.nullable(),
  failedPaymentAttempts: z.number().int(),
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
