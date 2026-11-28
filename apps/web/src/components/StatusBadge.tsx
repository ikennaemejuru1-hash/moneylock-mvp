import { STATUS_LABELS, type TxnStatus } from '@moneylock/shared';

const TONES: Record<TxnStatus, string> = {
  PENDING_ACCEPTANCE: 'bg-ink-100 text-ink-800',
  ACCEPTED: 'bg-attention-100 text-attention-700',
  PAYMENT_SECURED: 'bg-brand-100 text-brand-700',
  DISPATCHED: 'bg-brand-100 text-brand-700',
  DELIVERED: 'bg-brand-100 text-brand-700',
  DISPUTED: 'bg-danger-100 text-danger-700',
  COMPLETED: 'bg-brand-100 text-brand-700',
  REFUNDED: 'bg-ink-100 text-ink-800',
  CANCELLED: 'bg-ink-100 text-ink-800',
};

export function StatusBadge({ status }: { status: TxnStatus }) {
  return (
    <span
      className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-semibold ${TONES[status]}`}
    >
      {STATUS_LABELS[status]}
    </span>
  );
}
