import { DELIVERY_METHOD_LABELS, type SharePreview } from '@moneylock/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router';
import { useAuth } from '../auth/authContext';
import { Money } from '../components/Money';
import { StatusBadge } from '../components/StatusBadge';
import { Button } from '../components/ui/Button';
import { buttonClasses } from '../components/ui/buttonClasses';
import { transactionsApi } from '../features/transactions/api';
import { ApiError } from '../lib/apiClient';
import { NotFoundPage } from './NotFoundPage';
import { useToast } from '../components/feedback/toastContext';
import { SkeletonPage } from '../components/feedback/Skeleton';

function errorMessage(error: unknown): string {
  return error instanceof ApiError ? error.message : 'Something went wrong. Please try again.';
}

export function SharePage() {
  const { token = '' } = useParams();
  const { session, loading } = useAuth();
  const location = useLocation();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [terms, setTerms] = useState(false);
  const [termsError, setTermsError] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [declined, setDeclined] = useState(false);

  const preview = useQuery({
    queryKey: ['share', token],
    queryFn: () => transactionsApi.sharePreview(token),
    retry: (count, e) => !(e instanceof ApiError && e.status === 404) && count < 2,
  });

  const accessToken = session?.accessToken ?? '';
  const toast = useToast();
  const accept = useMutation({
    mutationFn: () => transactionsApi.accept(accessToken, token),
    onSuccess: async (txn) => {
      toast.show('Terms accepted. The deal has started.');
      await queryClient.invalidateQueries({ queryKey: ['transactions'] });
      void navigate(`/app/transactions/${txn.id}`);
    },
    onError: (e) => {
      setError(errorMessage(e));
    },
  });
  const decline = useMutation({
    mutationFn: () => transactionsApi.decline(accessToken, token),
    onSuccess: () => {
      setError(null);
      setDeclined(true);
      toast.show('You declined these terms.', 'info');
    },
    onError: (e) => {
      setError(errorMessage(e));
    },
  });

  if (preview.isPending) {
    return <SkeletonPage label="Loading…" />;
  }
  if (preview.isError) {
    if (preview.error instanceof ApiError && preview.error.status === 404) return <NotFoundPage />;
    return (
      <p role="alert" className="px-4 py-16 text-center text-danger-700">
        We could not load this link. Please try again.
      </p>
    );
  }

  const p: SharePreview = preview.data;
  const counterpartRole = p.creatorRole === 'SELLER' ? 'buyer' : 'seller';
  const from = `${location.pathname}${location.search}`;
  const open = p.status === 'PENDING_ACCEPTANCE';

  function onAccept() {
    if (!terms) {
      setTermsError(true);
      return;
    }
    setTermsError(false);
    setError(null);
    accept.mutate();
  }

  return (
    <section className="mx-auto max-w-2xl px-4 py-10">
      <p className="text-sm text-ink-500">
        {p.creatorName} invites you to this deal as the {counterpartRole}.
      </p>
      <div className="mt-3 rounded-2xl bg-white p-6 shadow-card ring-1 ring-ink-100">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <h1 className="text-2xl font-bold text-ink-950">{p.title}</h1>
          <Money kobo={p.amountKobo} className="text-2xl font-bold text-ink-950" />
        </div>
        <div className="mt-2">
          <StatusBadge status={p.status} />
        </div>
        <dl className="mt-4 space-y-3 text-sm">
          <div>
            <dt className="text-ink-500">Description</dt>
            <dd className="whitespace-pre-wrap text-ink-900">
              {p.description || 'No description'}
            </dd>
          </div>
          <div>
            <dt className="text-ink-500">Delivery</dt>
            <dd className="text-ink-900">
              {DELIVERY_METHOD_LABELS[p.deliveryMethod]}, about {p.estDeliveryDays}{' '}
              {p.estDeliveryDays === 1 ? 'day' : 'days'}
            </dd>
          </div>
          {p.deliveryNotes ? (
            <div>
              <dt className="text-ink-500">Delivery notes</dt>
              <dd className="whitespace-pre-wrap text-ink-900">{p.deliveryNotes}</dd>
            </div>
          ) : null}
          <div>
            <dt className="text-ink-500">Created by</dt>
            <dd className="text-ink-900">
              {p.creatorName} (the {p.creatorRole === 'SELLER' ? 'seller' : 'buyer'})
            </dd>
          </div>
        </dl>
      </div>

      {!open ? (
        <p role="status" className="mt-6 text-ink-700">
          This transaction is no longer open for acceptance.
        </p>
      ) : declined ? (
        <p role="status" className="mt-6 text-ink-700">
          You declined this transaction. Nothing was recorded against your account.
        </p>
      ) : loading ? (
        <p role="status" className="mt-6 text-ink-500">
          Checking your session…
        </p>
      ) : !session ? (
        <div className="mt-6 rounded-2xl bg-white p-6 ring-1 ring-ink-100">
          <p className="text-ink-900">Sign in or create an account to review and accept.</p>
          <div className="mt-4 flex flex-wrap gap-3">
            <Link to="/sign-in" state={{ from }} className={buttonClasses('primary', 'lg')}>
              Sign in to accept
            </Link>
            <Link to="/sign-up" state={{ from }} className={buttonClasses('secondary', 'lg')}>
              Create an account
            </Link>
          </div>
        </div>
      ) : (
        <div className="mt-6 space-y-4 rounded-2xl bg-white p-6 ring-1 ring-ink-100">
          <label className="flex items-start gap-3 text-sm text-ink-900">
            <input
              type="checkbox"
              checked={terms}
              onChange={(e) => {
                setTerms(e.target.checked);
              }}
              className="mt-0.5 size-4 accent-brand-600"
            />
            <span>
              I have read the terms above and agree to them. I understand payments on MoneyLock are
              simulated.
            </span>
          </label>
          {termsError ? (
            <p role="alert" className="text-sm text-danger-700">
              Tick the box to confirm you accept the terms.
            </p>
          ) : null}
          {error ? (
            <p role="alert" className="text-sm text-danger-700">
              {error}
            </p>
          ) : null}
          <div className="flex flex-wrap gap-3">
            <Button size="lg" variant="accent" disabled={accept.isPending} onClick={onAccept}>
              {accept.isPending ? 'Accepting…' : 'Accept terms'}
            </Button>
            <Button
              size="lg"
              variant="secondary"
              disabled={decline.isPending}
              onClick={() => {
                decline.mutate();
              }}
            >
              Decline
            </Button>
          </div>
        </div>
      )}
    </section>
  );
}
