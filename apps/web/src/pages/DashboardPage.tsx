import {
  TXN_STATUSES,
  STATUS_LABELS,
  meResponseSchema,
  txnStatusSchema,
  type PartyRole,
  type TxnStatus,
} from '@moneylock/shared';
import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Link, useLocation } from 'react-router';
import { useAuth } from '../auth/authContext';
import { Money } from '../components/Money';
import { StatusBadge } from '../components/StatusBadge';
import { Button } from '../components/ui/Button';
import { buttonClasses } from '../components/ui/buttonClasses';
import { transactionsApi } from '../features/transactions/api';
import { formatDateTime } from '../features/transactions/labels';
import { apiRequest } from '../lib/apiClient';
import { EmptyState } from '../components/feedback/EmptyState';
import { SkeletonList } from '../components/feedback/Skeleton';

const TABS: { role: PartyRole; label: string; path: string }[] = [
  { role: 'BUYER', label: 'Buying', path: '/app/buying' },
  { role: 'SELLER', label: 'Selling', path: '/app/selling' },
];

export function DashboardPage() {
  const { session } = useAuth();
  const location = useLocation();
  const accessToken = session?.accessToken;
  const role: PartyRole = location.pathname === '/app/selling' ? 'SELLER' : 'BUYER';
  const [status, setStatus] = useState<TxnStatus | ''>('');

  const me = useQuery({
    queryKey: ['me', session?.userId],
    queryFn: () =>
      apiRequest('/me', { schema: meResponseSchema, ...(accessToken ? { accessToken } : {}) }),
    enabled: Boolean(accessToken),
  });

  const list = useInfiniteQuery({
    queryKey: ['transactions', session?.userId, role, status],
    queryFn: ({ pageParam }) =>
      transactionsApi.list(accessToken ?? '', {
        as: role,
        status: status || undefined,
        cursor: pageParam,
      }),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => last.nextCursor ?? undefined,
    enabled: Boolean(accessToken),
  });

  const items = list.data?.pages.flatMap((p) => p.items) ?? [];

  return (
    <section className="mx-auto max-w-6xl px-4 py-10">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-3xl font-bold text-ink-950">Dashboard</h1>
          {me.isPending ? (
            <p role="status" className="mt-1 text-ink-500">
              Loading your profile…
            </p>
          ) : me.isError ? (
            <p role="alert" className="mt-1 text-danger-700">
              We could not load your profile. Please try again.
            </p>
          ) : (
            <p className="mt-1 text-ink-500">Welcome, {me.data.fullName}.</p>
          )}
        </div>
        <div className="flex flex-wrap gap-2">
          {me.data?.role === 'admin' ? (
            <Link to="/admin/disputes" className={buttonClasses('secondary', 'md')}>
              Review disputes
            </Link>
          ) : null}
          <Link to="/app/transactions/new" className={buttonClasses('accent', 'md')}>
            New transaction
          </Link>
        </div>
      </div>

      <div className="mt-8 flex flex-wrap items-center justify-between gap-3">
        <nav aria-label="Dashboard views" className="flex flex-wrap gap-2">
          {TABS.map((tab) => (
            <Link
              key={tab.role}
              to={tab.path}
              aria-current={tab.role === role ? 'page' : undefined}
              className={
                tab.role === role
                  ? buttonClasses('primary', 'md')
                  : buttonClasses('secondary', 'md')
              }
            >
              {tab.label}
            </Link>
          ))}
        </nav>
        <div>
          <label htmlFor="status-filter" className="mr-2 text-sm text-ink-500">
            Status
          </label>
          <select
            id="status-filter"
            value={status}
            onChange={(e) => {
              const parsed = txnStatusSchema.safeParse(e.target.value);
              setStatus(parsed.success ? parsed.data : '');
            }}
            className="h-10 rounded-xl border border-ink-300 bg-white px-3 text-sm"
          >
            <option value="">All</option>
            {TXN_STATUSES.map((s) => (
              <option key={s} value={s}>
                {STATUS_LABELS[s]}
              </option>
            ))}
          </select>
        </div>
      </div>

      <div className="mt-4">
        {list.isPending ? (
          <SkeletonList label="Loading transactions…" />
        ) : list.isError ? (
          <p role="alert" className="text-danger-700">
            We could not load your transactions. Please try again.
          </p>
        ) : items.length === 0 ? (
          <EmptyState
            title={
              status
                ? 'No transactions with this status.'
                : role === 'BUYER'
                  ? 'You are not buying anything yet.'
                  : 'You are not selling anything yet.'
            }
            action={
              <Link to="/app/transactions/new" className={buttonClasses('accent', 'md')}>
                New transaction
              </Link>
            }
          >
            Create a transaction and share the link with the other party.
          </EmptyState>
        ) : (
          <ul className="space-y-3">
            {items.map((t) => (
              <li key={t.id}>
                <Link
                  to={`/app/transactions/${t.id}`}
                  className="block rounded-2xl bg-white p-4 shadow-card ring-1 ring-ink-100 hover:ring-ink-300"
                >
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <p className="font-semibold text-ink-950">{t.title}</p>
                      <p className="text-sm text-ink-500">
                        {t.counterpartyName
                          ? `With ${t.counterpartyName}`
                          : 'Waiting for the other party'}
                        {' · '}
                        {t.reference}
                      </p>
                    </div>
                    <Money kobo={t.amountKobo} className="text-lg font-semibold text-ink-950" />
                  </div>
                  <div className="mt-3 flex flex-wrap items-center gap-2">
                    <StatusBadge status={t.status} />
                    {t.actionNeeded ? (
                      <span className="rounded-full bg-attention-100 px-2.5 py-0.5 text-xs font-semibold text-attention-700">
                        {t.actionNeeded}
                      </span>
                    ) : null}
                    <span className="text-xs text-ink-500">
                      Updated {formatDateTime(t.updatedAt)}
                    </span>
                  </div>
                </Link>
              </li>
            ))}
          </ul>
        )}
        {list.hasNextPage ? (
          <Button
            variant="secondary"
            className="mt-4"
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
