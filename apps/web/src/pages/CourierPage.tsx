import { useMutation, useQuery } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { useParams } from 'react-router';
import { Button } from '../components/ui/Button';
import { TextField } from '../components/ui/TextField';
import { courierApi } from '../features/transactions/api';
import { ApiError } from '../lib/apiClient';
import { NotFoundPage } from './NotFoundPage';
import { useToast } from '../components/feedback/toastContext';
import { SkeletonPage } from '../components/feedback/Skeleton';

/** Public courier page (design 6). Shows the item name, the buyer's first name and code entry. */
export function CourierPage() {
  const { token = '' } = useParams();
  const [otp, setOtp] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  const view = useQuery({
    queryKey: ['courier', token],
    queryFn: () => courierApi.view(token),
    retry: false,
  });
  const toast = useToast();
  const verify = useMutation({
    mutationFn: () => courierApi.verify(token, otp.trim()),
    onSuccess: () => {
      setError(null);
      setDone(true);
      toast.show('Delivery confirmed.');
    },
    onError: (e) => {
      setOtp('');
      setError(e instanceof ApiError ? e.message : 'Something went wrong. Please try again.');
    },
  });

  if (view.isPending) {
    return <SkeletonPage label="Loading…" />;
  }
  if (view.isError) {
    if (view.error instanceof ApiError && view.error.status === 404) return <NotFoundPage />;
    const expired = view.error instanceof ApiError && view.error.status === 410;
    return (
      <section className="mx-auto max-w-md px-4 py-16 text-center">
        <h1 className="text-xl font-bold text-ink-950">
          {expired ? 'This link is no longer active' : 'We could not load this page'}
        </h1>
        <p role="alert" className="mt-2 text-sm text-ink-700">
          {expired
            ? 'The delivery may already be confirmed, or the seller replaced the link. Ask the seller for a new one.'
            : 'Please try again.'}
        </p>
      </section>
    );
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    if (!/^\d{6}$/.test(otp.trim())) {
      setError('Enter the 6-digit code.');
      return;
    }
    verify.mutate();
  }

  return (
    <section className="mx-auto max-w-md space-y-4 px-4 py-12">
      <h1 className="text-2xl font-bold text-ink-950">Confirm delivery</h1>
      <dl className="space-y-2 rounded-2xl bg-white p-5 text-sm shadow-card ring-1 ring-ink-100">
        <div>
          <dt className="text-ink-500">Item</dt>
          <dd className="text-ink-900">{view.data.title}</dd>
        </div>
        <div>
          <dt className="text-ink-500">Deliver to</dt>
          <dd className="text-ink-900">{view.data.buyerFirstName}</dd>
        </div>
      </dl>
      {done ? (
        <p role="status" className="rounded-xl bg-brand-50 p-4 text-sm text-ink-900">
          Delivery recorded. Thank you. This link no longer works.
        </p>
      ) : (
        <form onSubmit={submit} className="space-y-3" noValidate>
          <p className="text-sm text-ink-700">
            Ask the buyer for their 6-digit delivery code when you hand over the item.
          </p>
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
          <Button type="submit" variant="accent" size="lg" disabled={verify.isPending}>
            {verify.isPending ? 'Checking…' : 'Confirm delivery'}
          </Button>
        </form>
      )}
    </section>
  );
}
