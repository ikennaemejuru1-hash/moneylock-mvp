import {
  DISPUTE_CATEGORIES,
  DISPUTE_CATEGORY_LABELS,
  DISPUTE_DESCRIPTION_MAX,
  DISPUTE_DESCRIPTION_MIN,
  raiseDisputeBodySchema,
  type DisputeCategory,
  type TransactionDetail,
} from '@moneylock/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router';
import { Button } from '../../components/ui/Button';
import { SelectField, TextAreaField } from '../../components/ui/Field';
import { Card } from '../delivery/DeliveryCards';
import { useIdempotencyKey } from '../transactions/useIdempotencyKey';
import { disputesApi } from './api';
import { errorMessage } from './format';
import { useToast } from '../../components/feedback/toastContext';

/**
 * The "Raise a Dispute" button and the complaint form. Submitting freezes the transaction and
 * opens the dispute page, where the confirmation and the optional uploads are.
 */
export function RaiseDispute({
  txn,
  accessToken,
  intro,
}: {
  txn: TransactionDetail;
  accessToken: string;
  intro?: string;
}) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const key = useIdempotencyKey();
  const [open, setOpen] = useState(false);
  const [category, setCategory] = useState<DisputeCategory>('NOT_AS_DESCRIBED');
  const [description, setDescription] = useState('');
  const [fieldError, setFieldError] = useState<string | undefined>();
  const [error, setError] = useState<string | null>(null);

  const toast = useToast();
  const raise = useMutation({
    mutationFn: (body: { category: DisputeCategory; description: string }) =>
      disputesApi.raise(accessToken, txn.id, body, key.key()),
    onSuccess: (dispute) => {
      key.renew();
      toast.show('Dispute raised. An administrator will review it.');
      void queryClient.invalidateQueries({ queryKey: ['transaction', txn.id] });
      void queryClient.invalidateQueries({ queryKey: ['transactions'] });
      void navigate(`/app/disputes/${dispute.id}`, { state: { submitted: true } });
    },
    onError: (e) => {
      setError(errorMessage(e));
    },
  });

  function onSubmit(event: FormEvent) {
    event.preventDefault();
    const parsed = raiseDisputeBodySchema.safeParse({ category, description });
    if (!parsed.success) {
      setFieldError(parsed.error.issues[0]?.message ?? 'Check your description');
      return;
    }
    setFieldError(undefined);
    setError(null);
    raise.mutate(parsed.data);
  }

  if (!open) {
    return (
      <div className="space-y-2">
        {intro ? <p className="text-sm text-ink-700">{intro}</p> : null}
        <Button
          variant="secondary"
          onClick={() => {
            setOpen(true);
          }}
        >
          Raise a Dispute
        </Button>
      </div>
    );
  }

  return (
    <Card title="Raise a dispute">
      <p className="text-sm text-ink-700">
        An administrator will review your complaint. While a dispute is open, the transaction is on
        hold and the simulated payment stays held. You can add photos or videos after you submit.
      </p>
      <form onSubmit={onSubmit} className="space-y-3">
        <SelectField
          label="What went wrong?"
          name="category"
          value={category}
          onChange={(e) => {
            setCategory(e.target.value as DisputeCategory);
          }}
        >
          {DISPUTE_CATEGORIES.map((c) => (
            <option key={c} value={c}>
              {DISPUTE_CATEGORY_LABELS[c]}
            </option>
          ))}
        </SelectField>
        <TextAreaField
          label="Describe the problem"
          name="description"
          rows={5}
          maxLength={DISPUTE_DESCRIPTION_MAX}
          hint={`At least ${String(DISPUTE_DESCRIPTION_MIN)} characters. Be specific so the reviewer can decide fairly.`}
          error={fieldError}
          value={description}
          onChange={(e) => {
            setDescription(e.target.value);
          }}
        />
        {error ? (
          <p role="alert" className="text-sm text-danger-700">
            {error}
          </p>
        ) : null}
        <div className="flex flex-wrap gap-3">
          <Button type="submit" variant="primary" disabled={raise.isPending}>
            {raise.isPending ? 'Submitting…' : 'Submit dispute'}
          </Button>
          <Button
            variant="ghost"
            disabled={raise.isPending}
            onClick={() => {
              setOpen(false);
            }}
          >
            Cancel
          </Button>
        </div>
      </form>
    </Card>
  );
}
