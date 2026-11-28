import { formatKobo } from '@moneylock/shared';

/** Integer kobo in, "₦1,234.56" out, with tabular figures so columns line up. */
export function Money({ kobo, className = '' }: { kobo: number; className?: string }) {
  return <span className={`tabular-nums ${className}`}>{formatKobo(kobo)}</span>;
}
