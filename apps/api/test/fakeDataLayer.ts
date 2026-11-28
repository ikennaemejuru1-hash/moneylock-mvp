import { randomUUID } from 'node:crypto';
import type {
  AdminCaseFile,
  AdminNote,
  DisputeCategory,
  DisputeOutcome,
  DisputeStatus,
  InspectionResult,
  SharePreview,
  TxnStatus,
  PartyRole,
} from '@moneylock/shared';
import type {
  AuthUser,
  DataLayer,
  DisputeRecord,
  ListAdminDisputesInput,
  ListAdminDisputesResult,
  ResolveDisputeInput,
  EvidenceAccess,
  EvidenceRecord,
  NewEvidenceInput,
  IdempotencyClaim,
  ListTransactionsInput,
  ListTransactionsResult,
  NewTransactionInput,
  OtpCheck,
  PaymentRecord,
  Profile,
  TimelineRecord,
  TransactionRecord,
  TransactionSummaryRecord,
  VerifyOtpInput,
  VerifyOtpResult,
} from '../src/data/dataLayer.js';
import { workflowError } from '../src/data/workflowErrors.js';
import { FakeStorage } from './fakeStorage.js';

export interface FakeUser {
  token: string;
  user: AuthUser;
  profile: Profile;
}

interface StoredTxn {
  id: string;
  reference: string;
  shareToken: string;
  creatorId: string;
  creatorRole: PartyRole;
  sellerId: string | null;
  buyerId: string | null;
  title: string;
  description: string;
  amountKobo: number;
  deliveryMethod: NewTransactionInput['deliveryMethod'];
  deliveryNotes: string | null;
  estDeliveryDays: number;
  status: TxnStatus;
  preDisputeStatus: TxnStatus | null;
  carrier: string | null;
  trackingRef: string | null;
  acceptedAt: string | null;
  paidAt: string | null;
  dispatchedAt: string | null;
  deliveredAt: string | null;
  inspectionResult: InspectionResult | null;
  inspectedAt: string | null;
  completedAt: string | null;
  cancelledAt: string | null;
  createdAt: string;
  updatedAt: string;
}

interface StoredDispute {
  id: string;
  reference: string;
  transactionId: string;
  raisedBy: string;
  raisedByRole: PartyRole;
  category: DisputeCategory;
  description: string;
  status: DisputeStatus;
  outcome: DisputeOutcome | null;
  resolutionSummary: string | null;
  resolvedBy: string | null;
  resolvedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

interface StoredNote {
  id: string;
  disputeId: string;
  authorId: string;
  kind: 'PARTY_STATEMENT' | 'ADMIN_INTERNAL';
  body: string;
  createdAt: string;
}

interface StoredEvidence extends NewEvidenceInput {
  disputeId: string | null;
  transactionId: string;
  uploaderId: string;
  status: 'PENDING_UPLOAD' | 'AVAILABLE' | 'REJECTED';
  createdAt: string;
}

interface StoredOtp {
  ciphertext: string;
  issuedAt: string;
  expiresAtMs: number;
  failedAttempts: number;
  locked: boolean;
  consumed: boolean;
}

interface StoredLink {
  transactionId: string;
  tokenHash: string;
  expiresAtMs: number;
  revoked: boolean;
  used: boolean;
}

const WEEK_MS = 7 * 24 * 3_600_000;

interface StoredAudit extends TimelineRecord {
  transactionId: string;
  disputeId?: string | null;
  actorType?: 'USER' | 'ADMIN' | 'COURIER_LINK' | 'SYSTEM';
  actorId: string | null;
  visibility: 'PARTIES' | 'ADMIN';
}

interface StoredIdempotency {
  endpoint: string;
  requestHash: string;
  status: number | null;
  body: unknown;
  createdAt: number;
}

/**
 * In-memory DataLayer for tests: no database or Supabase credentials needed.
 * The workflow methods mirror the SQL functions in supabase/migrations one for one; the
 * contract tests (workflow.contract.test.ts) run the same suite against this fake and
 * against the real SQL in pglite to keep them in agreement.
 */
export class FakeDataLayer implements DataLayer {
  private readonly users = new Map<string, FakeUser>();
  private readonly txns = new Map<string, StoredTxn>();
  private readonly payments = new Map<string, (PaymentRecord & { id: string })[]>();
  private readonly audit: StoredAudit[] = [];
  readonly storage = new FakeStorage();
  private readonly evidence: StoredEvidence[] = [];
  private readonly disputes: StoredDispute[] = [];
  private readonly notes: StoredNote[] = [];
  private readonly otps = new Map<string, StoredOtp>();
  private readonly links: StoredLink[] = [];
  private readonly idempotency = new Map<string, StoredIdempotency>();
  private clock = Date.parse('2026-01-01T00:00:00.000Z');

  /** Test hook: makes every stored idempotency key appear `hours` older. */
  ageIdempotencyKeys(hours: number): Promise<void> {
    for (const row of this.idempotency.values()) row.createdAt -= hours * 3_600_000;
    return Promise.resolve();
  }

  /** Test hooks: make the code or the courier link expire. */
  expireOtp(txnId: string): void {
    const o = this.otps.get(txnId);
    if (o) o.expiresAtMs = Date.now() - 1000;
  }

  expireCourierLink(txnId: string): void {
    for (const l of this.links) if (l.transactionId === txnId) l.expiresAtMs = Date.now() - 1000;
  }

  storedOtpCiphertext(txnId: string): string | null {
    return this.otps.get(txnId)?.ciphertext ?? null;
  }

  private now(): string {
    this.clock += 1;
    return new Date(this.clock).toISOString();
  }

  private nameOf(userId: string | null): string | null {
    if (!userId) return null;
    for (const u of this.users.values()) if (u.user.id === userId) return u.profile.fullName;
    return null;
  }

  private lock(txnId: string, actorId: string): StoredTxn {
    const t = this.txns.get(txnId);
    if (!t || (t.buyerId !== actorId && t.sellerId !== actorId)) throw workflowError('NOT_FOUND');
    return t;
  }

  private lockByToken(token: string): StoredTxn {
    for (const t of this.txns.values()) if (t.shareToken === token) return t;
    throw workflowError('NOT_FOUND');
  }

  private log(
    t: StoredTxn,
    actorId: string,
    party: PartyRole | null,
    action: string,
    from: TxnStatus | null,
    to: TxnStatus | null,
  ) {
    this.audit.push({
      transactionId: t.id,
      actorId,
      visibility: 'PARTIES',
      action,
      fromStatus: from,
      toStatus: to,
      actorPartyRole: party,
      createdAt: this.now(),
    });
  }

  private partyOf(t: StoredTxn, actorId: string): PartyRole | null {
    return t.buyerId === actorId ? 'BUYER' : t.sellerId === actorId ? 'SELLER' : null;
  }

  private summary(t: StoredTxn): TransactionSummaryRecord {
    return {
      id: t.id,
      reference: t.reference,
      title: t.title,
      amountKobo: t.amountKobo,
      currency: 'NGN',
      status: t.status,
      creatorId: t.creatorId,
      creatorRole: t.creatorRole,
      sellerId: t.sellerId,
      buyerId: t.buyerId,
      sellerName: this.nameOf(t.sellerId),
      buyerName: this.nameOf(t.buyerId),
      inspectionResult: t.inspectionResult,
      createdAt: t.createdAt,
      updatedAt: t.updatedAt,
    };
  }

  private evidenceRecord(t: StoredTxn, e: StoredEvidence): EvidenceRecord {
    return {
      id: e.evidenceId,
      context: e.context,
      fileName: e.fileName,
      mimeType: e.mimeType,
      sizeBytes: e.sizeBytes,
      uploaderRole: this.partyOf(t, e.uploaderId),
      createdAt: e.createdAt,
    };
  }

  private codeState(t: StoredTxn): TransactionRecord['deliveryCode'] {
    const o = this.otps.get(t.id);
    if (!o || o.consumed) return null;
    return {
      issuedAt: o.issuedAt,
      expiresAt: new Date(o.expiresAtMs).toISOString(),
      failedAttempts: o.failedAttempts,
      locked: o.locked,
      expired: o.expiresAtMs <= Date.now(),
    };
  }

  private activeLink(t: StoredTxn): StoredLink | undefined {
    return this.links.find(
      (l) => l.transactionId === t.id && !l.revoked && !l.used && l.expiresAtMs > Date.now(),
    );
  }

  private linkState(t: StoredTxn, actorId: string): TransactionRecord['courierLink'] {
    const l = t.sellerId === actorId ? this.activeLink(t) : undefined;
    return l ? { expiresAt: new Date(l.expiresAtMs).toISOString() } : null;
  }

  private activeDispute(t: StoredTxn): StoredDispute | undefined {
    return this.disputes.find((d) => d.transactionId === t.id && d.status !== 'RESOLVED');
  }

  private disputeSummary(t: StoredTxn): TransactionRecord['dispute'] {
    const mine = this.disputes.filter((d) => d.transactionId === t.id);
    const best =
      mine.find((d) => d.status !== 'RESOLVED') ??
      [...mine].sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0];
    if (!best) return null;
    return {
      id: best.id,
      reference: best.reference,
      status: best.status,
      category: best.category,
      outcome: best.outcome,
      raisedByRole: this.partyOf(t, best.raisedBy),
      createdAt: best.createdAt,
    };
  }

  private disputeView(d: StoredDispute, actorId: string): DisputeRecord {
    const t = this.txns.get(d.transactionId)!;
    return {
      id: d.id,
      reference: d.reference,
      transactionId: t.id,
      transactionReference: t.reference,
      transactionTitle: t.title,
      amountKobo: t.amountKobo,
      currency: 'NGN',
      transactionStatus: t.status,
      raisedByRole: this.partyOf(t, d.raisedBy),
      myRole: this.partyOf(t, actorId),
      category: d.category,
      description: d.description,
      status: d.status,
      outcome: d.outcome,
      resolutionSummary: d.resolutionSummary,
      resolvedAt: d.resolvedAt,
      createdAt: d.createdAt,
      updatedAt: d.updatedAt,
      statements: this.notes
        .filter((n) => n.disputeId === d.id && n.kind === 'PARTY_STATEMENT')
        .map((n) => ({
          id: n.id,
          authorRole: this.partyOf(t, n.authorId),
          body: n.body,
          createdAt: n.createdAt,
        })),
      evidence: this.evidence
        .filter((e) => e.disputeId === d.id && e.status === 'AVAILABLE')
        .map((e) => this.evidenceRecord(t, e)),
    };
  }

  private isAdmin(userId: string): boolean {
    return [...this.users.values()].some((u) => u.user.id === userId && u.profile.role === 'admin');
  }

  private view(t: StoredTxn, actorId: string): TransactionRecord {
    const list = this.payments.get(t.id) ?? [];
    const best = [...list].sort(
      (a, b) =>
        Number(b.status !== 'FAILED') - Number(a.status !== 'FAILED') ||
        b.createdAt.localeCompare(a.createdAt),
    )[0];
    return {
      ...this.summary(t),
      description: t.description,
      deliveryMethod: t.deliveryMethod,
      deliveryNotes: t.deliveryNotes,
      estDeliveryDays: t.estDeliveryDays,
      shareToken: t.creatorId === actorId ? t.shareToken : null,
      carrier: t.carrier,
      trackingRef: t.trackingRef,
      acceptedAt: t.acceptedAt,
      paidAt: t.paidAt,
      dispatchedAt: t.dispatchedAt,
      deliveredAt: t.deliveredAt,
      inspectedAt: t.inspectedAt,
      completedAt: t.completedAt,
      evidence: this.evidence
        .filter((e) => e.transactionId === t.id && e.status === 'AVAILABLE')
        .map((e) => this.evidenceRecord(t, e)),
      cancelledAt: t.cancelledAt,
      deliveryCode: this.codeState(t),
      courierLink: this.linkState(t, actorId),
      payment: best
        ? {
            reference: best.reference,
            status: best.status,
            amountKobo: best.amountKobo,
            createdAt: best.createdAt,
          }
        : null,
      failedPaymentAttempts: list.filter((p) => p.status === 'FAILED').length,
      dispute: this.disputeSummary(t),
      timeline: this.audit
        .filter((a) => a.transactionId === t.id && a.visibility === 'PARTIES')
        .map(({ action, fromStatus, toStatus, actorPartyRole, createdAt }) => ({
          action,
          fromStatus,
          toStatus,
          actorPartyRole,
          createdAt,
        })),
    };
  }

  createTransaction(
    actorId: string,
    input: NewTransactionInput,
    ids: { reference: string; shareToken: string },
  ): Promise<TransactionRecord> {
    const at = this.now();
    const t: StoredTxn = {
      id: randomUUID(),
      reference: ids.reference,
      shareToken: ids.shareToken,
      creatorId: actorId,
      creatorRole: input.creatorRole,
      sellerId: input.creatorRole === 'SELLER' ? actorId : null,
      buyerId: input.creatorRole === 'BUYER' ? actorId : null,
      title: input.title,
      description: input.description,
      amountKobo: input.amountKobo,
      deliveryMethod: input.deliveryMethod,
      deliveryNotes: input.deliveryNotes ? input.deliveryNotes : null,
      estDeliveryDays: input.estDeliveryDays,
      status: 'PENDING_ACCEPTANCE',
      preDisputeStatus: null,
      carrier: null,
      trackingRef: null,
      acceptedAt: null,
      paidAt: null,
      dispatchedAt: null,
      deliveredAt: null,
      inspectionResult: null,
      inspectedAt: null,
      completedAt: null,
      cancelledAt: null,
      createdAt: at,
      updatedAt: at,
    };
    this.txns.set(t.id, t);
    this.log(t, actorId, input.creatorRole, 'TRANSACTION_CREATED', null, t.status);
    return Promise.resolve(this.view(t, actorId));
  }

  getTransaction(txnId: string, actorId: string): Promise<TransactionRecord | null> {
    const t = this.txns.get(txnId);
    if (!t || (t.buyerId !== actorId && t.sellerId !== actorId)) return Promise.resolve(null);
    return Promise.resolve(this.view(t, actorId));
  }

  listTransactions(actorId: string, input: ListTransactionsInput): Promise<ListTransactionsResult> {
    const limit = Math.min(Math.max(input.limit, 1), 50);
    const rows = [...this.txns.values()]
      .filter((t) => (input.as === 'BUYER' ? t.buyerId === actorId : t.sellerId === actorId))
      .filter((t) => !input.status || t.status === input.status)
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt) || b.id.localeCompare(a.id))
      .filter((t) => {
        const c = input.cursor;
        if (!c) return true;
        return t.updatedAt < c.updatedAt || (t.updatedAt === c.updatedAt && t.id < c.id);
      });
    return Promise.resolve({
      items: rows.slice(0, limit).map((t) => this.summary(t)),
      hasMore: rows.length > limit,
    });
  }

  getSharePreview(shareToken: string): Promise<SharePreview | null> {
    for (const t of this.txns.values()) {
      if (t.shareToken !== shareToken) continue;
      return Promise.resolve({
        title: t.title,
        description: t.description,
        amountKobo: t.amountKobo,
        currency: 'NGN',
        deliveryMethod: t.deliveryMethod,
        deliveryNotes: t.deliveryNotes,
        estDeliveryDays: t.estDeliveryDays,
        status: t.status,
        creatorName: this.nameOf(t.creatorId) ?? '',
        creatorRole: t.creatorRole,
      });
    }
    return Promise.resolve(null);
  }

  private checkCounterparty(t: StoredTxn, actorId: string): void {
    if (t.creatorId === actorId) throw workflowError('FORBIDDEN');
    if (t.buyerId && t.sellerId) throw workflowError('ALREADY_ACCEPTED');
    if (t.status !== 'PENDING_ACCEPTANCE') throw workflowError('INVALID_TRANSITION');
  }

  acceptTransaction(shareToken: string, actorId: string): Promise<TransactionRecord> {
    return this.run(() => {
      const t = this.lockByToken(shareToken);
      this.checkCounterparty(t, actorId);
      const role: PartyRole = t.creatorRole === 'SELLER' ? 'BUYER' : 'SELLER';
      if (role === 'BUYER') t.buyerId = actorId;
      else t.sellerId = actorId;
      t.status = 'ACCEPTED';
      t.acceptedAt = t.updatedAt = this.now();
      this.log(t, actorId, role, 'TRANSACTION_ACCEPTED', 'PENDING_ACCEPTANCE', 'ACCEPTED');
      return this.view(t, actorId);
    });
  }

  declineTransaction(shareToken: string, actorId: string): Promise<{ status: TxnStatus }> {
    return this.run(() => {
      const t = this.lockByToken(shareToken);
      this.checkCounterparty(t, actorId);
      this.log(t, actorId, null, 'TRANSACTION_DECLINED', t.status, t.status);
      return { status: t.status };
    });
  }

  cancelTransaction(txnId: string, actorId: string): Promise<TransactionRecord> {
    return this.run(() => {
      const t = this.lock(txnId, actorId);
      if (t.status === 'PENDING_ACCEPTANCE') {
        if (t.creatorId !== actorId) throw workflowError('FORBIDDEN');
      } else if (t.status !== 'ACCEPTED') {
        throw workflowError('INVALID_TRANSITION');
      }
      const from = t.status;
      t.status = 'CANCELLED';
      t.cancelledAt = t.updatedAt = this.now();
      this.log(t, actorId, this.partyOf(t, actorId), 'TRANSACTION_CANCELLED', from, 'CANCELLED');
      return this.view(t, actorId);
    });
  }

  simulatePayment(
    txnId: string,
    actorId: string,
    outcome: 'SUCCESS' | 'FAILURE',
    paymentReference: string,
  ): Promise<TransactionRecord> {
    return this.run(() => {
      const t = this.lock(txnId, actorId);
      if (t.buyerId !== actorId) throw workflowError('FORBIDDEN');
      const list = this.payments.get(t.id) ?? [];
      if (list.some((p) => p.status !== 'FAILED')) throw workflowError('PAYMENT_ALREADY_SECURED');
      if (t.status !== 'ACCEPTED') throw workflowError('INVALID_TRANSITION');
      const at = this.now();
      list.push({
        id: randomUUID(),
        reference: paymentReference,
        status: outcome === 'SUCCESS' ? 'SECURED' : 'FAILED',
        amountKobo: t.amountKobo,
        createdAt: at,
      });
      this.payments.set(t.id, list);
      t.updatedAt = at;
      if (outcome === 'SUCCESS') {
        t.status = 'PAYMENT_SECURED';
        t.paidAt = at;
        this.log(t, actorId, 'BUYER', 'PAYMENT_SECURED', 'ACCEPTED', 'PAYMENT_SECURED');
      } else {
        this.log(t, actorId, 'BUYER', 'PAYMENT_ATTEMPT_FAILED', 'ACCEPTED', 'ACCEPTED');
      }
      return this.view(t, actorId);
    });
  }

  markDispatched(
    txnId: string,
    actorId: string,
    input: { carrier: string | undefined; trackingRef: string | undefined; otpCiphertext: string },
  ): Promise<TransactionRecord> {
    return this.run(() => {
      const t = this.lock(txnId, actorId);
      if (t.sellerId !== actorId) throw workflowError('FORBIDDEN');
      if (t.status !== 'PAYMENT_SECURED') throw workflowError('INVALID_TRANSITION');
      t.status = 'DISPATCHED';
      t.carrier = input.carrier ? input.carrier : null;
      t.trackingRef = input.trackingRef ? input.trackingRef : null;
      t.dispatchedAt = t.updatedAt = this.now();
      this.otps.set(t.id, {
        ciphertext: input.otpCiphertext,
        issuedAt: this.now(),
        expiresAtMs: Date.now() + WEEK_MS,
        failedAttempts: 0,
        locked: false,
        consumed: false,
      });
      this.log(t, actorId, 'SELLER', 'DISPATCHED', 'PAYMENT_SECURED', 'DISPATCHED');
      return this.view(t, actorId);
    });
  }

  private otpCheck(t: StoredTxn, o: StoredOtp): OtpCheck {
    return {
      txnId: t.id,
      ciphertext: o.ciphertext,
      issuedAt: o.issuedAt,
      expiresAt: new Date(o.expiresAtMs).toISOString(),
      failedAttempts: o.failedAttempts,
      locked: o.locked,
    };
  }

  getOtpForCheck(txnId: string, actorId: string, role: PartyRole): Promise<OtpCheck> {
    return this.run(() => {
      const t = this.lock(txnId, actorId);
      if (this.partyOf(t, actorId) !== role) throw workflowError('FORBIDDEN');
      if (t.status !== 'DISPATCHED') throw workflowError('INVALID_TRANSITION');
      const o = this.otps.get(t.id);
      if (!o || o.consumed) throw workflowError('INVALID_TRANSITION');
      return this.otpCheck(t, o);
    });
  }

  /** Same rules as the SQL helper courier_txn. */
  private courierTxn(tokenHash: string): { t: StoredTxn; link: StoredLink } {
    const link = this.links.find((l) => l.tokenHash === tokenHash);
    if (!link) throw workflowError('NOT_FOUND');
    const t = this.txns.get(link.transactionId);
    if (!t) throw workflowError('NOT_FOUND');
    if (link.revoked || link.used || link.expiresAtMs <= Date.now() || t.status !== 'DISPATCHED') {
      throw workflowError('LINK_EXPIRED');
    }
    return { t, link };
  }

  getOtpForCourier(tokenHash: string): Promise<OtpCheck> {
    return this.run(() => {
      const { t } = this.courierTxn(tokenHash);
      const o = this.otps.get(t.id);
      if (!o || o.consumed) throw workflowError('LINK_EXPIRED');
      return this.otpCheck(t, o);
    });
  }

  getCourierView(tokenHash: string): Promise<{ title: string; buyerFirstName: string }> {
    return this.run(() => {
      const { t } = this.courierTxn(tokenHash);
      return { title: t.title, buyerFirstName: (this.nameOf(t.buyerId) ?? '').split(' ')[0] ?? '' };
    });
  }

  verifyDeliveryOtp(input: VerifyOtpInput): Promise<VerifyOtpResult> {
    return this.run(() => {
      const t = this.txns.get(input.txnId);
      if (!t) throw workflowError('NOT_FOUND');
      const courier = input.tokenHash !== null;
      if (courier) {
        const link = this.links.find(
          (l) => l.tokenHash === input.tokenHash && l.transactionId === t.id,
        );
        if (!link) throw workflowError('NOT_FOUND');
        if (
          link.revoked ||
          link.used ||
          link.expiresAtMs <= Date.now() ||
          t.status !== 'DISPATCHED'
        ) {
          throw workflowError('LINK_EXPIRED');
        }
      } else {
        if (input.actorId === null || this.partyOf(t, input.actorId) === null) {
          throw workflowError('NOT_FOUND');
        }
        if (t.sellerId !== input.actorId) throw workflowError('FORBIDDEN');
        if (t.status !== 'DISPATCHED') throw workflowError('INVALID_TRANSITION');
      }
      const o = this.otps.get(t.id);
      if (!o || o.consumed || o.issuedAt !== input.issuedAt) {
        throw workflowError('INVALID_TRANSITION');
      }
      if (o.locked) throw workflowError('OTP_LOCKED');
      if (o.expiresAtMs <= Date.now()) throw workflowError('OTP_EXPIRED');

      const who = courier ? null : 'SELLER';
      if (!input.matched) {
        o.failedAttempts += 1;
        if (o.failedAttempts >= 5) o.locked = true;
        this.audit.push({
          transactionId: t.id,
          actorId: input.actorId,
          visibility: 'PARTIES',
          action: o.locked ? 'OTP_LOCKED' : 'OTP_ATTEMPT_FAILED',
          fromStatus: t.status,
          toStatus: t.status,
          actorPartyRole: who,
          createdAt: this.now(),
        });
        return {
          outcome: o.locked ? 'LOCKED' : 'INCORRECT',
          attemptsRemaining: Math.max(5 - o.failedAttempts, 0),
        } as const;
      }
      o.consumed = true;
      for (const l of this.links) if (l.transactionId === t.id && !l.revoked) l.used = true;
      t.status = 'DELIVERED';
      t.deliveredAt = t.updatedAt = this.now();
      this.audit.push({
        transactionId: t.id,
        actorId: input.actorId,
        visibility: 'PARTIES',
        action: 'DELIVERY_VERIFIED',
        fromStatus: 'DISPATCHED',
        toStatus: 'DELIVERED',
        actorPartyRole: who,
        createdAt: t.deliveredAt,
      });
      return { outcome: 'OK', attemptsRemaining: 5 } as const;
    });
  }

  recordInspection(
    txnId: string,
    actorId: string,
    result: InspectionResult,
  ): Promise<TransactionRecord> {
    return this.run(() => {
      const t = this.lock(txnId, actorId);
      if (t.buyerId !== actorId) throw workflowError('FORBIDDEN');
      if (this.activeDispute(t)) throw workflowError('ACTIVE_DISPUTE');
      if (t.status !== 'DELIVERED') throw workflowError('INVALID_TRANSITION');
      t.inspectionResult = result;
      t.inspectedAt = t.updatedAt = this.now();
      this.audit.push({
        transactionId: t.id,
        actorId,
        visibility: 'PARTIES',
        action: 'INSPECTION_RECORDED',
        fromStatus: 'DELIVERED',
        toStatus: 'DELIVERED',
        actorPartyRole: 'BUYER',
        createdAt: t.inspectedAt,
      });
      return this.view(t, actorId);
    });
  }

  finalAcceptance(txnId: string, actorId: string): Promise<TransactionRecord> {
    return this.run(() => {
      const t = this.lock(txnId, actorId);
      if (t.buyerId !== actorId) throw workflowError('FORBIDDEN');
      if (this.activeDispute(t)) throw workflowError('ACTIVE_DISPUTE');
      if (t.status !== 'DELIVERED') throw workflowError('INVALID_TRANSITION');
      if (t.inspectionResult !== 'AS_EXPECTED') throw workflowError('INSPECTION_REQUIRED');
      const pay = (this.payments.get(t.id) ?? []).find((p) => p.status === 'SECURED');
      if (!pay) throw workflowError('INVALID_TRANSITION');
      pay.status = 'RELEASED';
      t.status = 'COMPLETED';
      t.completedAt = t.updatedAt = this.now();
      this.log(t, actorId, 'BUYER', 'FINAL_ACCEPTANCE', 'DELIVERED', 'COMPLETED');
      return this.view(t, actorId);
    });
  }

  raiseDispute(
    txnId: string,
    actorId: string,
    input: { category: DisputeCategory; description: string },
    reference: string,
  ): Promise<DisputeRecord> {
    return this.run(() => {
      const t = this.lock(txnId, actorId);
      const role = this.partyOf(t, actorId)!;
      if (input.description.length < 20 || input.description.length > 2000) {
        throw workflowError('VALIDATION_FAILED');
      }
      if (this.activeDispute(t)) throw workflowError('ACTIVE_DISPUTE');
      const allowed: TxnStatus[] =
        role === 'BUYER'
          ? ['PAYMENT_SECURED', 'DISPATCHED', 'DELIVERED']
          : ['DISPATCHED', 'DELIVERED'];
      if (!allowed.includes(t.status)) throw workflowError('INVALID_TRANSITION');
      const at = this.now();
      const d: StoredDispute = {
        id: randomUUID(),
        reference,
        transactionId: t.id,
        raisedBy: actorId,
        raisedByRole: role,
        category: input.category,
        description: input.description,
        status: 'OPEN',
        outcome: null,
        resolutionSummary: null,
        resolvedBy: null,
        resolvedAt: null,
        createdAt: at,
        updatedAt: at,
      };
      this.disputes.push(d);
      const from = t.status;
      t.preDisputeStatus = from;
      t.status = 'DISPUTED';
      t.updatedAt = this.now();
      this.audit.push({
        transactionId: t.id,
        disputeId: d.id,
        actorType: 'USER',
        actorId,
        visibility: 'PARTIES',
        action: 'DISPUTE_RAISED',
        fromStatus: from,
        toStatus: 'DISPUTED',
        actorPartyRole: role,
        createdAt: t.updatedAt,
      });
      return this.disputeView(d, actorId);
    });
  }

  /** Same rule as the SQL function assert_admin. */
  private assertAdmin(actorId: string): void {
    if (!this.isAdmin(actorId)) throw workflowError('FORBIDDEN');
  }

  private profileOf(userId: string | null): Profile | null {
    for (const u of this.users.values()) if (u.user.id === userId) return u.profile;
    return null;
  }

  private disputeAndTxn(disputeId: string): { d: StoredDispute; t: StoredTxn } {
    const d = this.disputes.find((x) => x.id === disputeId);
    const t = d ? this.txns.get(d.transactionId) : undefined;
    if (!d || !t) throw workflowError('NOT_FOUND');
    return { d, t };
  }

  private adminAudit(
    t: StoredTxn,
    d: StoredDispute,
    actorId: string,
    action: string,
    visibility: 'PARTIES' | 'ADMIN',
    from: TxnStatus | null = t.status,
    to: TxnStatus | null = t.status,
  ): void {
    this.audit.push({
      transactionId: t.id,
      disputeId: d.id,
      actorType: 'ADMIN',
      actorId,
      visibility,
      action,
      fromStatus: from,
      toStatus: to,
      actorPartyRole: null,
      createdAt: this.now(),
    });
  }

  adminListDisputes(
    actorId: string,
    input: ListAdminDisputesInput,
  ): Promise<ListAdminDisputesResult> {
    return this.run(() => {
      this.assertAdmin(actorId);
      const limit = Math.min(Math.max(input.limit, 1), 50);
      const rows = this.disputes
        .filter((d) => !input.status || d.status === input.status)
        .filter((d) => !input.category || d.category === input.category)
        .sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id))
        .filter((d) => {
          const c = input.cursor;
          if (!c) return true;
          return d.createdAt > c.updatedAt || (d.createdAt === c.updatedAt && d.id > c.id);
        });
      return {
        items: rows.slice(0, limit).map((d) => {
          const t = this.txns.get(d.transactionId)!;
          return {
            id: d.id,
            reference: d.reference,
            transactionId: t.id,
            transactionReference: t.reference,
            title: t.title,
            amountKobo: t.amountKobo,
            category: d.category,
            status: d.status,
            raisedByRole: d.raisedByRole,
            createdAt: d.createdAt,
            updatedAt: d.updatedAt,
          };
        }),
        hasMore: rows.length > limit,
      };
    });
  }

  adminGetCaseFile(disputeId: string, actorId: string): Promise<AdminCaseFile> {
    return this.run(() => {
      this.assertAdmin(actorId);
      const { d, t } = this.disputeAndTxn(disputeId);
      this.adminAudit(t, d, actorId, 'PARTY_INFO_VIEWED', 'ADMIN', null, null);
      const view = this.view(t, actorId);
      const person = (id: string | null) => {
        const p = this.profileOf(id);
        return p ? { name: p.fullName, email: p.email } : null;
      };
      return {
        dispute: this.disputeView(d, actorId),
        transaction: {
          id: t.id,
          reference: t.reference,
          title: t.title,
          description: t.description,
          amountKobo: t.amountKobo,
          status: t.status,
          preDisputeStatus: t.preDisputeStatus,
          deliveryMethod: t.deliveryMethod,
          carrier: t.carrier,
          trackingRef: t.trackingRef,
          inspectionResult: t.inspectionResult,
          payment: view.payment,
          createdAt: t.createdAt,
        },
        buyer: person(t.buyerId),
        seller: person(t.sellerId),
        evidence: this.evidence
          .filter((e) => e.transactionId === t.id && e.status === 'AVAILABLE')
          .map((e) => this.evidenceRecord(t, e)),
        adminNotes: this.notes
          .filter((n) => n.disputeId === d.id && n.kind === 'ADMIN_INTERNAL')
          .map((n) => ({
            id: n.id,
            authorName: this.profileOf(n.authorId)?.fullName ?? '',
            body: n.body,
            createdAt: n.createdAt,
          })),
        timeline: this.audit
          .filter((a) => a.transactionId === t.id)
          .map((a) => ({
            action: a.action,
            fromStatus: a.fromStatus,
            toStatus: a.toStatus,
            actorType: a.actorType ?? (a.visibility === 'ADMIN' ? 'ADMIN' : 'USER'),
            actorPartyRole: a.actorPartyRole,
            visibility: a.visibility,
            createdAt: a.createdAt,
          })),
      };
    });
  }

  adminUpdateDisputeStatus(
    disputeId: string,
    actorId: string,
    status: DisputeStatus,
  ): Promise<DisputeRecord> {
    return this.run(() => {
      this.assertAdmin(actorId);
      const { d, t } = this.disputeAndTxn(disputeId);
      if (this.partyOf(t, actorId) !== null) throw workflowError('FORBIDDEN');
      if (status === 'RESOLVED') throw workflowError('VALIDATION_FAILED');
      const allowed =
        (d.status === 'OPEN' && status === 'UNDER_REVIEW') ||
        (d.status === 'UNDER_REVIEW' && status === 'AWAITING_INFORMATION') ||
        (d.status === 'AWAITING_INFORMATION' && status === 'UNDER_REVIEW');
      if (!allowed) throw workflowError('INVALID_TRANSITION');
      d.status = status;
      d.updatedAt = this.now();
      this.adminAudit(t, d, actorId, 'DISPUTE_STATUS_CHANGED', 'PARTIES');
      return this.disputeView(d, actorId);
    });
  }

  adminAddNote(disputeId: string, actorId: string, body: string): Promise<AdminNote> {
    return this.run(() => {
      this.assertAdmin(actorId);
      const { d, t } = this.disputeAndTxn(disputeId);
      if (this.partyOf(t, actorId) !== null) throw workflowError('FORBIDDEN');
      if (body.length < 1 || body.length > 2000) throw workflowError('VALIDATION_FAILED');
      if (d.status === 'RESOLVED') throw workflowError('INVALID_TRANSITION');
      const note: StoredNote = {
        id: randomUUID(),
        disputeId: d.id,
        authorId: actorId,
        kind: 'ADMIN_INTERNAL',
        body,
        createdAt: this.now(),
      };
      this.notes.push(note);
      this.adminAudit(t, d, actorId, 'ADMIN_NOTE_ADDED', 'ADMIN');
      return {
        id: note.id,
        authorName: this.profileOf(actorId)?.fullName ?? '',
        body,
        createdAt: note.createdAt,
      };
    });
  }

  adminResolveDispute(
    disputeId: string,
    actorId: string,
    input: ResolveDisputeInput,
  ): Promise<DisputeRecord> {
    return this.run(() => {
      this.assertAdmin(actorId);
      const { d, t } = this.disputeAndTxn(disputeId);
      if (this.partyOf(t, actorId) !== null) throw workflowError('FORBIDDEN');
      const summary = input.resolutionSummary;
      if (
        summary.length < 1 ||
        summary.length > 2000 ||
        (input.internalNote !== undefined && input.internalNote.length > 2000)
      ) {
        throw workflowError('VALIDATION_FAILED');
      }
      if (d.status === 'RESOLVED' || t.status !== 'DISPUTED' || !t.preDisputeStatus) {
        throw workflowError('INVALID_TRANSITION');
      }
      const pay = (this.payments.get(t.id) ?? []).find((p) => p.status === 'SECURED');
      if (!pay) throw workflowError('INVALID_TRANSITION');

      const at = this.now();
      let next: TxnStatus;
      if (input.outcome === 'RELEASE_TO_SELLER') {
        next = 'COMPLETED';
        pay.status = 'RELEASED';
        t.completedAt = at;
      } else if (input.outcome === 'REFUND_TO_BUYER') {
        next = 'REFUNDED';
        pay.status = 'REFUNDED';
      } else {
        next = t.preDisputeStatus;
      }
      t.status = next;
      t.preDisputeStatus = null;
      t.updatedAt = at;
      d.status = 'RESOLVED';
      d.outcome = input.outcome;
      d.resolutionSummary = summary;
      d.resolvedBy = actorId;
      d.resolvedAt = at;
      d.updatedAt = at;

      if (input.internalNote && input.internalNote.trim().length > 0) {
        this.notes.push({
          id: randomUUID(),
          disputeId: d.id,
          authorId: actorId,
          kind: 'ADMIN_INTERNAL',
          body: input.internalNote,
          createdAt: this.now(),
        });
        this.adminAudit(t, d, actorId, 'ADMIN_NOTE_ADDED', 'ADMIN', 'DISPUTED', 'DISPUTED');
      }
      this.adminAudit(t, d, actorId, 'DISPUTE_RESOLVED', 'PARTIES', 'DISPUTED', next);
      if (input.outcome === 'RELEASE_TO_SELLER') {
        this.adminAudit(t, d, actorId, 'PAYMENT_RELEASED', 'PARTIES', 'DISPUTED', next);
      } else if (input.outcome === 'REFUND_TO_BUYER') {
        this.adminAudit(t, d, actorId, 'PAYMENT_REFUNDED', 'PARTIES', 'DISPUTED', next);
      }
      return this.disputeView(d, actorId);
    });
  }

  getDispute(disputeId: string, actorId: string): Promise<DisputeRecord | null> {
    const d = this.disputes.find((x) => x.id === disputeId);
    const t = d ? this.txns.get(d.transactionId) : undefined;
    if (!d || !t || (this.partyOf(t, actorId) === null && !this.isAdmin(actorId))) {
      return Promise.resolve(null);
    }
    return Promise.resolve(this.disputeView(d, actorId));
  }

  addDisputeStatement(disputeId: string, actorId: string, body: string): Promise<DisputeRecord> {
    return this.run(() => {
      const d = this.disputes.find((x) => x.id === disputeId);
      const t = d ? this.txns.get(d.transactionId) : undefined;
      if (!d || !t || this.partyOf(t, actorId) === null) throw workflowError('NOT_FOUND');
      if (body.length < 1 || body.length > 2000) throw workflowError('VALIDATION_FAILED');
      if (d.status === 'RESOLVED') throw workflowError('INVALID_TRANSITION');
      const at = this.now();
      this.notes.push({
        id: randomUUID(),
        disputeId: d.id,
        authorId: actorId,
        kind: 'PARTY_STATEMENT',
        body,
        createdAt: at,
      });
      d.updatedAt = at;
      this.audit.push({
        transactionId: t.id,
        disputeId: d.id,
        actorType: 'USER',
        actorId,
        visibility: 'PARTIES',
        action: 'DISPUTE_STATEMENT_ADDED',
        fromStatus: t.status,
        toStatus: t.status,
        actorPartyRole: this.partyOf(t, actorId),
        createdAt: this.now(),
      });
      return this.disputeView(d, actorId);
    });
  }

  registerEvidence(txnId: string, actorId: string, input: NewEvidenceInput): Promise<void> {
    return this.run(() => {
      const t = this.lock(txnId, actorId);
      const images = ['image/jpeg', 'image/png', 'image/webp', 'image/heic'];
      const videos = ['video/mp4', 'video/quicktime', 'video/webm'];
      const max = images.includes(input.mimeType)
        ? 10 * 1024 * 1024
        : videos.includes(input.mimeType)
          ? 50 * 1024 * 1024
          : 0;
      if (
        max === 0 ||
        input.sizeBytes < 1 ||
        input.sizeBytes > max ||
        input.fileName.length < 1 ||
        input.fileName.length > 200
      ) {
        throw workflowError('VALIDATION_FAILED');
      }
      let disputeId: string | null = null;
      if (input.context === 'INSPECTION') {
        if (t.buyerId !== actorId) throw workflowError('FORBIDDEN');
        if (t.status !== 'DELIVERED') throw workflowError('INVALID_TRANSITION');
        const counted = this.evidence.filter(
          (e) =>
            e.transactionId === t.id &&
            e.context === 'INSPECTION' &&
            (e.status === 'AVAILABLE' || e.status === 'PENDING_UPLOAD'),
        );
        if (counted.length >= 10) throw workflowError('EVIDENCE_LIMIT');
      } else {
        const d = this.activeDispute(t);
        if (!d) throw workflowError('INVALID_TRANSITION');
        disputeId = d.id;
        const counted = this.evidence.filter(
          (e) =>
            e.disputeId === d.id &&
            e.uploaderId === actorId &&
            (e.status === 'AVAILABLE' || e.status === 'PENDING_UPLOAD'),
        );
        if (counted.length >= 10) throw workflowError('EVIDENCE_LIMIT');
      }
      this.evidence.push({
        ...input,
        disputeId,
        transactionId: t.id,
        uploaderId: actorId,
        status: 'PENDING_UPLOAD',
        createdAt: this.now(),
      });
    });
  }

  getEvidenceAccess(
    evidenceId: string,
    actorId: string,
    purpose: 'COMPLETE' | 'VIEW',
  ): Promise<EvidenceAccess> {
    return this.run(() => {
      const e = this.evidence.find((x) => x.evidenceId === evidenceId);
      const t = e ? this.txns.get(e.transactionId) : undefined;
      if (!e || !t) throw workflowError('NOT_FOUND');
      const party = this.partyOf(t, actorId) !== null;
      const admin = [...this.users.values()].some(
        (u) => u.user.id === actorId && u.profile.role === 'admin',
      );
      if (purpose === 'COMPLETE') {
        if (!party) throw workflowError('NOT_FOUND');
        if (e.uploaderId !== actorId) throw workflowError('FORBIDDEN');
        if (e.status !== 'PENDING_UPLOAD') throw workflowError('INVALID_TRANSITION');
      } else {
        if (!party && !admin) throw workflowError('NOT_FOUND');
        if (e.status !== 'AVAILABLE') throw workflowError('NOT_FOUND');
        if (!party) {
          this.audit.push({
            transactionId: t.id,
            actorId,
            visibility: 'ADMIN',
            action: 'EVIDENCE_VIEWED',
            fromStatus: null,
            toStatus: null,
            actorPartyRole: null,
            createdAt: this.now(),
          });
        }
      }
      return {
        id: e.evidenceId,
        transactionId: t.id,
        storagePath: e.storagePath,
        mimeType: e.mimeType,
        sizeBytes: e.sizeBytes,
      };
    });
  }

  markEvidenceAvailable(
    evidenceId: string,
    actorId: string,
    ok: boolean,
  ): Promise<EvidenceRecord & { status: 'AVAILABLE' | 'REJECTED' }> {
    return this.run(() => {
      const e = this.evidence.find((x) => x.evidenceId === evidenceId);
      const t = e ? this.txns.get(e.transactionId) : undefined;
      if (!e || !t || this.partyOf(t, actorId) === null) throw workflowError('NOT_FOUND');
      if (e.uploaderId !== actorId) throw workflowError('FORBIDDEN');
      if (e.status !== 'PENDING_UPLOAD') throw workflowError('INVALID_TRANSITION');
      e.status = ok ? 'AVAILABLE' : 'REJECTED';
      if (ok) this.log(t, actorId, this.partyOf(t, actorId), 'EVIDENCE_ADDED', t.status, t.status);
      return { ...this.evidenceRecord(t, e), status: e.status };
    });
  }

  createEvidenceUploadUrl = (path: string): Promise<string> =>
    this.storage.methods().createEvidenceUploadUrl(path);
  statEvidenceObject = (path: string) => this.storage.methods().statEvidenceObject(path);
  removeEvidenceObject = (path: string) => this.storage.methods().removeEvidenceObject(path);
  createEvidenceViewUrl = (path: string, expiresInSeconds: number): Promise<string> =>
    this.storage.methods().createEvidenceViewUrl(path, expiresInSeconds);

  reissueOtp(txnId: string, actorId: string, otpCiphertext: string): Promise<TransactionRecord> {
    return this.run(() => {
      const t = this.lock(txnId, actorId);
      if (t.buyerId !== actorId) throw workflowError('FORBIDDEN');
      if (t.status !== 'DISPATCHED') throw workflowError('INVALID_TRANSITION');
      const o = this.otps.get(t.id);
      if (!o || o.consumed) throw workflowError('INVALID_TRANSITION');
      o.ciphertext = otpCiphertext;
      o.issuedAt = this.now();
      o.expiresAtMs = Date.now() + WEEK_MS;
      o.failedAttempts = 0;
      o.locked = false;
      t.updatedAt = this.now();
      this.log(t, actorId, 'BUYER', 'OTP_REISSUED', t.status, t.status);
      return this.view(t, actorId);
    });
  }

  issueCourierLink(txnId: string, actorId: string, tokenHash: string): Promise<TransactionRecord> {
    return this.run(() => {
      const t = this.lock(txnId, actorId);
      if (t.sellerId !== actorId) throw workflowError('FORBIDDEN');
      if (t.status !== 'DISPATCHED') throw workflowError('INVALID_TRANSITION');
      for (const l of this.links) if (l.transactionId === t.id && !l.used) l.revoked = true;
      this.links.push({
        transactionId: t.id,
        tokenHash,
        expiresAtMs: Date.now() + WEEK_MS,
        revoked: false,
        used: false,
      });
      this.log(t, actorId, 'SELLER', 'COURIER_LINK_ISSUED', t.status, t.status);
      return this.view(t, actorId);
    });
  }

  revokeCourierLink(txnId: string, actorId: string): Promise<TransactionRecord> {
    return this.run(() => {
      const t = this.lock(txnId, actorId);
      if (t.sellerId !== actorId) throw workflowError('FORBIDDEN');
      const open = this.links.filter((l) => l.transactionId === t.id && !l.revoked && !l.used);
      if (open.length === 0) throw workflowError('INVALID_TRANSITION');
      for (const l of open) l.revoked = true;
      this.log(t, actorId, 'SELLER', 'COURIER_LINK_REVOKED', t.status, t.status);
      return this.view(t, actorId);
    });
  }

  /** Runs a synchronous body and returns a promise, so a thrown AppError becomes a rejection. */
  private run<T>(body: () => T): Promise<T> {
    try {
      return Promise.resolve(body());
    } catch (error) {
      return Promise.reject(error instanceof Error ? error : new Error(String(error)));
    }
  }

  claimIdempotencyKey(
    userId: string,
    key: string,
    endpoint: string,
    requestHash: string,
  ): Promise<IdempotencyClaim> {
    const id = `${userId}:${key}`;
    const nowMs = Date.now();
    let row = this.idempotency.get(id);
    if (row && nowMs - row.createdAt > 24 * 3_600_000) {
      this.idempotency.delete(id);
      row = undefined;
    }
    if (!row) {
      this.idempotency.set(id, {
        endpoint,
        requestHash,
        status: null,
        body: null,
        createdAt: nowMs,
      });
      return Promise.resolve({ state: 'new' });
    }
    if (row.endpoint !== endpoint || row.requestHash !== requestHash) {
      return Promise.resolve({ state: 'mismatch' });
    }
    if (row.status === null) return Promise.resolve({ state: 'in_progress' });
    return Promise.resolve({ state: 'replay', status: row.status, body: row.body });
  }

  completeIdempotencyKey(
    userId: string,
    key: string,
    status: number,
    body: unknown,
  ): Promise<void> {
    const row = this.idempotency.get(`${userId}:${key}`);
    if (row && row.status === null) {
      row.status = status;
      row.body = body;
    }
    return Promise.resolve();
  }

  releaseIdempotencyKey(userId: string, key: string): Promise<void> {
    const id = `${userId}:${key}`;
    if (this.idempotency.get(id)?.status === null) this.idempotency.delete(id);
    return Promise.resolve();
  }

  purgeIdempotencyKeys(hours: number): Promise<number> {
    const nowMs = Date.now();
    let n = 0;
    for (const [id, row] of this.idempotency) {
      if (nowMs - row.createdAt > hours * 3_600_000) {
        this.idempotency.delete(id);
        n += 1;
      }
    }
    return Promise.resolve(n);
  }

  addUser(
    id: string,
    options: { role?: 'user' | 'admin'; emailVerified?: boolean; fullName?: string } = {},
  ): FakeUser {
    const email = `${id}@example.com`;
    const fake: FakeUser = {
      token: `token-${id}`,
      user: { id, email, emailVerified: options.emailVerified ?? true },
      profile: {
        id,
        fullName: options.fullName ?? 'Test User',
        email,
        role: options.role ?? 'user',
        createdAt: new Date(0).toISOString(),
      },
    };
    this.users.set(fake.token, fake);
    return fake;
  }

  setRole(userId: string, role: 'user' | 'admin'): void {
    for (const u of this.users.values()) if (u.user.id === userId) u.profile.role = role;
  }

  /** A token that verifies but has no profile row. */
  addOrphanToken(token: string): void {
    this.users.set(token, {
      token,
      user: { id: '00000000-0000-4000-8000-000000000000', email: '', emailVerified: true },
      profile: undefined as unknown as Profile,
    });
  }

  verifyAccessToken(token: string): Promise<AuthUser | null> {
    return Promise.resolve(this.users.get(token)?.user ?? null);
  }

  getProfile(userId: string): Promise<Profile | null> {
    for (const u of this.users.values()) {
      if (u.user.id === userId) return Promise.resolve(u.profile ?? null);
    }
    return Promise.resolve(null);
  }
}
