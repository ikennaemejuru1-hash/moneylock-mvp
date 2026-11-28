import {
  DISPUTE_CATEGORIES,
  DISPUTE_CATEGORY_LABELS,
  DISPUTE_STATUSES,
  DISPUTE_STATUS_LABELS,
  disputeCategorySchema,
  disputeStatusSchema,
  type DisputeCategory,
  type DisputeStatus,
} from '@moneylock/shared';
import { useInfiniteQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Link } from 'react-router';
import { Money } from '../components/Money';
import { Button } from '../components/ui/Button';
import { SelectField } from '../components/ui/Field';
import { adminApi } from '../features/admin/api';
import { DisputeStatusBadge } from '../features/disputes/DisputeParts';
import { formatDateTime } from '../features/transactions/labels';
import { useAccessToken } from '../features/transactions/useAccessToken';
import { EmptyState } from '../components/feedback/EmptyState';
import { SkeletonList } from '../components/feedback/Skeleton';

export function AdminDisputesPage() {
  const accessToken = useAccessToken();
  const [status, setStatus] = useState<DisputeStatus | ''>('');
  const [category, setCategory] = useState<DisputeCategory | ''>('');

  const list = useInfiniteQuery({
    queryKey: ['admin-disputes', status, category],
    queryFn: ({ pageParam }) =>
      adminApi.list(accessToken, {
        status: status || undefined,
        category: category || undefined,
        cursor: pageParam,
      }),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => last.nextCursor ?? undefined,
  });
  const items = list.data?.pages.flatMap((p) => p.items) ?? [];

  return (
    <section className="mx-auto max-w-6xl px-4 py-10">
      <h1 className="text-3xl font-bold text-ink-950">Disputes</h1>
      <p className="mt-1 text-sm text-ink-500">
        Oldest first, so the longest waiting case is on top.
      </p>

      <div className="mt-6 grid gap-4 sm:max-w-xl sm:grid-cols-2">
        <SelectField
          label="Status"
          name="status"
          value={status}
          onChange={(e) => {
            setStatus(e.target.value ? disputeStatusSchema.parse(e.target.value) : '');
          }}
        >
          <option value="">All statuses</option>
          {DISPUTE_STATUSES.map((s) => (
            <option key={s} value={s}>
              {DISPUTE_STATUS_LABELS[s]}
            </option>
          ))}
        </SelectField>
        <SelectField
          label="Reason"
          name="category"
          value={category}
          onChange={(e) => {
            setCategory(e.target.value ? disputeCategorySchema.parse(e.target.value) : '');
          }}
        >
          <option value="">All reasons</option>
          {DISPUTE_CATEGORIES.map((c) => (
            <option key={c} value={c}>
              {DISPUTE_CATEGORY_LABELS[c]}
            </option>
          ))}
        </SelectField>
      </div>

      <div className="mt-6">
        {list.isPending ? (
          <SkeletonList label="Loading disputes…" />
        ) : list.isError ? (
          <p role="alert" className="text-danger-700">
            We could not load the disputes. Please try again.
          </p>
        ) : items.length === 0 ? (
          <EmptyState title="No disputes match these filters.">
            Try a different status or category.
          </EmptyState>
        ) : (
          <ul className="space-y-3">
            {items.map((d) => (
              <li key={d.id}>
                <Link
                  to={`/admin/disputes/${d.id}`}
                  className="flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-white p-4 shadow-card ring-1 ring-ink-100 hover:ring-brand-300"
                >
                  <span>
                    <span className="block font-semibold text-ink-950">
                      {d.reference}: {d.title}
                    </span>
                    <span className="block text-sm text-ink-500">
                      {DISPUTE_CATEGORY_LABELS[d.category]} · raised by the{' '}
                      {d.raisedByRole === 'SELLER' ? 'seller' : 'buyer'} ·{' '}
                      {formatDateTime(d.createdAt)}
                    </span>
                  </span>
                  <span className="flex items-center gap-3">
                    <Money kobo={d.amountKobo} className="font-semibold text-ink-950" />
                    <DisputeStatusBadge status={d.status} />
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        )}
        {list.hasNextPage ? (
          <Button
            className="mt-4"
            variant="secondary"
            disabled={list.isFetchingNextPage}
            onClick={() => void list.fetchNextPage()}
          >
            {list.isFetchingNextPage ? 'Loading…' : 'Load more'}
          </Button>
        ) : null}
      </div>
    </section>
  );
}
