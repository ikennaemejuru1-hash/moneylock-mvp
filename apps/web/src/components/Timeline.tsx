import type { TimelineEvent } from '@moneylock/shared';
import { formatDateTime, timelineLabel } from '../features/transactions/labels';

export function Timeline({ events }: { events: TimelineEvent[] }) {
  return (
    <ol className="space-y-3">
      {events.map((e, index) => (
        <li key={`${e.action}-${e.createdAt}-${index}`} className="flex gap-3">
          <span aria-hidden="true" className="mt-1.5 size-2 shrink-0 rounded-full bg-brand-500" />
          <div>
            <p className="text-sm font-medium text-ink-900">
              {timelineLabel(e.action)}
              {e.actorPartyRole ? (
                <span className="font-normal text-ink-500">
                  {' '}
                  by the {e.actorPartyRole === 'BUYER' ? 'buyer' : 'seller'}
                </span>
              ) : null}
            </p>
            <p className="text-xs text-ink-500">
              <time dateTime={e.createdAt}>{formatDateTime(e.createdAt)}</time>
            </p>
          </div>
        </li>
      ))}
    </ol>
  );
}
