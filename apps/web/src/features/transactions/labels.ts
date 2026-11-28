/** Plain-language names for audit actions shown on the party timeline. */
const TIMELINE_LABELS: Record<string, string> = {
  TRANSACTION_CREATED: 'Transaction created',
  TRANSACTION_ACCEPTED: 'Terms accepted',
  TRANSACTION_DECLINED: 'Someone declined the link',
  TRANSACTION_CANCELLED: 'Transaction cancelled',
  PAYMENT_ATTEMPT_FAILED: 'Simulated payment attempt failed',
  PAYMENT_SECURED: 'Simulated payment secured',
  DISPATCHED: 'Marked as dispatched',
};

export function timelineLabel(action: string): string {
  return TIMELINE_LABELS[action] ?? action.replaceAll('_', ' ').toLowerCase();
}

export function formatDateTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return new Intl.DateTimeFormat('en-NG', { dateStyle: 'medium', timeStyle: 'short' }).format(date);
}
