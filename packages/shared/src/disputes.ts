import { z } from 'zod';
import { CURRENCY } from './constants.js';
import {
  disputeCategorySchema,
  disputeOutcomeSchema,
  disputeStatusSchema,
  evidenceItemSchema,
  partyRoleSchema,
  paymentSchema,
  txnStatusSchema,
} from './transactions.js';

/* Request bodies. Strict: unknown keys are rejected with 422. */

export const DISPUTE_DESCRIPTION_MIN = 20;
export const DISPUTE_DESCRIPTION_MAX = 2000;
export const DISPUTE_TEXT_MAX = 2000;

export const raiseDisputeBodySchema = z.strictObject({
  category: disputeCategorySchema,
  description: z
    .string()
    .trim()
    .min(
      DISPUTE_DESCRIPTION_MIN,
      `Describe the problem in at least ${DISPUTE_DESCRIPTION_MIN} characters`,
    )
    .max(DISPUTE_DESCRIPTION_MAX, `Must be at most ${DISPUTE_DESCRIPTION_MAX} characters`),
});
export type RaiseDisputeBody = z.infer<typeof raiseDisputeBodySchema>;

const textSchema = z
  .string()
  .trim()
  .min(1, 'Required')
  .max(DISPUTE_TEXT_MAX, `Must be at most ${DISPUTE_TEXT_MAX} characters`);

export const disputeStatementBodySchema = z.strictObject({ body: textSchema });

/** RESOLVED is reached only through the resolve endpoint. */
export const ADMIN_SETTABLE_STATUSES = ['OPEN', 'UNDER_REVIEW', 'AWAITING_INFORMATION'] as const;
export const adminDisputeStatusBodySchema = z.strictObject({
  status: z.enum(ADMIN_SETTABLE_STATUSES),
});

export const adminNoteBodySchema = z.strictObject({ body: textSchema });

export const resolveDisputeBodySchema = z.strictObject({
  outcome: disputeOutcomeSchema,
  resolutionSummary: textSchema,
  internalNote: z.string().trim().max(DISPUTE_TEXT_MAX).optional(),
});
export type ResolveDisputeBody = z.infer<typeof resolveDisputeBodySchema>;

export const adminDisputesQuerySchema = z.strictObject({
  status: disputeStatusSchema.optional(),
  category: disputeCategorySchema.optional(),
  cursor: z.string().max(200).optional(),
  limit: z.coerce.number().int().min(1).max(50).default(20),
});

/* Responses. */

export const disputeStatementSchema = z.object({
  id: z.uuid(),
  authorRole: partyRoleSchema.nullable(),
  body: z.string(),
  createdAt: z.string(),
});
export type DisputeStatement = z.infer<typeof disputeStatementSchema>;

/** What both parties (and an admin) see of a dispute. Internal notes never appear here. */
export const disputeViewSchema = z.object({
  id: z.uuid(),
  reference: z.string(),
  transactionId: z.uuid(),
  transactionReference: z.string(),
  transactionTitle: z.string(),
  amountKobo: z.number().int(),
  currency: z.literal(CURRENCY),
  transactionStatus: txnStatusSchema,
  raisedByRole: partyRoleSchema.nullable(),
  /** The caller's own role on the transaction, or null for an admin who is not a party. */
  myRole: partyRoleSchema.nullable(),
  category: disputeCategorySchema,
  description: z.string(),
  status: disputeStatusSchema,
  outcome: disputeOutcomeSchema.nullable(),
  resolutionSummary: z.string().nullable(),
  resolvedAt: z.string().nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
  statements: z.array(disputeStatementSchema),
  evidence: z.array(evidenceItemSchema),
});
export type DisputeView = z.infer<typeof disputeViewSchema>;

export const adminDisputeItemSchema = z.object({
  id: z.uuid(),
  reference: z.string(),
  transactionId: z.uuid(),
  transactionReference: z.string(),
  title: z.string(),
  amountKobo: z.number().int(),
  category: disputeCategorySchema,
  status: disputeStatusSchema,
  raisedByRole: partyRoleSchema.nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type AdminDisputeItem = z.infer<typeof adminDisputeItemSchema>;

export const adminDisputeListSchema = z.object({
  items: z.array(adminDisputeItemSchema),
  nextCursor: z.string().nullable(),
});
export type AdminDisputeList = z.infer<typeof adminDisputeListSchema>;

export const adminPartyInfoSchema = z.object({
  name: z.string(),
  email: z.string(),
});

export const adminNoteSchema = z.object({
  id: z.uuid(),
  authorName: z.string(),
  body: z.string(),
  createdAt: z.string(),
});
export type AdminNote = z.infer<typeof adminNoteSchema>;

export const adminTimelineEventSchema = z.object({
  action: z.string(),
  fromStatus: txnStatusSchema.nullable(),
  toStatus: txnStatusSchema.nullable(),
  actorType: z.string(),
  actorPartyRole: partyRoleSchema.nullable(),
  visibility: z.enum(['PARTIES', 'ADMIN']),
  createdAt: z.string(),
});

/** The full case file. Opening it is recorded in the audit log. */
export const adminCaseFileSchema = z.object({
  dispute: disputeViewSchema,
  transaction: z.object({
    id: z.uuid(),
    reference: z.string(),
    title: z.string(),
    description: z.string(),
    amountKobo: z.number().int(),
    status: txnStatusSchema,
    preDisputeStatus: txnStatusSchema.nullable(),
    deliveryMethod: z.string(),
    carrier: z.string().nullable(),
    trackingRef: z.string().nullable(),
    inspectionResult: z.enum(['AS_EXPECTED', 'PROBLEM_REPORTED']).nullable(),
    payment: paymentSchema.nullable(),
    createdAt: z.string(),
  }),
  buyer: adminPartyInfoSchema.nullable(),
  seller: adminPartyInfoSchema.nullable(),
  /** Every evidence file on the transaction, inspection and dispute. */
  evidence: z.array(evidenceItemSchema),
  adminNotes: z.array(adminNoteSchema),
  timeline: z.array(adminTimelineEventSchema),
});
export type AdminCaseFile = z.infer<typeof adminCaseFileSchema>;
