import {
  OTP_MAX_ATTEMPTS,
  nextActionFor,
  type DisputeView,
  type PartyRole,
  type TransactionDetail,
  type TransactionSummary,
} from '@moneylock/shared';
import type {
  DisputeRecord,
  TransactionRecord,
  TransactionSummaryRecord,
} from '../data/dataLayer.js';

function roleOf(rec: TransactionSummaryRecord, userId: string): PartyRole {
  return rec.buyerId === userId ? 'BUYER' : 'SELLER';
}

export function toSummary(rec: TransactionSummaryRecord, userId: string): TransactionSummary {
  const myRole = roleOf(rec, userId);
  return {
    id: rec.id,
    reference: rec.reference,
    title: rec.title,
    amountKobo: rec.amountKobo,
    currency: rec.currency,
    status: rec.status,
    myRole,
    counterpartyName: myRole === 'BUYER' ? rec.sellerName : rec.buyerName,
    actionNeeded: nextActionFor(rec.status, myRole, rec.inspectionResult)?.label ?? null,
    updatedAt: rec.updatedAt,
  };
}

/** Never includes other users' ids or emails. */
export function toDetail(rec: TransactionRecord, userId: string): TransactionDetail {
  return {
    ...toSummary(rec, userId),
    description: rec.description,
    deliveryMethod: rec.deliveryMethod,
    deliveryNotes: rec.deliveryNotes,
    estDeliveryDays: rec.estDeliveryDays,
    creatorRole: rec.creatorRole,
    isCreator: rec.creatorId === userId,
    buyerName: rec.buyerName,
    sellerName: rec.sellerName,
    shareToken: rec.creatorId === userId ? rec.shareToken : null,
    carrier: rec.carrier,
    trackingRef: rec.trackingRef,
    createdAt: rec.createdAt,
    acceptedAt: rec.acceptedAt,
    paidAt: rec.paidAt,
    dispatchedAt: rec.dispatchedAt,
    deliveredAt: rec.deliveredAt,
    inspectionResult: rec.inspectionResult,
    inspectedAt: rec.inspectedAt,
    completedAt: rec.completedAt,
    evidence: rec.evidence,
    cancelledAt: rec.cancelledAt,
    deliveryCode: rec.deliveryCode
      ? {
          ...rec.deliveryCode,
          attemptsRemaining: Math.max(OTP_MAX_ATTEMPTS - rec.deliveryCode.failedAttempts, 0),
        }
      : null,
    courierLink: rec.courierLink,
    payment: rec.payment,
    failedPaymentAttempts: rec.failedPaymentAttempts,
    dispute: rec.dispute,
    timeline: rec.timeline,
  };
}

/** Statements and evidence are party-visible by design; internal admin notes are not in the record. */
export function toDisputeView(rec: DisputeRecord): DisputeView {
  return { ...rec };
}
