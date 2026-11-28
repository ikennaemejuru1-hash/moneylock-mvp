import {
  DELIVERY_METHOD_LABELS,
  SIMULATION_NOTICE,
  allowedActions,
  canRaiseDispute,
  type PaymentOutcome,
  type TransactionDetail,
} from '@moneylock/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { Link, useParams } from 'react-router';
import { Money } from '../components/Money';
import { Stepper } from '../components/Stepper';
import { StatusBadge } from '../components/StatusBadge';
import { Timeline } from '../components/Timeline';
import { Button } from '../components/ui/Button';
import { InputField } from '../components/ui/Field';
import {
  AwaitingInspectionCard,
  FinalAcceptanceCard,
  InspectionCard,
  ReceiptCard,
} from '../features/completion/CompletionCards';
import { DisputeBanner, DisputeStatusBadge } from '../features/disputes/DisputeParts';
import { RaiseDispute } from '../features/disputes/RaiseDispute';
import { BuyerCodeCard, Card, SellerCodeCard } from '../features/delivery/DeliveryCards';
import { transactionsApi } from '../features/transactions/api';
import { formatDateTime } from '../features/transactions/labels';
import { useAccessToken } from '../features/transactions/useAccessToken';
import { useIdempotencyKey } from '../features/transactions/useIdempotencyKey';
import { ApiError } from '../lib/apiClient';
import { NotFoundPage } from './NotFoundPage';
import { useToast } from '../components/feedback/toastContext';
import { SkeletonPage } from '../components/feedback/Skeleton';

function errorMessage(error: unknown): string {
  return error instanceof ApiError ? error.message : 'Something went wrong. Please try again.';
}

function ShareLinkCard({ token }: { token: string }) {
  const [copied, setCopied] = useState(false);
  const toast = useToast();
  const url = `${window.location.origin}/t/${token}`;
  async function copy() {
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      toast.show('Share link copied.');
    } catch {
      setCopied(false);
      toast.show('Could not copy the link. Select it and copy manually.', 'error');
    }
  }
  return (
    <div>
      <label htmlFor="share-link" className="block text-sm font-medium text-ink-800">
        Share link
      </label>
      <div className="mt-1 flex gap-2">
        <input
          id="share-link"
          readOnly
          value={url}
          onFocus={(e) => {
            e.currentTarget.select();
          }}
          className="h-10 min-w-0 flex-1 rounded-xl border border-ink-300 bg-ink-50 px-3 text-sm"
        />
        <Button variant="secondary" onClick={() => void copy()}>
          {copied ? 'Copied' : 'Copy link'}
        </Button>
      </div>
    </div>
  );
}

export function TransactionPage() {
  const { id = '' } = useParams();
  const accessToken = useAccessToken();
  const queryClient = useQueryClient();
  const payKey = useIdempotencyKey();
  const toast = useToast();
  const [outcome, setOutcome] = useState<PaymentOutcome>('SUCCESS');
  const [actionError, setActionError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [carrier, setCarrier] = useState('');
  const [trackingRef, setTrackingRef] = useState('');
  const [confirmCancel, setConfirmCancel] = useState(false);

  const queryKey = ['transaction', id];
  const txn = useQuery({
    queryKey,
    queryFn: () => transactionsApi.get(accessToken, id),
    retry: (count, error) => !(error instanceof ApiError && error.status === 404) && count < 2,
  });

  const onUpdated = (updated: TransactionDetail) => {
    queryClient.setQueryData(queryKey, updated);
    void queryClient.invalidateQueries({ queryKey: ['transactions'] });
  };

  const pay = useMutation({
    mutationFn: () => transactionsApi.pay(accessToken, id, outcome, payKey.key()),
    onSuccess: (updated) => {
      payKey.renew();
      setActionError(null);
      setNotice(
        updated.status === 'PAYMENT_SECURED'
          ? null
          : 'The simulated payment failed. Nothing was charged. You can try again.',
      );
      if (updated.status === 'PAYMENT_SECURED') toast.show('Simulated payment secured.');
      else toast.show('Payment failed. Nothing was charged.', 'error');
      onUpdated(updated);
    },
    onError: (e) => {
      setNotice(null);
      setActionError(errorMessage(e));
      toast.show(errorMessage(e), 'error');
    },
  });

  const dispatch = useMutation({
    mutationFn: () =>
      transactionsApi.dispatch(accessToken, id, {
        ...(carrier.trim() ? { carrier: carrier.trim() } : {}),
        ...(trackingRef.trim() ? { trackingRef: trackingRef.trim() } : {}),
      }),
    onSuccess: (updated) => {
      setActionError(null);
      toast.show('Order marked as dispatched.');
      onUpdated(updated);
    },
    onError: (e) => {
      setActionError(errorMessage(e));
    },
  });

  const cancel = useMutation({
    mutationFn: () => transactionsApi.cancel(accessToken, id),
    onSuccess: (updated) => {
      setActionError(null);
      setConfirmCancel(false);
      toast.show('Transaction cancelled.', 'info');
      onUpdated(updated);
    },
    onError: (e) => {
      setActionError(errorMessage(e));
    },
  });

  if (txn.isPending) {
    return <SkeletonPage label="Loading transaction…" />;
  }
  if (txn.isError) {
    if (txn.error instanceof ApiError && txn.error.status === 404) return <NotFoundPage />;
    return (
      <p role="alert" className="px-4 py-16 text-center text-danger-700">
        We could not load this transaction. Please try again.
      </p>
    );
  }

  const t = txn.data;
  const allowed = allowedActions(
    t.status,
    { role: t.myRole, isCreator: t.isCreator },
    { inspection: t.inspectionResult },
  );
  const canFinalAccept = allowed.includes('FINAL_ACCEPT');
  const canPay = allowed.includes('PAY_SUCCESS');
  const canDispatch = allowed.includes('DISPATCH');
  const canCancel = allowed.includes('CANCEL');
  // The inspection card carries its own button once the buyer has said there is a problem.
  const showRaise =
    canRaiseDispute(t.status, t.myRole) &&
    !(
      t.status === 'DELIVERED' &&
      t.myRole === 'BUYER' &&
      t.inspectionResult === 'PROBLEM_REPORTED'
    );
  const counterparty = t.myRole === 'BUYER' ? t.sellerName : t.buyerName;

  function onDispatch(event: FormEvent) {
    event.preventDefault();
    dispatch.mutate();
  }

  let nextAction: React.ReactNode;
  if (canPay) {
    nextAction = (
      <Card title="Make a simulated payment">
        <p className="text-sm text-ink-700">{SIMULATION_NOTICE}</p>
        <p className="text-sm text-ink-700">
          This step only records a simulated payment of <Money kobo={t.amountKobo} /> for this
          transaction. We never ask for card or bank details.
        </p>
        <fieldset>
          <legend className="text-sm font-medium text-ink-800">Simulated result</legend>
          <div className="mt-2 flex flex-wrap gap-4">
            <label className="flex items-center gap-2 text-sm">
              <input
                type="radio"
                name="outcome"
                checked={outcome === 'SUCCESS'}
                onChange={() => {
                  setOutcome('SUCCESS');
                }}
                className="accent-brand-600"
              />
              Payment succeeds
            </label>
            <label className="flex items-center gap-2 text-sm">
              <input
                type="radio"
                name="outcome"
                checked={outcome === 'FAILURE'}
                onChange={() => {
                  setOutcome('FAILURE');
                }}
                className="accent-brand-600"
              />
              Payment fails (to test the failure path)
            </label>
          </div>
        </fieldset>
        <Button
          variant="accent"
          size="lg"
          disabled={pay.isPending}
          onClick={() => {
            pay.mutate();
          }}
        >
          {pay.isPending ? 'Processing…' : 'Make simulated payment'}
        </Button>
      </Card>
    );
  } else if (canDispatch) {
    nextAction = (
      <Card title="Mark as dispatched">
        <p className="text-sm text-ink-700">
          The buyer's simulated payment is secured. Dispatch the order, then record it here.
        </p>
        <form onSubmit={onDispatch} className="space-y-3">
          <InputField
            label="Carrier (optional)"
            name="carrier"
            maxLength={80}
            value={carrier}
            onChange={(e) => {
              setCarrier(e.target.value);
            }}
          />
          <InputField
            label="Tracking reference (optional)"
            name="trackingRef"
            maxLength={80}
            value={trackingRef}
            onChange={(e) => {
              setTrackingRef(e.target.value);
            }}
          />
          <Button type="submit" variant="accent" size="lg" disabled={dispatch.isPending}>
            {dispatch.isPending ? 'Saving…' : 'Mark dispatched'}
          </Button>
        </form>
      </Card>
    );
  } else if (t.status === 'PENDING_ACCEPTANCE') {
    nextAction = (
      <Card title="Waiting for the other party">
        <p className="text-sm text-ink-700">
          Send the share link to the {t.creatorRole === 'SELLER' ? 'buyer' : 'seller'}. The deal
          starts once they review and accept these terms.
        </p>
        {t.shareToken ? <ShareLinkCard token={t.shareToken} /> : null}
      </Card>
    );
  } else if (t.status === 'ACCEPTED') {
    nextAction = (
      <Card title="Waiting for payment">
        <p className="text-sm text-ink-700">
          {counterparty ?? 'The buyer'} needs to make the simulated payment before you dispatch.
        </p>
      </Card>
    );
  } else if (t.status === 'PAYMENT_SECURED') {
    nextAction = (
      <Card title="Payment secured (simulated)">
        <p className="text-sm text-ink-700">
          Your simulated payment is recorded. Waiting for {counterparty ?? 'the seller'} to
          dispatch.
        </p>
      </Card>
    );
  } else if (t.status === 'DISPATCHED') {
    nextAction =
      t.myRole === 'BUYER' ? (
        <BuyerCodeCard txn={t} accessToken={accessToken} onUpdated={onUpdated} />
      ) : (
        <SellerCodeCard txn={t} accessToken={accessToken} onUpdated={onUpdated} />
      );
  } else if (t.status === 'DELIVERED') {
    nextAction =
      t.myRole === 'BUYER' ? (
        <>
          <InspectionCard txn={t} accessToken={accessToken} onUpdated={onUpdated} />
          {canFinalAccept ? (
            <FinalAcceptanceCard txn={t} accessToken={accessToken} onUpdated={onUpdated} />
          ) : null}
        </>
      ) : (
        <AwaitingInspectionCard txn={t} accessToken={accessToken} />
      );
  } else if (t.status === 'DISPUTED') {
    nextAction = (
      <Card title="Dispute in progress">
        <p className="text-sm text-ink-700">
          An administrator is handling this dispute. You can add statements and photos on the
          dispute page.
        </p>
        {t.dispute ? (
          <Link
            to={`/app/disputes/${t.dispute.id}`}
            className="inline-block text-sm font-medium text-brand-700"
          >
            Open dispute {t.dispute.reference} <DisputeStatusBadge status={t.dispute.status} />
          </Link>
        ) : null}
      </Card>
    );
  } else if (t.status === 'COMPLETED') {
    nextAction = <ReceiptCard txn={t} accessToken={accessToken} />;
  } else if (t.status === 'CANCELLED') {
    nextAction = (
      <Card title="Cancelled">
        <p className="text-sm text-ink-700">
          This transaction was cancelled. Nothing more can be done.
        </p>
      </Card>
    );
  } else {
    nextAction = null;
  }

  return (
    <section className="mx-auto max-w-4xl space-y-6 px-4 py-10">
      <div>
        <Link
          to={t.myRole === 'SELLER' ? '/app/selling' : '/app/buying'}
          className="text-sm text-brand-700"
        >
          Back to dashboard
        </Link>
        <div className="mt-2 flex flex-wrap items-start justify-between gap-3">
          <div>
            <h1 className="text-2xl font-bold text-ink-950">{t.title}</h1>
            <p className="text-sm text-ink-500">
              {t.reference} · You are the {t.myRole === 'BUYER' ? 'buyer' : 'seller'}
            </p>
          </div>
          <div className="text-right">
            <Money kobo={t.amountKobo} className="text-2xl font-bold text-ink-950" />
            <div className="mt-1">
              <StatusBadge status={t.status} />
            </div>
          </div>
        </div>
      </div>

      <Stepper status={t.status} inspected={t.inspectionResult === 'AS_EXPECTED'} />

      {notice ? (
        <p role="status" className="rounded-xl bg-attention-100 p-3 text-sm text-attention-700">
          {notice}
        </p>
      ) : null}
      {actionError ? (
        <p role="alert" className="rounded-xl bg-danger-100 p-3 text-sm text-danger-700">
          {actionError}
        </p>
      ) : null}

      {t.dispute && t.status === 'DISPUTED' ? <DisputeBanner dispute={t.dispute} /> : null}
      {t.dispute?.status === 'RESOLVED' ? (
        <p role="status" className="rounded-xl bg-ink-50 p-3 text-sm text-ink-800">
          Dispute {t.dispute.reference} was resolved.{' '}
          <Link to={`/app/disputes/${t.dispute.id}`} className="font-medium text-brand-700">
            See the decision
          </Link>
        </p>
      ) : null}

      {nextAction}

      {showRaise ? <RaiseDispute txn={t} accessToken={accessToken} /> : null}

      {canCancel ? (
        <div>
          {confirmCancel ? (
            <div className="flex flex-wrap items-center gap-3 rounded-xl bg-white p-3 ring-1 ring-ink-100">
              <p className="text-sm text-ink-800">
                Cancel this transaction? This cannot be undone.
              </p>
              <Button
                variant="primary"
                disabled={cancel.isPending}
                onClick={() => {
                  cancel.mutate();
                }}
              >
                Yes, cancel it
              </Button>
              <Button
                variant="ghost"
                onClick={() => {
                  setConfirmCancel(false);
                }}
              >
                Keep it
              </Button>
            </div>
          ) : (
            <Button
              variant="ghost"
              onClick={() => {
                setConfirmCancel(true);
              }}
            >
              Cancel transaction
            </Button>
          )}
        </div>
      ) : null}

      <div className="grid gap-6 md:grid-cols-2">
        <Card title="Terms">
          <dl className="space-y-2 text-sm">
            <div>
              <dt className="text-ink-500">Description</dt>
              <dd className="whitespace-pre-wrap text-ink-900">
                {t.description || 'No description'}
              </dd>
            </div>
            <div>
              <dt className="text-ink-500">Delivery</dt>
              <dd className="text-ink-900">
                {DELIVERY_METHOD_LABELS[t.deliveryMethod]}, about {t.estDeliveryDays}{' '}
                {t.estDeliveryDays === 1 ? 'day' : 'days'}
              </dd>
            </div>
            {t.deliveryNotes ? (
              <div>
                <dt className="text-ink-500">Delivery notes</dt>
                <dd className="whitespace-pre-wrap text-ink-900">{t.deliveryNotes}</dd>
              </div>
            ) : null}
            <div>
              <dt className="text-ink-500">Buyer</dt>
              <dd className="text-ink-900">{t.buyerName ?? 'Not yet joined'}</dd>
            </div>
            <div>
              <dt className="text-ink-500">Seller</dt>
              <dd className="text-ink-900">{t.sellerName ?? 'Not yet joined'}</dd>
            </div>
            {t.payment ? (
              <div>
                <dt className="text-ink-500">Simulated payment</dt>
                <dd className="text-ink-900">
                  {t.payment.reference}, {t.payment.status.toLowerCase()} (
                  {formatDateTime(t.payment.createdAt)})
                </dd>
              </div>
            ) : null}
          </dl>
        </Card>
        <Card title="Timeline">
          <Timeline events={t.timeline} />
        </Card>
      </div>
    </section>
  );
}
