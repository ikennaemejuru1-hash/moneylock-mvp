import {
  DISPUTE_CATEGORY_LABELS,
  DISPUTE_OUTCOME_LABELS,
  SIMULATION_NOTICE,
  isDisputeActive,
  type DisputeView,
} from '@moneylock/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { Link, useLocation, useParams } from 'react-router';
import { Money } from '../components/Money';
import { Button } from '../components/ui/Button';
import { TextAreaField } from '../components/ui/Field';
import { Card } from '../features/delivery/DeliveryCards';
import { disputesApi } from '../features/disputes/api';
import {
  DisputeEvidenceList,
  DisputeEvidenceUploader,
  DisputeStatusBadge,
  DisputeTracker,
} from '../features/disputes/DisputeParts';
import { errorMessage } from '../features/disputes/format';
import { formatDateTime } from '../features/transactions/labels';
import { useAccessToken } from '../features/transactions/useAccessToken';
import { ApiError } from '../lib/apiClient';
import { NotFoundPage } from './NotFoundPage';

function StatementForm({ id, accessToken }: { id: string; accessToken: string }) {
  const queryClient = useQueryClient();
  const [body, setBody] = useState('');
  const [error, setError] = useState<string | null>(null);
  const add = useMutation({
    mutationFn: () => disputesApi.addStatement(accessToken, id, body.trim()),
    onSuccess: (updated) => {
      setBody('');
      setError(null);
      queryClient.setQueryData(['dispute', id], updated);
    },
    onError: (e) => {
      setError(errorMessage(e));
    },
  });
  function onSubmit(event: FormEvent) {
    event.preventDefault();
    if (!body.trim()) {
      setError('Write your statement first.');
      return;
    }
    add.mutate();
  }
  return (
    <form onSubmit={onSubmit} className="space-y-2">
      <TextAreaField
        label="Add a statement"
        name="statement"
        rows={3}
        maxLength={2000}
        hint="Statements are visible to the other party and the reviewer, and cannot be edited or deleted."
        value={body}
        onChange={(e) => {
          setBody(e.target.value);
        }}
      />
      {error ? (
        <p role="alert" className="text-sm text-danger-700">
          {error}
        </p>
      ) : null}
      <Button type="submit" disabled={add.isPending}>
        {add.isPending ? 'Sending…' : 'Add statement'}
      </Button>
    </form>
  );
}

function Outcome({ d }: { d: DisputeView }) {
  if (d.status !== 'RESOLVED' || !d.outcome) return null;
  return (
    <Card title="Decision">
      <p className="text-sm font-semibold text-ink-950">{DISPUTE_OUTCOME_LABELS[d.outcome]}</p>
      {d.resolutionSummary ? (
        <p className="whitespace-pre-wrap text-sm text-ink-800">{d.resolutionSummary}</p>
      ) : null}
      {d.resolvedAt ? (
        <p className="text-xs text-ink-500">Decided {formatDateTime(d.resolvedAt)}</p>
      ) : null}
      <p className="text-sm text-ink-500">{SIMULATION_NOTICE}</p>
    </Card>
  );
}

export function DisputePage() {
  const { id = '' } = useParams();
  const location = useLocation();
  const accessToken = useAccessToken();
  const queryClient = useQueryClient();
  const submitted = (location.state as { submitted?: boolean } | null)?.submitted === true;

  const dispute = useQuery({
    queryKey: ['dispute', id],
    queryFn: () => disputesApi.get(accessToken, id),
    retry: (count, error) => !(error instanceof ApiError && error.status === 404) && count < 2,
  });

  if (dispute.isPending) {
    return (
      <p role="status" className="px-4 py-16 text-center text-ink-500">
        Loading dispute…
      </p>
    );
  }
  if (dispute.isError) {
    if (dispute.error instanceof ApiError && dispute.error.status === 404) return <NotFoundPage />;
    return (
      <p role="alert" className="px-4 py-16 text-center text-danger-700">
        We could not load this dispute. Please try again.
      </p>
    );
  }

  const d = dispute.data;
  const active = isDisputeActive(d.status);
  const isParty = d.myRole !== null;

  return (
    <section className="mx-auto max-w-4xl space-y-6 px-4 py-10">
      <div>
        <Link to={`/app/transactions/${d.transactionId}`} className="text-sm text-brand-700">
          Back to the transaction
        </Link>
        <div className="mt-2 flex flex-wrap items-start justify-between gap-3">
          <div>
            <h1 className="text-2xl font-bold text-ink-950">Dispute {d.reference}</h1>
            <p className="text-sm text-ink-500">
              {d.transactionTitle} ({d.transactionReference}) · <Money kobo={d.amountKobo} />
            </p>
          </div>
          <DisputeStatusBadge status={d.status} />
        </div>
      </div>

      {submitted ? (
        <p role="status" className="rounded-xl bg-brand-100 p-3 text-sm text-brand-700">
          Your dispute was submitted. Its reference is <strong>{d.reference}</strong>. The
          transaction is on hold while an administrator reviews it.
        </p>
      ) : null}

      <DisputeTracker status={d.status} />
      <Outcome d={d} />

      <Card title="The complaint">
        <dl className="space-y-2 text-sm">
          <div>
            <dt className="text-ink-500">Reason</dt>
            <dd className="text-ink-900">{DISPUTE_CATEGORY_LABELS[d.category]}</dd>
          </div>
          <div>
            <dt className="text-ink-500">Raised by</dt>
            <dd className="text-ink-900">
              The {d.raisedByRole === 'SELLER' ? 'seller' : 'buyer'} on{' '}
              {formatDateTime(d.createdAt)}
            </dd>
          </div>
          <div>
            <dt className="text-ink-500">Description</dt>
            <dd className="whitespace-pre-wrap text-ink-900">{d.description}</dd>
          </div>
        </dl>
      </Card>

      <Card title="Statements">
        {d.statements.length === 0 ? (
          <p className="text-sm text-ink-500">No statements yet.</p>
        ) : (
          <ul className="space-y-3">
            {d.statements.map((s) => (
              <li key={s.id} className="rounded-xl bg-ink-50 p-3 text-sm">
                <p className="font-medium text-ink-900">
                  {s.authorRole === 'SELLER' ? 'Seller' : 'Buyer'}
                  <span className="font-normal text-ink-500"> · {formatDateTime(s.createdAt)}</span>
                </p>
                <p className="mt-1 whitespace-pre-wrap text-ink-800">{s.body}</p>
              </li>
            ))}
          </ul>
        )}
        {active && isParty ? <StatementForm id={d.id} accessToken={accessToken} /> : null}
      </Card>

      <Card title="Photos and videos">
        <DisputeEvidenceList items={d.evidence} accessToken={accessToken} />
        {active && isParty ? (
          <DisputeEvidenceUploader
            txnId={d.transactionId}
            accessToken={accessToken}
            onUploaded={() => {
              void queryClient.invalidateQueries({ queryKey: ['dispute', id] });
            }}
          />
        ) : null}
      </Card>
    </section>
  );
}
