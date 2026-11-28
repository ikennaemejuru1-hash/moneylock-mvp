import { OTP_MAX_ATTEMPTS, type TransactionDetail } from '@moneylock/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent, type ReactNode } from 'react';
import { Button } from '../../components/ui/Button';
import { TextField } from '../../components/ui/TextField';
import { ApiError } from '../../lib/apiClient';
import { transactionsApi } from '../transactions/api';
import { formatDateTime } from '../transactions/labels';
import { useToast } from '../../components/feedback/toastContext';

function errorMessage(error: unknown): string {
  return error instanceof ApiError ? error.message : 'Something went wrong. Please try again.';
}

export function Card({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section
      aria-label={title}
      className="rounded-2xl bg-white p-5 shadow-card ring-1 ring-ink-100"
    >
      <h2 className="text-lg font-semibold text-ink-950">{title}</h2>
      <div className="mt-3 space-y-3">{children}</div>
    </section>
  );
}

interface CardProps {
  txn: TransactionDetail;
  accessToken: string;
  onUpdated: (updated: TransactionDetail) => void;
}

/** Buyer, while DISPATCHED: shows the handover code. Never cached in the browser. */
export function BuyerCodeCard({ txn, accessToken, onUpdated }: CardProps) {
  const queryClient = useQueryClient();
  const [error, setError] = useState<string | null>(null);
  const otpKey = ['otp', txn.id];
  const otp = useQuery({
    queryKey: otpKey,
    queryFn: () => transactionsApi.getOtp(accessToken, txn.id),
    gcTime: 0,
    staleTime: 0,
    refetchOnWindowFocus: false,
  });
  const toast = useToast();
  const reissue = useMutation({
    mutationFn: () => transactionsApi.reissueOtp(accessToken, txn.id),
    onSuccess: (updated) => {
      setError(null);
      toast.show('A new delivery code was issued.', 'info');
      onUpdated(updated);
      void queryClient.invalidateQueries({ queryKey: otpKey });
    },
    onError: (e) => {
      setError(errorMessage(e));
    },
  });

  const data = otp.data;
  return (
    <Card title="Your delivery code">
      <p className="text-sm text-ink-700">
        The seller has dispatched your order
        {txn.carrier ? ` with ${txn.carrier}` : ''}
        {txn.trackingRef ? ` (tracking ${txn.trackingRef})` : ''}. When the product is handed to
        you, read this code to the seller or courier. Do not share it before then.
      </p>
      {otp.isPending ? <p role="status">Loading your code…</p> : null}
      {otp.isError ? (
        <p role="alert" className="text-sm text-danger-700">
          {errorMessage(otp.error)}
        </p>
      ) : null}
      {data ? (
        <div>
          <p
            aria-label="Delivery code"
            className="inline-block rounded-xl bg-ink-50 px-5 py-3 font-mono text-3xl font-bold tracking-[0.4em] text-ink-950"
          >
            {data.code}
          </p>
          <p className="mt-2 text-sm text-ink-500">
            Valid until {formatDateTime(data.expiresAt)}. {data.attemptsRemaining} of{' '}
            {OTP_MAX_ATTEMPTS} attempts left.
          </p>
          {data.locked ? (
            <p role="alert" className="mt-2 text-sm text-danger-700">
              This code is locked after too many wrong attempts. Issue a new code to continue.
            </p>
          ) : null}
          {data.expired ? (
            <p role="alert" className="mt-2 text-sm text-danger-700">
              This code has expired. Issue a new code to continue.
            </p>
          ) : null}
        </div>
      ) : null}
      <p className="text-sm text-ink-700">
        The code only confirms the product was handed over. It does not release any payment. You
        will inspect the product first.
      </p>
      {error ? (
        <p role="alert" className="text-sm text-danger-700">
          {error}
        </p>
      ) : null}
      <Button
        variant="secondary"
        disabled={reissue.isPending}
        onClick={() => {
          reissue.mutate();
        }}
      >
        {reissue.isPending ? 'Issuing…' : 'Issue a new code'}
      </Button>
    </Card>
  );
}

/** Seller, while DISPATCHED: enter the buyer's code, or hand a courier a link that can do so. */
export function SellerCodeCard({ txn, accessToken, onUpdated }: CardProps) {
  const [otp, setOtp] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [linkError, setLinkError] = useState<string | null>(null);
  const [issued, setIssued] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const toast = useToast();

  const verify = useMutation({
    mutationFn: () => transactionsApi.verifyOtp(accessToken, txn.id, otp.trim()),
    onSuccess: (updated) => {
      setError(null);
      setOtp('');
      toast.show('Delivery code confirmed.');
      onUpdated(updated);
    },
    onError: (e) => {
      setOtp('');
      setError(errorMessage(e));
    },
  });
  const issue = useMutation({
    mutationFn: () => transactionsApi.issueCourierLink(accessToken, txn.id),
    onSuccess: async (link) => {
      setLinkError(null);
      setCopied(false);
      setIssued(`${window.location.origin}/d/${link.token}`);
      onUpdated(await transactionsApi.get(accessToken, txn.id));
    },
    onError: (e) => {
      setLinkError(errorMessage(e));
    },
  });
  const revoke = useMutation({
    mutationFn: () => transactionsApi.revokeCourierLink(accessToken, txn.id),
    onSuccess: (updated) => {
      setLinkError(null);
      setIssued(null);
      onUpdated(updated);
    },
    onError: (e) => {
      setLinkError(errorMessage(e));
    },
  });

  function submit(event: FormEvent) {
    event.preventDefault();
    if (!/^\d{6}$/.test(otp.trim())) {
      setError('Enter the 6-digit code.');
      return;
    }
    verify.mutate();
  }

  async function copy(url: string) {
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      toast.show('Courier link copied.');
    } catch {
      setCopied(false);
      toast.show('Could not copy the link. Select it and copy manually.', 'error');
    }
  }

  const code = txn.deliveryCode;
  return (
    <>
      <Card title="Confirm delivery">
        <p className="text-sm text-ink-700">
          Dispatched
          {txn.carrier ? ` with ${txn.carrier}` : ''}
          {txn.trackingRef ? ` (tracking ${txn.trackingRef})` : ''}. When the buyer receives the
          product, ask them for their 6-digit delivery code and enter it here.
        </p>
        {code?.locked ? (
          <p role="alert" className="text-sm text-danger-700">
            The code is locked after too many wrong attempts. Ask the buyer to issue a new code.
          </p>
        ) : null}
        {code?.expired ? (
          <p role="alert" className="text-sm text-danger-700">
            The code has expired. Ask the buyer to issue a new code.
          </p>
        ) : null}
        <form onSubmit={submit} className="space-y-3" noValidate>
          <TextField
            label="Delivery code"
            name="otp"
            inputMode="numeric"
            autoComplete="off"
            maxLength={6}
            value={otp}
            onChange={(e) => {
              setOtp(e.target.value.replace(/\D/g, ''));
            }}
            error={error ?? undefined}
          />
          {code ? (
            <p className="text-sm text-ink-500">
              {code.attemptsRemaining} of {OTP_MAX_ATTEMPTS} attempts left.
            </p>
          ) : null}
          <Button type="submit" variant="accent" size="lg" disabled={verify.isPending}>
            {verify.isPending ? 'Checking…' : 'Confirm delivery'}
          </Button>
        </form>
      </Card>

      <Card title="Courier link">
        <p className="text-sm text-ink-700">
          Using a courier? Create a link that lets them enter the code without an account. It shows
          only the item name and the buyer&apos;s first name.
        </p>
        {issued ? (
          <div>
            <label htmlFor="courier-link" className="block text-sm font-medium text-ink-800">
              Courier link (shown once)
            </label>
            <div className="mt-1 flex gap-2">
              <input
                id="courier-link"
                readOnly
                value={issued}
                onFocus={(e) => {
                  e.currentTarget.select();
                }}
                className="h-10 min-w-0 flex-1 rounded-xl border border-ink-300 bg-ink-50 px-3 text-sm"
              />
              <Button
                variant="secondary"
                onClick={() => {
                  void copy(issued);
                }}
              >
                {copied ? 'Copied' : 'Copy link'}
              </Button>
            </div>
          </div>
        ) : null}
        {txn.courierLink ? (
          <p className="text-sm text-ink-500">
            A courier link is active until {formatDateTime(txn.courierLink.expiresAt)}. Creating a
            new link cancels the old one.
          </p>
        ) : null}
        {linkError ? (
          <p role="alert" className="text-sm text-danger-700">
            {linkError}
          </p>
        ) : null}
        <div className="flex flex-wrap gap-3">
          <Button
            variant="secondary"
            disabled={issue.isPending}
            onClick={() => {
              issue.mutate();
            }}
          >
            {txn.courierLink ? 'Create a new courier link' : 'Create courier link'}
          </Button>
          {txn.courierLink ? (
            <Button
              variant="ghost"
              disabled={revoke.isPending}
              onClick={() => {
                revoke.mutate();
              }}
            >
              Revoke link
            </Button>
          ) : null}
        </div>
      </Card>
    </>
  );
}
