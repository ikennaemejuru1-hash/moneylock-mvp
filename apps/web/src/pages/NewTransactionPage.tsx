import {
  DELIVERY_METHODS,
  DELIVERY_METHOD_LABELS,
  MAX_AMOUNT_KOBO,
  MIN_AMOUNT_KOBO,
  createTransactionBodySchema,
  formatKobo,
  parseNairaToKobo,
  partyRoleSchema,
} from '@moneylock/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router';
import { Button } from '../components/ui/Button';
import { InputField, SelectField, TextAreaField } from '../components/ui/Field';
import { transactionsApi } from '../features/transactions/api';
import { useAccessToken } from '../features/transactions/useAccessToken';
import { useIdempotencyKey } from '../features/transactions/useIdempotencyKey';
import { ApiError } from '../lib/apiClient';

type Errors = Record<string, string>;

export function NewTransactionPage() {
  const accessToken = useAccessToken();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const idempotency = useIdempotencyKey();
  const [errors, setErrors] = useState<Errors>({});
  const [formError, setFormError] = useState<string | null>(null);

  const create = useMutation({
    mutationFn: (body: Parameters<typeof transactionsApi.create>[1]) =>
      transactionsApi.create(accessToken, body, idempotency.key()),
    onSuccess: async (created) => {
      idempotency.renew();
      await queryClient.invalidateQueries({ queryKey: ['transactions'] });
      void navigate(`/app/transactions/${created.id}`);
    },
    onError: (error) => {
      if (error instanceof ApiError && error.fields) {
        const next: Errors = {};
        for (const [key, messages] of Object.entries(error.fields)) next[key] = messages[0] ?? '';
        setErrors(next);
        setFormError('Please fix the highlighted fields.');
      } else {
        setFormError(
          error instanceof ApiError ? error.message : 'Something went wrong. Please try again.',
        );
      }
    },
  });

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setFormError(null);
    const form = new FormData(event.currentTarget);
    const next: Errors = {};

    const priceText = String(form.get('price') ?? '');
    const kobo = parseNairaToKobo(priceText);
    if (kobo === null) next.amountKobo = 'Enter an amount in naira, for example 25,000 or 1500.50';
    else if (kobo < MIN_AMOUNT_KOBO || kobo > MAX_AMOUNT_KOBO) {
      next.amountKobo = `The price must be between ${formatKobo(MIN_AMOUNT_KOBO)} and ${formatKobo(MAX_AMOUNT_KOBO)}`;
    }

    const notes = String(form.get('deliveryNotes') ?? '').trim();
    const parsed = createTransactionBodySchema.safeParse({
      creatorRole: form.get('creatorRole'),
      title: form.get('title'),
      description: form.get('description'),
      amountKobo: kobo ?? 0,
      deliveryMethod: form.get('deliveryMethod'),
      ...(notes ? { deliveryNotes: notes } : {}),
      estDeliveryDays: Number(form.get('estDeliveryDays')),
    });
    if (!parsed.success) {
      for (const issue of parsed.error.issues) {
        const key = String(issue.path[0] ?? '');
        if (key && key !== 'amountKobo') next[key] ??= issue.message;
      }
    }
    setErrors(next);
    if (Object.keys(next).length > 0 || !parsed.success) return;
    create.mutate(parsed.data);
  }

  return (
    <section className="mx-auto max-w-2xl px-4 py-10">
      <h1 className="text-2xl font-bold text-ink-950">New transaction</h1>
      <p className="mt-1 text-ink-500">
        Set out the deal. The other party reviews these terms and must accept them before any
        simulated payment.
      </p>

      <form onSubmit={onSubmit} noValidate className="mt-6 space-y-5">
        <fieldset>
          <legend className="text-sm font-medium text-ink-800">Your role in this deal</legend>
          <div className="mt-2 grid gap-3 sm:grid-cols-2">
            {partyRoleSchema.options.map((role) => (
              <label
                key={role}
                className="flex cursor-pointer items-center gap-3 rounded-xl border border-ink-300 bg-white p-3 has-[:checked]:border-brand-600 has-[:checked]:ring-2 has-[:checked]:ring-brand-100"
              >
                <input
                  type="radio"
                  name="creatorRole"
                  value={role}
                  defaultChecked={role === 'SELLER'}
                  className="size-4 accent-brand-600"
                />
                <span className="text-sm font-medium text-ink-900">
                  {role === 'SELLER' ? "I'm selling" : "I'm buying"}
                </span>
              </label>
            ))}
          </div>
          {errors.creatorRole ? (
            <p className="mt-1 text-sm text-danger-700">{errors.creatorRole}</p>
          ) : null}
        </fieldset>

        <InputField label="Title" name="title" maxLength={120} error={errors.title} />
        <TextAreaField
          label="Description"
          name="description"
          rows={4}
          maxLength={2000}
          hint="Describe the item or service and its condition."
          error={errors.description}
        />
        <InputField
          label="Price (NGN)"
          name="price"
          inputMode="decimal"
          autoComplete="off"
          placeholder="25,000"
          hint="Between ₦100 and ₦10,000,000."
          error={errors.amountKobo}
        />
        <SelectField
          label="Delivery method"
          name="deliveryMethod"
          defaultValue="COURIER"
          error={errors.deliveryMethod}
        >
          {DELIVERY_METHODS.map((m) => (
            <option key={m} value={m}>
              {DELIVERY_METHOD_LABELS[m]}
            </option>
          ))}
        </SelectField>
        <TextAreaField
          label="Delivery notes (optional)"
          name="deliveryNotes"
          rows={2}
          maxLength={500}
          error={errors.deliveryNotes}
        />
        <InputField
          label="Estimated delivery time (days)"
          name="estDeliveryDays"
          type="number"
          min={1}
          max={60}
          defaultValue={3}
          error={errors.estDeliveryDays}
        />

        {formError ? (
          <p role="alert" className="text-sm text-danger-700">
            {formError}
          </p>
        ) : null}
        <Button type="submit" size="lg" className="w-full" disabled={create.isPending}>
          {create.isPending ? 'Creating…' : 'Create transaction'}
        </Button>
      </form>
    </section>
  );
}
