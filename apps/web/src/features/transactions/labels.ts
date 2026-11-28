/** Plain-language names for audit actions shown on the party timeline. */
const TIMELINE_LABELS: Record<string, string> = {
  TRANSACTION_CREATED: 'Transaction created',
  TRANSACTION_ACCEPTED: 'Terms accepted',
  TRANSACTION_DECLINED: 'Someone declined the link',
  TRANSACTION_CANCELLED: 'Transaction cancelled',
  PAYMENT_ATTEMPT_FAILED: 'Simulated payment attempt failed',
  PAYMENT_SECURED: 'Simulated payment secured',
  DISPATCHED: 'Marked as dispatched',
  OTP_ATTEMPT_FAILED: 'Incorrect delivery code entered',
  OTP_LOCKED: 'Delivery code locked after too many attempts',
  OTP_REISSUED: 'New delivery code issued',
  COURIER_LINK_ISSUED: 'Courier link created',
  COURIER_LINK_REVOKED: 'Courier link revoked',
  INSPECTION_RECORDED: 'Inspection answer recorded',
  FINAL_ACCEPTANCE: 'Final acceptance given, simulated payment released',
  EVIDENCE_ADDED: 'Photo or video added',
  DISPUTE_RAISED: 'Dispute raised',
  DISPUTE_STATEMENT_ADDED: 'Statement added to the dispute',
  DISPUTE_STATUS_CHANGED: 'Dispute status updated',
  DISPUTE_RESOLVED: 'Dispute resolved',
  PAYMENT_RELEASED: 'Simulated payment released to the seller',
  PAYMENT_REFUNDED: 'Simulated payment refunded to the buyer',
  DELIVERY_VERIFIED: 'Delivery confirmed with the handover code',
};

export function timelineLabel(action: string): string {
  return TIMELINE_LABELS[action] ?? action.replaceAll('_', ' ').toLowerCase();
}

export function formatDateTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return new Intl.DateTimeFormat('en-NG', { dateStyle: 'medium', timeStyle: 'short' }).format(date);
}
