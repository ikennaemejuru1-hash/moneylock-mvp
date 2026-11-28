import {
  DISPUTE_CATEGORY_LABELS,
  DISPUTE_OUTCOMES,
  DISPUTE_OUTCOME_LABELS,
  SIMULATION_NOTICE,
  STATUS_LABELS,
  canChangeDisputeStatus,
  isDisputeActive,
  type AdminCaseFile,
  type DisputeOutcome,
} from '@moneylock/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { Link, useParams } from 'react-router';
import { Money } from '../components/Money';
import { Button } from '../components/ui/Button';
import { TextAreaField } from '../components/ui/Field';
import { adminApi } from '../features/admin/api';
import { Card } from '../features/delivery/DeliveryCards';
import { DisputeEvidenceList, DisputeStatusBadge } from '../features/disputes/DisputeParts';
import { errorMessage } from '../features/disputes/format';
import { formatDateTime, timelineLabel } from '../features/transactions/labels';
import { useAccessToken } from '../features/transactions/useAccessToken';
import { useIdempotencyKey } from '../features/transactions/useIdempotencyKey';
import { ApiError } from '../lib/apiClient';
import { NotFoundPage } from './NotFoundPage';
import { SkeletonPage } from '../components/feedback/Skeleton';
import { useToast } from '../components/feedback/toastContext';

function NoteForm({ id, accessToken }: { id: string; accessToken: string }) {
  const queryClient = useQueryClient();
  const [body, setBody] = useState('');
  const [error, setError] = useState<string | null>(null);
  const add = useMutation({
    mutationFn: () => adminApi.addNote(accessToken, id, body.trim()),
    onSuccess: () => {
      setBody('');
      setError(null);
      void queryClient.invalidateQueries({ queryKey: ['admin-dispute', id] });
    },
    onError: (e) => {
      setError(errorMessage(e));
    },
  });
  function onSubmit(event: FormEvent) {
    event.preventDefault();
    if (!body.trim()) {
      setError('Write the note first.');
      return;
    }
    add.mutate();
  }
  return (
    <form onSubmit={onSubmit} className="space-y-2">
      <TextAreaField
        label="Add an internal note"
        name="note"
        rows={3}
        maxLength={2000}
        hint="Only administrators can see internal notes."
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
        {add.isPending ? 'Saving…' : 'Add note'}
      </Button>
    </form>
  );
}

function ResolveForm({ file, accessToken }: { file: AdminCaseFile; accessToken: string }) {
  const queryClient = useQueryClient();
  const key = useIdempotencyKey();
  const id = file.dispute.id;
  const [outcome, setOutcome] = useState<DisputeOutcome | ''>('');
  const [summary, setSummary] = useState('');
  const [internal, setInternal] = useState('');
  const [confirmed, setConfirmed] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const toast = useToast();
  const resolve = useMutation({
    mutationFn: (selected: DisputeOutcome) =>
      adminApi.resolve(
        accessToken,
        id,
        {
          outcome: selected,
          resolutionSummary: summary.trim(),
          ...(internal.trim() ? { internalNote: internal.trim() } : {}),
        },
        key.key(),
      ),
    onSuccess: () => {
      key.renew();
      setError(null);
      toast.show('Dispute resolved.');
      void queryClient.invalidateQueries({ queryKey: ['admin-dispute', id] });
      void queryClient.invalidateQueries({ queryKey: ['admin-disputes'] });
    },
    onError: (e) => {
      setError(errorMessage(e));
    },
  });

  function onSubmit(event: FormEvent) {
    event.preventDefault();
    if (!outcome) {
      setError('Choose an outcome.');
      return;
    }
    if (!summary.trim()) {
      setError('Write the summary both parties will see.');
      return;
    }
    if (!confirmed) {
      setError('Confirm that you understand this decision.');
      return;
    }
    setError(null);
    resolve.mutate(outcome);
  }

  return (
    <Card title="Resolve this dispute">
      <p className="text-sm text-ink-700">{SIMULATION_NOTICE}</p>
      <form onSubmit={onSubmit} className="space-y-3">
        <fieldset>
          <legend className="text-sm font-medium text-ink-800">Outcome</legend>
          <div className="mt-2 space-y-2">
            {DISPUTE_OUTCOMES.map((o) => (
              <label key={o} className="flex items-start gap-2 text-sm text-ink-900">
                <input
                  type="radio"
                  name="outcome"
                  value={o}
                  checked={outcome === o}
                  onChange={() => {
                    setOutcome(o);
                  }}
                  className="mt-1 accent-brand-600"
                />
                <span>{DISPUTE_OUTCOME_LABELS[o]}</span>
              </label>
            ))}
          </div>
        </fieldset>
        <TextAreaField
          label="Summary for both parties"
          name="summary"
          rows={3}
          maxLength={2000}
          hint="Both the buyer and the seller will read this."
          value={summary}
          onChange={(e) => {
            setSummary(e.target.value);
          }}
        />
        <TextAreaField
          label="Internal note (optional)"
          name="internal"
          rows={2}
          maxLength={2000}
          hint="Only administrators will see this."
          value={internal}
          onChange={(e) => {
            setInternal(e.target.value);
          }}
        />
        <label className="flex items-start gap-2 text-sm text-ink-900">
          <input
            type="checkbox"
            checked={confirmed}
            onChange={(e) => {
              setConfirmed(e.target.checked);
            }}
            className="mt-1 accent-brand-600"
          />
          <span>
            I understand this decides what happens to the simulated payment and cannot be undone.
          </span>
        </label>
        {error ? (
          <p role="alert" className="text-sm text-danger-700">
            {error}
          </p>
        ) : null}
        <Button type="submit" variant="primary" disabled={resolve.isPending}>
          {resolve.isPending ? 'Resolving…' : 'Resolve dispute'}
        </Button>
      </form>
    </Card>
  );
}

export function AdminDisputePage() {
  const { id = '' } = useParams();
  const accessToken = useAccessToken();
  const queryClient = useQueryClient();
  const [error, setError] = useState<string | null>(null);

  const query = useQuery({
    queryKey: ['admin-dispute', id],
    queryFn: () => adminApi.caseFile(accessToken, id),
    // Opening the case file is an audit event, so do not re-open it in the background.
    refetchOnWindowFocus: false,
    retry: (count, e) => !(e instanceof ApiError && [403, 404].includes(e.status)) && count < 2,
  });

  const setStatus = useMutation({
    mutationFn: (status: 'UNDER_REVIEW' | 'AWAITING_INFORMATION') =>
      adminApi.setStatus(accessToken, id, status),
    onSuccess: () => {
      setError(null);
      void queryClient.invalidateQueries({ queryKey: ['admin-dispute', id] });
      void queryClient.invalidateQueries({ queryKey: ['admin-disputes'] });
    },
    onError: (e) => {
      setError(errorMessage(e));
    },
  });

  if (query.isPending) {
    return <SkeletonPage label="Loading case file…" />;
  }
  if (query.isError) {
    if (query.error instanceof ApiError && query.error.status === 404) return <NotFoundPage />;
    return (
      <p role="alert" className="px-4 py-16 text-center text-danger-700">
        We could not load this case. Please try again.
      </p>
    );
  }

  const file = query.data;
  const d = file.dispute;
  const t = file.transaction;
  const active = isDisputeActive(d.status);

  return (
    <section className="mx-auto max-w-5xl space-y-6 px-4 py-10">
      <div>
        <Link to="/admin/disputes" className="text-sm text-brand-700">
          Back to the queue
        </Link>
        <div className="mt-2 flex flex-wrap items-start justify-between gap-3">
          <div>
            <h1 className="text-2xl font-bold text-ink-950">Case {d.reference}</h1>
            <p className="text-sm text-ink-500">
              {t.title} ({t.reference}) · <Money kobo={t.amountKobo} />
            </p>
          </div>
          <DisputeStatusBadge status={d.status} />
        </div>
      </div>

      {error ? (
        <p role="alert" className="rounded-xl bg-danger-100 p-3 text-sm text-danger-700">
          {error}
        </p>
      ) : null}

      {active ? (
        <div className="flex flex-wrap gap-3">
          <Button
            variant="secondary"
            disabled={!canChangeDisputeStatus(d.status, 'UNDER_REVIEW') || setStatus.isPending}
            onClick={() => {
              setStatus.mutate('UNDER_REVIEW');
            }}
          >
            Move to under review
          </Button>
          <Button
            variant="secondary"
            disabled={
              !canChangeDisputeStatus(d.status, 'AWAITING_INFORMATION') || setStatus.isPending
            }
            onClick={() => {
              setStatus.mutate('AWAITING_INFORMATION');
            }}
          >
            Ask for more information
          </Button>
        </div>
      ) : null}

      {!active && d.outcome ? (
        <Card title="Decision">
          <p className="text-sm font-semibold text-ink-950">{DISPUTE_OUTCOME_LABELS[d.outcome]}</p>
          <p className="whitespace-pre-wrap text-sm text-ink-800">{d.resolutionSummary}</p>
        </Card>
      ) : null}

      <div className="grid gap-6 md:grid-cols-2">
        <Card title="Complaint">
          <dl className="space-y-2 text-sm">
            <div>
              <dt className="text-ink-500">Reason</dt>
              <dd className="text-ink-900">{DISPUTE_CATEGORY_LABELS[d.category]}</dd>
            </div>
            <div>
              <dt className="text-ink-500">Raised by</dt>
              <dd className="text-ink-900">
                The {d.raisedByRole === 'SELLER' ? 'seller' : 'buyer'},{' '}
                {formatDateTime(d.createdAt)}
              </dd>
            </div>
            <div>
              <dt className="text-ink-500">Description</dt>
              <dd className="whitespace-pre-wrap text-ink-900">{d.description}</dd>
            </div>
          </dl>
        </Card>
        <Card title="Parties">
          <dl className="space-y-2 text-sm">
            <div>
              <dt className="text-ink-500">Buyer</dt>
              <dd className="text-ink-900">
                {file.buyer ? `${file.buyer.name} (${file.buyer.email})` : 'Not set'}
              </dd>
            </div>
            <div>
              <dt className="text-ink-500">Seller</dt>
              <dd className="text-ink-900">
                {file.seller ? `${file.seller.name} (${file.seller.email})` : 'Not set'}
              </dd>
            </div>
          </dl>
        </Card>
      </div>

      <Card title="Transaction terms">
        <dl className="grid gap-2 text-sm sm:grid-cols-2">
          <div>
            <dt className="text-ink-500">Status</dt>
            <dd className="text-ink-900">
              {STATUS_LABELS[t.status]}
              {t.preDisputeStatus ? ` (was ${STATUS_LABELS[t.preDisputeStatus]})` : ''}
            </dd>
          </div>
          <div>
            <dt className="text-ink-500">Simulated payment</dt>
            <dd className="text-ink-900">
              {t.payment ? `${t.payment.reference}, ${t.payment.status.toLowerCase()}` : 'None'}
            </dd>
          </div>
          <div className="sm:col-span-2">
            <dt className="text-ink-500">Description</dt>
            <dd className="whitespace-pre-wrap text-ink-900">
              {t.description || 'No description'}
            </dd>
          </div>
          <div>
            <dt className="text-ink-500">Delivery</dt>
            <dd className="text-ink-900">
              {t.deliveryMethod}
              {t.carrier ? `, ${t.carrier}` : ''}
              {t.trackingRef ? ` (${t.trackingRef})` : ''}
            </dd>
          </div>
          <div>
            <dt className="text-ink-500">Inspection answer</dt>
            <dd className="text-ink-900">
              {t.inspectionResult === 'AS_EXPECTED'
                ? 'As expected'
                : t.inspectionResult === 'PROBLEM_REPORTED'
                  ? 'Problem reported'
                  : 'Not answered'}
            </dd>
          </div>
        </dl>
      </Card>

      <Card title="Evidence">
        <DisputeEvidenceList items={file.evidence} accessToken={accessToken} />
        <p className="text-xs text-ink-500">Opening a file is recorded in the audit log.</p>
      </Card>

      <Card title="Party statements">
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
      </Card>

      <Card title="Internal notes">
        {file.adminNotes.length === 0 ? (
          <p className="text-sm text-ink-500">No internal notes yet.</p>
        ) : (
          <ul className="space-y-3">
            {file.adminNotes.map((n) => (
              <li key={n.id} className="rounded-xl bg-attention-100 p-3 text-sm">
                <p className="font-medium text-ink-900">
                  {n.authorName}
                  <span className="font-normal text-ink-500"> · {formatDateTime(n.createdAt)}</span>
                </p>
                <p className="mt-1 whitespace-pre-wrap text-ink-800">{n.body}</p>
              </li>
            ))}
          </ul>
        )}
        {active ? <NoteForm id={d.id} accessToken={accessToken} /> : null}
      </Card>

      <Card title="Full timeline">
        <ol className="space-y-2 text-sm">
          {file.timeline.map((e, index) => (
            <li key={`${e.action}-${e.createdAt}-${String(index)}`} className="flex gap-2">
              <time dateTime={e.createdAt} className="shrink-0 text-ink-500">
                {formatDateTime(e.createdAt)}
              </time>
              <span className="text-ink-900">
                {timelineLabel(e.action)}
                {e.visibility === 'ADMIN' ? (
                  <span className="ml-2 rounded bg-ink-100 px-1.5 py-0.5 text-xs text-ink-700">
                    admin only
                  </span>
                ) : null}
              </span>
            </li>
          ))}
        </ol>
      </Card>

      {active ? <ResolveForm file={file} accessToken={accessToken} /> : null}
    </section>
  );
}
