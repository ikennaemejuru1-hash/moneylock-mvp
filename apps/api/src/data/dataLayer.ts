import type {
  AdminCaseFile,
  AdminDisputeItem,
  AdminNote,
  DeliveryMethod,
  DisputeCategory,
  DisputeOutcome,
  DisputeStatus,
  InspectionResult,
  PartyRole,
  PaymentOutcome,
  SharePreview,
  TxnStatus,
} from '@moneylock/shared';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { AppError } from '../lib/errors.js';
import { parseWorkflowError } from './workflowErrors.js';

export type UserRole = 'user' | 'admin';

export interface Profile {
  id: string;
  fullName: string;
  email: string;
  role: UserRole;
  createdAt: string;
}

export interface AuthUser {
  id: string;
  email: string;
  emailVerified: boolean;
}

export interface TransactionSummaryRecord {
  id: string;
  reference: string;
  title: string;
  amountKobo: number;
  currency: 'NGN';
  status: TxnStatus;
  creatorId: string;
  creatorRole: PartyRole;
  sellerId: string | null;
  buyerId: string | null;
  sellerName: string | null;
  buyerName: string | null;
  inspectionResult: InspectionResult | null;
  createdAt: string;
  updatedAt: string;
}

export interface PaymentRecord {
  reference: string;
  status: 'FAILED' | 'SECURED' | 'RELEASED' | 'REFUNDED';
  amountKobo: number;
  createdAt: string;
}

export interface TimelineRecord {
  action: string;
  fromStatus: TxnStatus | null;
  toStatus: TxnStatus | null;
  actorPartyRole: PartyRole | null;
  createdAt: string;
}

export interface DeliveryCodeRecord {
  issuedAt: string;
  expiresAt: string;
  failedAttempts: number;
  locked: boolean;
  expired: boolean;
}

/** What the API needs to compare a submitted code. The ciphertext never leaves the API. */
export interface OtpCheck {
  txnId: string;
  ciphertext: string;
  issuedAt: string;
  expiresAt: string;
  failedAttempts: number;
  locked: boolean;
}

export interface VerifyOtpInput {
  txnId: string;
  /** The seller, or null for a courier link. */
  actorId: string | null;
  /** SHA-256 of the courier token, or null for the seller path. */
  tokenHash: string | null;
  /** The issued_at of the code that was compared. A reissue in between makes this stale. */
  issuedAt: string;
  matched: boolean;
}

export interface VerifyOtpResult {
  outcome: 'OK' | 'INCORRECT' | 'LOCKED';
  attemptsRemaining: number;
}

export interface EvidenceRecord {
  id: string;
  context: 'INSPECTION' | 'DISPUTE';
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  uploaderRole: PartyRole | null;
  createdAt: string;
}

export interface NewEvidenceInput {
  evidenceId: string;
  context: 'INSPECTION' | 'DISPUTE';
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  storagePath: string;
}

export interface EvidenceAccess {
  id: string;
  transactionId: string;
  storagePath: string;
  mimeType: string;
  sizeBytes: number;
}

export interface DisputeSummaryRecord {
  id: string;
  reference: string;
  status: DisputeStatus;
  category: DisputeCategory;
  outcome: DisputeOutcome | null;
  raisedByRole: PartyRole | null;
  createdAt: string;
}

export interface DisputeStatementRecord {
  id: string;
  authorRole: PartyRole | null;
  body: string;
  createdAt: string;
}

/** A dispute as parties and admins see it. Internal admin notes are never part of it. */
export interface DisputeRecord {
  id: string;
  reference: string;
  transactionId: string;
  transactionReference: string;
  transactionTitle: string;
  amountKobo: number;
  currency: 'NGN';
  transactionStatus: TxnStatus;
  raisedByRole: PartyRole | null;
  /** The caller's role on the transaction, null for an admin who is not a party. */
  myRole: PartyRole | null;
  category: DisputeCategory;
  description: string;
  status: DisputeStatus;
  outcome: DisputeOutcome | null;
  resolutionSummary: string | null;
  resolvedAt: string | null;
  createdAt: string;
  updatedAt: string;
  statements: DisputeStatementRecord[];
  evidence: EvidenceRecord[];
}

export interface ListAdminDisputesInput {
  status: DisputeStatus | undefined;
  category: DisputeCategory | undefined;
  /** Keyset over (createdAt, id), oldest first. The cursor's `updatedAt` holds createdAt. */
  cursor: { updatedAt: string; id: string } | undefined;
  limit: number;
}

export interface ListAdminDisputesResult {
  items: AdminDisputeItem[];
  hasMore: boolean;
}

export interface ResolveDisputeInput {
  outcome: DisputeOutcome;
  resolutionSummary: string;
  internalNote: string | undefined;
}

export interface TransactionRecord extends TransactionSummaryRecord {
  description: string;
  deliveryMethod: DeliveryMethod;
  deliveryNotes: string | null;
  estDeliveryDays: number;
  /** Set only when the requesting user is the creator. */
  shareToken: string | null;
  carrier: string | null;
  trackingRef: string | null;
  acceptedAt: string | null;
  paidAt: string | null;
  dispatchedAt: string | null;
  deliveredAt: string | null;
  inspectedAt: string | null;
  completedAt: string | null;
  evidence: EvidenceRecord[];
  cancelledAt: string | null;
  deliveryCode: DeliveryCodeRecord | null;
  courierLink: { expiresAt: string } | null;
  payment: PaymentRecord | null;
  failedPaymentAttempts: number;
  dispute: DisputeSummaryRecord | null;
  timeline: TimelineRecord[];
}

export interface NewTransactionInput {
  creatorRole: PartyRole;
  title: string;
  description: string;
  amountKobo: number;
  deliveryMethod: DeliveryMethod;
  deliveryNotes: string | undefined;
  estDeliveryDays: number;
}

export interface ListTransactionsInput {
  as: PartyRole;
  status: TxnStatus | undefined;
  cursor: { updatedAt: string; id: string } | undefined;
  limit: number;
}

export interface ListTransactionsResult {
  items: TransactionSummaryRecord[];
  hasMore: boolean;
}

export type IdempotencyClaim =
  | { state: 'new' }
  | { state: 'replay'; status: number; body: unknown }
  | { state: 'mismatch' }
  | { state: 'in_progress' };

/**
 * Everything the API needs from the database and auth provider. Routes depend on this
 * interface only, so tests run against an in-memory fake with no credentials.
 *
 * Workflow methods mirror the SQL functions of the same purpose (supabase/migrations). They
 * throw AppError with the workflow codes (see workflowErrors.ts) and never return data for a
 * user who is not a party, except through the share-token methods.
 */
export interface DataLayer {
  /** Returns the user for a valid access token, or null if it is missing, expired or invalid. */
  verifyAccessToken(token: string): Promise<AuthUser | null>;
  getProfile(userId: string): Promise<Profile | null>;

  createTransaction(
    actorId: string,
    input: NewTransactionInput,
    ids: { reference: string; shareToken: string },
  ): Promise<TransactionRecord>;
  /** Null when the transaction does not exist or the actor is not a party. */
  getTransaction(txnId: string, actorId: string): Promise<TransactionRecord | null>;
  listTransactions(actorId: string, input: ListTransactionsInput): Promise<ListTransactionsResult>;
  /** Null when the token is unknown. */
  getSharePreview(shareToken: string): Promise<SharePreview | null>;
  acceptTransaction(shareToken: string, actorId: string): Promise<TransactionRecord>;
  declineTransaction(shareToken: string, actorId: string): Promise<{ status: TxnStatus }>;
  cancelTransaction(txnId: string, actorId: string): Promise<TransactionRecord>;
  simulatePayment(
    txnId: string,
    actorId: string,
    outcome: PaymentOutcome,
    paymentReference: string,
  ): Promise<TransactionRecord>;
  markDispatched(
    txnId: string,
    actorId: string,
    input: {
      carrier: string | undefined;
      trackingRef: string | undefined;
      /** AES-256-GCM ciphertext of the delivery code, stored in the same step as dispatch. */
      otpCiphertext: string;
    },
  ): Promise<TransactionRecord>;

  /** Seller (to verify) or buyer (to view) fetches the encrypted code. Throws if not allowed. */
  getOtpForCheck(txnId: string, actorId: string, role: PartyRole): Promise<OtpCheck>;
  getOtpForCourier(tokenHash: string): Promise<OtpCheck>;
  /** Records the verdict. A correct code moves the transaction to DELIVERED and nothing else. */
  verifyDeliveryOtp(input: VerifyOtpInput): Promise<VerifyOtpResult>;
  reissueOtp(txnId: string, actorId: string, otpCiphertext: string): Promise<TransactionRecord>;
  issueCourierLink(txnId: string, actorId: string, tokenHash: string): Promise<TransactionRecord>;
  revokeCourierLink(txnId: string, actorId: string): Promise<TransactionRecord>;
  getCourierView(tokenHash: string): Promise<{ title: string; buyerFirstName: string }>;

  /** Buyer answers the inspection question while DELIVERED. No status change. */
  recordInspection(
    txnId: string,
    actorId: string,
    result: InspectionResult,
  ): Promise<TransactionRecord>;
  /** DELIVERED to COMPLETED and payment SECURED to RELEASED, atomically. Buyer only. */
  finalAcceptance(txnId: string, actorId: string): Promise<TransactionRecord>;

  /** Buyer or seller raises a dispute. Moves the transaction to DISPUTED. */
  raiseDispute(
    txnId: string,
    actorId: string,
    input: { category: DisputeCategory; description: string },
    reference: string,
  ): Promise<DisputeRecord>;
  /** Null when the dispute does not exist or the actor is neither a party nor an admin. */
  getDispute(disputeId: string, actorId: string): Promise<DisputeRecord | null>;
  /** A party statement while the dispute is not resolved. */
  addDisputeStatement(disputeId: string, actorId: string, body: string): Promise<DisputeRecord>;

  /**
   * Admin dispute management. Every method checks the admin role in the database, refuses
   * with FORBIDDEN otherwise, and refuses mutations on a transaction the admin is a party to.
   */
  adminListDisputes(
    actorId: string,
    input: ListAdminDisputesInput,
  ): Promise<ListAdminDisputesResult>;
  /** Includes party contact details. Opening it is recorded in the audit log (ADMIN visibility). */
  adminGetCaseFile(disputeId: string, actorId: string): Promise<AdminCaseFile>;
  adminUpdateDisputeStatus(
    disputeId: string,
    actorId: string,
    status: DisputeStatus,
  ): Promise<DisputeRecord>;
  adminAddNote(disputeId: string, actorId: string, body: string): Promise<AdminNote>;
  /** Applies the outcome to the transaction and the simulated payment atomically. */
  adminResolveDispute(
    disputeId: string,
    actorId: string,
    input: ResolveDisputeInput,
  ): Promise<DisputeRecord>;

  /** Registers a pending upload row. Does not touch Storage. */
  registerEvidence(txnId: string, actorId: string, input: NewEvidenceInput): Promise<void>;
  /** Uploader (COMPLETE) or party/admin (VIEW) lookup. Throws NOT_FOUND for anyone else. */
  getEvidenceAccess(
    evidenceId: string,
    actorId: string,
    purpose: 'COMPLETE' | 'VIEW',
  ): Promise<EvidenceAccess>;
  /** Marks the file AVAILABLE (ok) or REJECTED, and returns it. */
  markEvidenceAvailable(
    evidenceId: string,
    actorId: string,
    ok: boolean,
  ): Promise<EvidenceRecord & { status: 'AVAILABLE' | 'REJECTED' }>;

  /** Private-bucket Storage operations. Paths are `{transaction_id}/{evidence_id}.{ext}`. */
  createEvidenceUploadUrl(storagePath: string): Promise<string>;
  /** Size and content type of the stored object, or null if nothing was uploaded. */
  statEvidenceObject(storagePath: string): Promise<{ sizeBytes: number; mimeType: string } | null>;
  removeEvidenceObject(storagePath: string): Promise<void>;
  createEvidenceViewUrl(storagePath: string, expiresInSeconds: number): Promise<string>;

  claimIdempotencyKey(
    userId: string,
    key: string,
    endpoint: string,
    requestHash: string,
  ): Promise<IdempotencyClaim>;
  completeIdempotencyKey(userId: string, key: string, status: number, body: unknown): Promise<void>;
  releaseIdempotencyKey(userId: string, key: string): Promise<void>;
  /** Deletes keys older than `hours`. Returns how many were removed. */
  purgeIdempotencyKeys(hours: number): Promise<number>;
}

interface ProfileRow {
  id: string;
  full_name: string;
  email: string;
  role: UserRole;
  created_at: string;
}

type Json = Record<string, unknown>;

function mapSummary(r: Json): TransactionSummaryRecord {
  return {
    id: r.id as string,
    reference: r.reference as string,
    title: r.title as string,
    amountKobo: Number(r.amount_kobo),
    currency: 'NGN',
    status: r.status as TxnStatus,
    creatorId: r.creator_id as string,
    creatorRole: r.creator_role as PartyRole,
    sellerId: (r.seller_id as string | null) ?? null,
    buyerId: (r.buyer_id as string | null) ?? null,
    sellerName: (r.seller_name as string | null) ?? null,
    buyerName: (r.buyer_name as string | null) ?? null,
    inspectionResult: (r.inspection_result as InspectionResult | null) ?? null,
    createdAt: r.created_at as string,
    updatedAt: r.updated_at as string,
  };
}

function mapTransaction(r: Json): TransactionRecord {
  const payment = r.payment as Json | null;
  const timeline = (r.timeline as Json[] | null) ?? [];
  const code = r.delivery_code as Json | null;
  const link = r.courier_link as Json | null;
  const str = (v: unknown): string | null => (typeof v === 'string' ? v : null);
  return {
    ...mapSummary(r),
    description: r.description as string,
    deliveryMethod: r.delivery_method as DeliveryMethod,
    deliveryNotes: str(r.delivery_notes),
    estDeliveryDays: Number(r.est_delivery_days),
    shareToken: str(r.share_token),
    carrier: str(r.carrier),
    trackingRef: str(r.tracking_ref),
    acceptedAt: str(r.accepted_at),
    paidAt: str(r.paid_at),
    dispatchedAt: str(r.dispatched_at),
    deliveredAt: str(r.delivered_at),
    inspectedAt: str(r.inspected_at),
    completedAt: str(r.completed_at),
    evidence: ((r.evidence as Json[] | null) ?? []).map(mapEvidence),
    cancelledAt: str(r.cancelled_at),
    deliveryCode: code
      ? {
          issuedAt: code.issued_at as string,
          expiresAt: code.expires_at as string,
          failedAttempts: Number(code.failed_attempts),
          locked: Boolean(code.locked),
          expired: Boolean(code.expired),
        }
      : null,
    courierLink: link ? { expiresAt: link.expires_at as string } : null,
    payment: payment
      ? {
          reference: payment.reference as string,
          status: payment.status as PaymentRecord['status'],
          amountKobo: Number(payment.amount_kobo),
          createdAt: payment.created_at as string,
        }
      : null,
    failedPaymentAttempts: Number(r.failed_payment_attempts ?? 0),
    dispute: mapDisputeSummary((r.dispute as Json | null) ?? null),
    timeline: timeline.map((e) => ({
      action: e.action as string,
      fromStatus: (e.from_status as TxnStatus | null) ?? null,
      toStatus: (e.to_status as TxnStatus | null) ?? null,
      actorPartyRole: (e.actor_party_role as PartyRole | null) ?? null,
      createdAt: e.created_at as string,
    })),
  };
}

function mapDisputeSummary(d: Json | null): DisputeSummaryRecord | null {
  if (!d) return null;
  return {
    id: d.id as string,
    reference: d.reference as string,
    status: d.status as DisputeStatus,
    category: d.category as DisputeCategory,
    outcome: (d.outcome as DisputeOutcome | null) ?? null,
    raisedByRole: (d.raised_by_role as PartyRole | null) ?? null,
    createdAt: d.created_at as string,
  };
}

function mapDispute(d: Json): DisputeRecord {
  return {
    id: d.id as string,
    reference: d.reference as string,
    transactionId: d.transaction_id as string,
    transactionReference: d.transaction_reference as string,
    transactionTitle: d.transaction_title as string,
    amountKobo: Number(d.amount_kobo),
    currency: 'NGN',
    transactionStatus: d.transaction_status as TxnStatus,
    raisedByRole: (d.raised_by_role as PartyRole | null) ?? null,
    myRole: (d.my_role as PartyRole | null) ?? null,
    category: d.category as DisputeCategory,
    description: d.description as string,
    status: d.status as DisputeStatus,
    outcome: (d.outcome as DisputeOutcome | null) ?? null,
    resolutionSummary: (d.resolution_summary as string | null) ?? null,
    resolvedAt: (d.resolved_at as string | null) ?? null,
    createdAt: d.created_at as string,
    updatedAt: d.updated_at as string,
    statements: ((d.statements as Json[] | null) ?? []).map((n) => ({
      id: n.id as string,
      authorRole: (n.author_role as PartyRole | null) ?? null,
      body: n.body as string,
      createdAt: n.created_at as string,
    })),
    evidence: ((d.evidence as Json[] | null) ?? []).map(mapEvidence),
  };
}

function mapAdminNote(n: Json): AdminNote {
  return {
    id: n.id as string,
    authorName: n.author_name as string,
    body: n.body as string,
    createdAt: n.created_at as string,
  };
}

function mapEvidence(e: Json): EvidenceRecord {
  return {
    id: e.id as string,
    context: e.context as EvidenceRecord['context'],
    fileName: e.file_name as string,
    mimeType: e.mime_type as string,
    sizeBytes: Number(e.size_bytes),
    uploaderRole: (e.uploader_role as PartyRole | null) ?? null,
    createdAt: e.created_at as string,
  };
}

function mapOtpCheck(r: Json): OtpCheck {
  return {
    txnId: r.txn_id as string,
    ciphertext: r.ciphertext as string,
    issuedAt: r.issued_at as string,
    expiresAt: r.expires_at as string,
    failedAttempts: Number(r.failed_attempts),
    locked: Boolean(r.locked),
  };
}

/** The private Storage bucket created by migration 7. */
export const EVIDENCE_BUCKET = 'evidence';

export function createSupabaseDataLayer(client: SupabaseClient): DataLayer {
  /** Calls a workflow SQL function. Known 'ML:<CODE>' failures become AppErrors. */
  async function rpc<T>(fn: string, args: Record<string, unknown>): Promise<T> {
    const { data, error } = await client.rpc(fn, args);
    if (error) {
      const known: AppError | undefined = parseWorkflowError(error.message);
      if (known) throw known;
      throw new Error(`${fn} failed: ${error.message}`);
    }
    return data as T;
  }

  return {
    async verifyAccessToken(token) {
      const { data, error } = await client.auth.getUser(token);
      if (error || !data.user) return null;
      return {
        id: data.user.id,
        email: data.user.email ?? '',
        emailVerified: Boolean(data.user.email_confirmed_at),
      };
    },

    async getProfile(userId) {
      const { data, error } = await client
        .from('profiles')
        .select('id, full_name, email, role, created_at')
        .eq('id', userId)
        .maybeSingle<ProfileRow>();
      if (error) throw new Error(`Failed to load profile: ${error.message}`);
      if (!data) return null;
      return {
        id: data.id,
        fullName: data.full_name,
        email: data.email,
        role: data.role,
        createdAt: data.created_at,
      };
    },

    async createTransaction(actorId, input, ids) {
      const row = await rpc<Json>('fn_create_transaction', {
        p_actor: actorId,
        p_creator_role: input.creatorRole,
        p_title: input.title,
        p_description: input.description,
        p_amount_kobo: input.amountKobo,
        p_delivery_method: input.deliveryMethod,
        p_delivery_notes: input.deliveryNotes ?? null,
        p_est_delivery_days: input.estDeliveryDays,
        p_reference: ids.reference,
        p_share_token: ids.shareToken,
      });
      return mapTransaction(row);
    },

    async getTransaction(txnId, actorId) {
      const row = await rpc<Json | null>('fn_get_transaction', {
        p_txn: txnId,
        p_actor: actorId,
      });
      return row ? mapTransaction(row) : null;
    },

    async listTransactions(actorId, input) {
      const result = await rpc<{ items: Json[]; has_more: boolean }>('fn_list_transactions', {
        p_actor: actorId,
        p_as: input.as,
        p_status: input.status ?? null,
        p_cursor_ts: input.cursor?.updatedAt ?? null,
        p_cursor_id: input.cursor?.id ?? null,
        p_limit: input.limit,
      });
      return { items: result.items.map(mapSummary), hasMore: result.has_more };
    },

    async getSharePreview(shareToken) {
      const r = await rpc<Json | null>('fn_get_share', { p_share_token: shareToken });
      if (!r) return null;
      return {
        title: r.title as string,
        description: r.description as string,
        amountKobo: Number(r.amount_kobo),
        currency: 'NGN',
        deliveryMethod: r.delivery_method as DeliveryMethod,
        deliveryNotes: (r.delivery_notes as string | null) ?? null,
        estDeliveryDays: Number(r.est_delivery_days),
        status: r.status as TxnStatus,
        creatorName: r.creator_name as string,
        creatorRole: r.creator_role as PartyRole,
      };
    },

    async acceptTransaction(shareToken, actorId) {
      return mapTransaction(
        await rpc<Json>('fn_accept_transaction', { p_share_token: shareToken, p_actor: actorId }),
      );
    },

    async declineTransaction(shareToken, actorId) {
      return rpc<{ status: TxnStatus }>('fn_decline_transaction', {
        p_share_token: shareToken,
        p_actor: actorId,
      });
    },

    async cancelTransaction(txnId, actorId) {
      return mapTransaction(
        await rpc<Json>('fn_cancel_transaction', { p_txn: txnId, p_actor: actorId }),
      );
    },

    async simulatePayment(txnId, actorId, outcome, paymentReference) {
      return mapTransaction(
        await rpc<Json>('fn_simulate_payment', {
          p_txn: txnId,
          p_actor: actorId,
          p_outcome: outcome,
          p_reference: paymentReference,
        }),
      );
    },

    async markDispatched(txnId, actorId, input) {
      return mapTransaction(
        await rpc<Json>('fn_mark_dispatched', {
          p_txn: txnId,
          p_actor: actorId,
          p_carrier: input.carrier ?? null,
          p_tracking_ref: input.trackingRef ?? null,
          p_otp_ciphertext: input.otpCiphertext,
        }),
      );
    },

    async getOtpForCheck(txnId, actorId, role) {
      return mapOtpCheck(
        await rpc<Json>('fn_get_otp_for_check', { p_txn: txnId, p_actor: actorId, p_role: role }),
      );
    },

    async getOtpForCourier(tokenHash) {
      return mapOtpCheck(await rpc<Json>('fn_get_otp_for_courier', { p_token_hash: tokenHash }));
    },

    async verifyDeliveryOtp(input) {
      const r = await rpc<{ outcome: VerifyOtpResult['outcome']; attempts_remaining: number }>(
        'fn_verify_delivery_otp',
        {
          p_txn: input.txnId,
          p_actor: input.actorId,
          p_token_hash: input.tokenHash,
          p_issued_at: input.issuedAt,
          p_matched: input.matched,
        },
      );
      return { outcome: r.outcome, attemptsRemaining: Number(r.attempts_remaining) };
    },

    async reissueOtp(txnId, actorId, otpCiphertext) {
      return mapTransaction(
        await rpc<Json>('fn_reissue_otp', {
          p_txn: txnId,
          p_actor: actorId,
          p_otp_ciphertext: otpCiphertext,
        }),
      );
    },

    async issueCourierLink(txnId, actorId, tokenHash) {
      return mapTransaction(
        await rpc<Json>('fn_issue_courier_link', {
          p_txn: txnId,
          p_actor: actorId,
          p_token_hash: tokenHash,
        }),
      );
    },

    async revokeCourierLink(txnId, actorId) {
      return mapTransaction(
        await rpc<Json>('fn_revoke_courier_link', { p_txn: txnId, p_actor: actorId }),
      );
    },

    async recordInspection(txnId, actorId, result) {
      return mapTransaction(
        await rpc<Json>('fn_record_inspection', {
          p_txn: txnId,
          p_actor: actorId,
          p_result: result,
        }),
      );
    },

    async finalAcceptance(txnId, actorId) {
      return mapTransaction(
        await rpc<Json>('fn_final_acceptance', { p_txn: txnId, p_actor: actorId }),
      );
    },

    async raiseDispute(txnId, actorId, input, reference) {
      return mapDispute(
        await rpc<Json>('fn_raise_dispute', {
          p_txn: txnId,
          p_actor: actorId,
          p_category: input.category,
          p_description: input.description,
          p_reference: reference,
        }),
      );
    },

    async getDispute(disputeId, actorId) {
      const row = await rpc<Json | null>('fn_get_dispute', {
        p_dispute: disputeId,
        p_actor: actorId,
      });
      return row ? mapDispute(row) : null;
    },

    async addDisputeStatement(disputeId, actorId, body) {
      return mapDispute(
        await rpc<Json>('fn_add_dispute_note', {
          p_dispute: disputeId,
          p_actor: actorId,
          p_body: body,
        }),
      );
    },

    async adminListDisputes(actorId, input) {
      const r = await rpc<{ items: Json[]; has_more: boolean }>('fn_admin_list_disputes', {
        p_actor: actorId,
        p_status: input.status ?? null,
        p_category: input.category ?? null,
        p_cursor_ts: input.cursor?.updatedAt ?? null,
        p_cursor_id: input.cursor?.id ?? null,
        p_limit: input.limit,
      });
      return {
        items: r.items.map((i) => ({
          id: i.id as string,
          reference: i.reference as string,
          transactionId: i.transaction_id as string,
          transactionReference: i.transaction_reference as string,
          title: i.title as string,
          amountKobo: Number(i.amount_kobo),
          category: i.category as DisputeCategory,
          status: i.status as DisputeStatus,
          raisedByRole: (i.raised_by_role as PartyRole | null) ?? null,
          createdAt: i.created_at as string,
          updatedAt: i.updated_at as string,
        })),
        hasMore: r.has_more,
      };
    },

    async adminGetCaseFile(disputeId, actorId) {
      const r = await rpc<Json>('fn_admin_case_file', { p_dispute: disputeId, p_actor: actorId });
      const t = r.transaction as Json;
      const pay = t.payment as Json | null;
      const person = (p: unknown) => {
        const x = p as Json | null;
        return x ? { name: x.name as string, email: x.email as string } : null;
      };
      return {
        dispute: mapDispute(r.dispute as Json),
        transaction: {
          id: t.id as string,
          reference: t.reference as string,
          title: t.title as string,
          description: t.description as string,
          amountKobo: Number(t.amount_kobo),
          status: t.status as TxnStatus,
          preDisputeStatus: (t.pre_dispute_status as TxnStatus | null) ?? null,
          deliveryMethod: t.delivery_method as string,
          carrier: (t.carrier as string | null) ?? null,
          trackingRef: (t.tracking_ref as string | null) ?? null,
          inspectionResult: (t.inspection_result as InspectionResult | null) ?? null,
          payment: pay
            ? {
                reference: pay.reference as string,
                status: pay.status as PaymentRecord['status'],
                amountKobo: Number(pay.amount_kobo),
                createdAt: pay.created_at as string,
              }
            : null,
          createdAt: t.created_at as string,
        },
        buyer: person(r.buyer),
        seller: person(r.seller),
        evidence: ((r.evidence as Json[] | null) ?? []).map(mapEvidence),
        adminNotes: ((r.admin_notes as Json[] | null) ?? []).map(mapAdminNote),
        timeline: ((r.timeline as Json[] | null) ?? []).map((e) => ({
          action: e.action as string,
          fromStatus: (e.from_status as TxnStatus | null) ?? null,
          toStatus: (e.to_status as TxnStatus | null) ?? null,
          actorType: e.actor_type as string,
          actorPartyRole: (e.actor_party_role as PartyRole | null) ?? null,
          visibility: e.visibility as 'PARTIES' | 'ADMIN',
          createdAt: e.created_at as string,
        })),
      };
    },

    async adminUpdateDisputeStatus(disputeId, actorId, status) {
      return mapDispute(
        await rpc<Json>('fn_update_dispute_status', {
          p_dispute: disputeId,
          p_actor: actorId,
          p_status: status,
        }),
      );
    },

    async adminAddNote(disputeId, actorId, body) {
      return mapAdminNote(
        await rpc<Json>('fn_add_admin_note', {
          p_dispute: disputeId,
          p_actor: actorId,
          p_body: body,
        }),
      );
    },

    async adminResolveDispute(disputeId, actorId, input) {
      return mapDispute(
        await rpc<Json>('fn_resolve_dispute', {
          p_dispute: disputeId,
          p_actor: actorId,
          p_outcome: input.outcome,
          p_summary: input.resolutionSummary,
          p_internal_note: input.internalNote ?? null,
        }),
      );
    },

    async registerEvidence(txnId, actorId, input) {
      await rpc('fn_register_evidence', {
        p_txn: txnId,
        p_actor: actorId,
        p_evidence_id: input.evidenceId,
        p_context: input.context,
        p_file_name: input.fileName,
        p_mime_type: input.mimeType,
        p_size_bytes: input.sizeBytes,
        p_storage_path: input.storagePath,
      });
    },

    async getEvidenceAccess(evidenceId, actorId, purpose) {
      const r = await rpc<Json>('fn_get_evidence_access', {
        p_evidence: evidenceId,
        p_actor: actorId,
        p_purpose: purpose,
      });
      return {
        id: r.id as string,
        transactionId: r.transaction_id as string,
        storagePath: r.storage_path as string,
        mimeType: r.mime_type as string,
        sizeBytes: Number(r.size_bytes),
      };
    },

    async markEvidenceAvailable(evidenceId, actorId, ok) {
      const r = await rpc<Json>('fn_mark_evidence_available', {
        p_evidence: evidenceId,
        p_actor: actorId,
        p_ok: ok,
      });
      return { ...mapEvidence(r), status: r.status as 'AVAILABLE' | 'REJECTED' };
    },

    async createEvidenceUploadUrl(storagePath) {
      const { data, error } = await client.storage
        .from(EVIDENCE_BUCKET)
        .createSignedUploadUrl(storagePath);
      if (error) throw new Error(`Could not create an upload URL: ${error.message}`);
      return data.signedUrl;
    },

    async statEvidenceObject(storagePath) {
      const { data, error } = await client.storage.from(EVIDENCE_BUCKET).info(storagePath);
      // A missing object is the normal "upload did not happen" case.
      if (error || !data) return null;
      return { sizeBytes: Number(data.size ?? 0), mimeType: data.contentType ?? '' };
    },

    async removeEvidenceObject(storagePath) {
      const { error } = await client.storage.from(EVIDENCE_BUCKET).remove([storagePath]);
      if (error) throw new Error(`Could not remove the object: ${error.message}`);
    },

    async createEvidenceViewUrl(storagePath, expiresInSeconds) {
      const { data, error } = await client.storage
        .from(EVIDENCE_BUCKET)
        .createSignedUrl(storagePath, expiresInSeconds);
      if (error) throw new Error(`Could not create a view URL: ${error.message}`);
      return data.signedUrl;
    },

    async getCourierView(tokenHash) {
      const r = await rpc<Json>('fn_courier_view', { p_token_hash: tokenHash });
      return { title: r.title as string, buyerFirstName: r.buyer_first_name as string };
    },

    async claimIdempotencyKey(userId, key, endpoint, requestHash) {
      const r = await rpc<{ state: IdempotencyClaim['state']; status?: number; body?: unknown }>(
        'fn_claim_idempotency_key',
        { p_user: userId, p_key: key, p_endpoint: endpoint, p_request_hash: requestHash },
      );
      if (r.state === 'replay') return { state: 'replay', status: r.status ?? 200, body: r.body };
      return { state: r.state } as IdempotencyClaim;
    },

    async completeIdempotencyKey(userId, key, status, body) {
      await rpc('fn_complete_idempotency_key', {
        p_user: userId,
        p_key: key,
        p_status: status,
        p_body: body,
      });
    },

    async releaseIdempotencyKey(userId, key) {
      await rpc('fn_release_idempotency_key', { p_user: userId, p_key: key });
    },

    async purgeIdempotencyKeys(hours) {
      return rpc<number>('fn_purge_idempotency_keys', { p_older_than: `${hours} hours` });
    },
  };
}
