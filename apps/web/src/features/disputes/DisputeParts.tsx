import {
  DISPUTE_STATUS_LABELS,
  type DisputeStatus,
  type DisputeSummary,
  type EvidenceItem,
} from '@moneylock/shared';
import { useMutation } from '@tanstack/react-query';
import { useRef, useState, type ChangeEvent } from 'react';
import { Button } from '../../components/ui/Button';
import { ApiError } from '../../lib/apiClient';
import { checkEvidenceFile } from '../completion/evidenceRules';
import { transactionsApi } from '../transactions/api';
import { disputesApi } from './api';
import { errorMessage, formatSize } from './format';

const TONES: Record<DisputeStatus, string> = {
  OPEN: 'bg-danger-100 text-danger-700',
  UNDER_REVIEW: 'bg-attention-100 text-attention-700',
  AWAITING_INFORMATION: 'bg-attention-100 text-attention-700',
  RESOLVED: 'bg-brand-100 text-brand-700',
};

export function DisputeStatusBadge({ status }: { status: DisputeStatus }) {
  return (
    <span
      className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-semibold ${TONES[status]}`}
    >
      {DISPUTE_STATUS_LABELS[status]}
    </span>
  );
}

const TRACK: { key: 'OPEN' | 'REVIEW' | 'RESOLVED'; label: string }[] = [
  { key: 'OPEN', label: 'Submitted' },
  { key: 'REVIEW', label: 'Under review' },
  { key: 'RESOLVED', label: 'Resolved' },
];

/** Submitted, under review (or waiting for information), resolved. */
export function DisputeTracker({ status }: { status: DisputeStatus }) {
  const at = status === 'OPEN' ? 0 : status === 'RESOLVED' ? 2 : 1;
  return (
    <ol aria-label="Dispute progress" className="grid grid-cols-3 gap-3">
      {TRACK.map((step, index) => {
        const label =
          step.key === 'REVIEW' && status === 'AWAITING_INFORMATION'
            ? 'Awaiting information'
            : step.label;
        const done = index < at || status === 'RESOLVED';
        const current = index === at && status !== 'RESOLVED';
        return (
          <li
            key={step.key}
            aria-current={current ? 'step' : undefined}
            className={`rounded-xl px-3 py-2 text-center text-sm ${
              done
                ? 'bg-brand-100 font-semibold text-brand-700'
                : current
                  ? 'bg-white font-semibold text-ink-950 ring-2 ring-danger-500'
                  : 'bg-ink-100 text-ink-500'
            }`}
          >
            {label}
          </li>
        );
      })}
    </ol>
  );
}

/** Shown on the transaction page while a dispute freezes the transaction. */
export function DisputeBanner({ dispute }: { dispute: DisputeSummary }) {
  return (
    <div
      role="status"
      className="rounded-2xl bg-danger-100 p-4 text-sm text-danger-700"
      data-testid="dispute-banner"
    >
      <p className="font-semibold">
        Dispute {dispute.reference}: {DISPUTE_STATUS_LABELS[dispute.status]}
      </p>
      <p className="mt-1">
        This transaction is on hold. Dispatch, delivery confirmation and final acceptance are
        paused, and the simulated payment stays held until an administrator decides the outcome.
      </p>
    </div>
  );
}

/** Files attached to a dispute. Opens each through a short-lived signed URL. */
export function DisputeEvidenceList({
  items,
  accessToken,
}: {
  items: EvidenceItem[];
  accessToken: string;
}) {
  const [error, setError] = useState<string | null>(null);
  const open = useMutation({
    mutationFn: (id: string) => transactionsApi.evidenceViewUrl(accessToken, id),
    onSuccess: (view) => {
      setError(null);
      window.open(view.url, '_blank', 'noopener,noreferrer');
    },
    onError: (e) => {
      setError(errorMessage(e));
    },
  });
  if (items.length === 0) return <p className="text-sm text-ink-500">No files added yet.</p>;
  return (
    <div>
      <ul className="divide-y divide-ink-100 text-sm">
        {items.map((e) => (
          <li key={e.id} className="flex items-center justify-between gap-3 py-2">
            <span className="min-w-0 truncate text-ink-900">
              {e.fileName}{' '}
              <span className="text-ink-500">
                ({formatSize(e.sizeBytes)}
                {e.uploaderRole ? `, added by the ${e.uploaderRole.toLowerCase()}` : ''})
              </span>
            </span>
            <Button
              variant="ghost"
              disabled={open.isPending}
              aria-label={`View ${e.fileName}`}
              onClick={() => {
                open.mutate(e.id);
              }}
            >
              View
            </Button>
          </li>
        ))}
      </ul>
      {error ? (
        <p role="alert" className="mt-2 text-sm text-danger-700">
          {error}
        </p>
      ) : null}
    </div>
  );
}

/** Optional photos and videos for a dispute. `onUploaded` refreshes whatever shows the files. */
export function DisputeEvidenceUploader({
  txnId,
  accessToken,
  onUploaded,
}: {
  txnId: string;
  accessToken: string;
  onUploaded: () => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [error, setError] = useState<string | null>(null);
  const upload = useMutation({
    mutationFn: (file: File) => disputesApi.uploadEvidence(accessToken, txnId, file),
    onSuccess: () => {
      setError(null);
      onUploaded();
    },
    onError: (e) => {
      setError(e instanceof ApiError ? e.message : 'The upload did not finish. Please try again.');
    },
  });

  function onChange(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    const problem = checkEvidenceFile(file);
    if (problem) {
      setError(problem);
      return;
    }
    setError(null);
    upload.mutate(file);
  }

  return (
    <div className="space-y-2">
      <p className="text-sm font-medium text-ink-800">Photos or videos (optional)</p>
      <p className="text-sm text-ink-500">
        Photos up to 10 MB and videos up to 50 MB, at most 10 files from you. Files cannot be
        deleted once added.
      </p>
      <input
        ref={input}
        type="file"
        aria-label="Add a photo or video"
        accept="image/jpeg,image/png,image/webp,image/heic,video/mp4,video/quicktime,video/webm"
        disabled={upload.isPending}
        onChange={onChange}
        className="block text-sm"
      />
      {upload.isPending ? <p role="status">Uploading…</p> : null}
      {error ? (
        <p role="alert" className="text-sm text-danger-700">
          {error}
        </p>
      ) : null}
    </div>
  );
}
