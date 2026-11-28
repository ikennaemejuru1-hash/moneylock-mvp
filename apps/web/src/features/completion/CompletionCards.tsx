import {
  EVIDENCE_MAX_FILES_PER_INSPECTION,
  EVIDENCE_MIME_TYPES,
  SIMULATION_NOTICE,
  type EvidenceItem,
  type EvidenceMimeType,
  type InspectionResult,
  type TransactionDetail,
} from '@moneylock/shared';
import { useMutation } from '@tanstack/react-query';
import { useRef, useState, type ChangeEvent } from 'react';
import { Money } from '../../components/Money';
import { Button } from '../../components/ui/Button';
import { ApiError } from '../../lib/apiClient';
import { Card } from '../delivery/DeliveryCards';
import { RaiseDispute } from '../disputes/RaiseDispute';
import { transactionsApi } from '../transactions/api';
import { formatDateTime } from '../transactions/labels';
import { useIdempotencyKey } from '../transactions/useIdempotencyKey';
import {
  ACCEPTANCE_TEXT,
  INSPECTION_QUESTION,
  OPTION_NO,
  OPTION_YES,
  checkEvidenceFile,
} from './evidenceRules';
import { useToast } from '../../components/feedback/toastContext';

function errorMessage(error: unknown): string {
  return error instanceof ApiError ? error.message : 'Something went wrong. Please try again.';
}

interface CardProps {
  txn: TransactionDetail;
  accessToken: string;
  onUpdated: (updated: TransactionDetail) => void;
}

function formatSize(bytes: number): string {
  return bytes >= 1024 * 1024
    ? `${(bytes / (1024 * 1024)).toFixed(1)} MB`
    : `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

/** Files already attached. Opens each through a short-lived signed URL, never a stored link. */
function EvidenceList({ items, accessToken }: { items: EvidenceItem[]; accessToken: string }) {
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
  if (items.length === 0) return null;
  return (
    <div>
      <ul className="divide-y divide-ink-100 text-sm">
        {items.map((e) => (
          <li key={e.id} className="flex items-center justify-between gap-3 py-2">
            <span className="min-w-0 truncate text-ink-900">
              {e.fileName}{' '}
              <span className="text-ink-500">
                ({formatSize(e.sizeBytes)}, added by the{' '}
                {e.uploaderRole === 'SELLER' ? 'seller' : 'buyer'})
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

/** Optional photos and videos with the inspection. */
function EvidenceUploader({ txn, accessToken, onUpdated }: CardProps) {
  const input = useRef<HTMLInputElement>(null);
  const [error, setError] = useState<string | null>(null);
  const upload = useMutation({
    mutationFn: async (file: File) => {
      const request = await transactionsApi.requestEvidenceUpload(accessToken, txn.id, {
        context: 'INSPECTION',
        fileName: file.name.slice(0, 200),
        mimeType: file.type as EvidenceMimeType,
        sizeBytes: file.size,
      });
      const put = await fetch(request.uploadUrl, {
        method: 'PUT',
        headers: { 'Content-Type': file.type },
        body: file,
      });
      if (!put.ok) throw new Error('upload failed');
      await transactionsApi.completeEvidence(accessToken, request.evidenceId);
      return transactionsApi.get(accessToken, txn.id);
    },
    onSuccess: (updated) => {
      setError(null);
      onUpdated(updated);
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

  const full = txn.evidence.length >= EVIDENCE_MAX_FILES_PER_INSPECTION;
  return (
    <div className="space-y-2">
      <p className="text-sm font-medium text-ink-800">Photos or videos (optional)</p>
      <p className="text-sm text-ink-500">
        Photos up to 10 MB (JPEG, PNG, WebP, HEIC) and videos up to 50 MB (MP4, MOV, WebM), at most{' '}
        {EVIDENCE_MAX_FILES_PER_INSPECTION} files. Photo metadata can include your location, so
        check before you upload. Files cannot be deleted once added.
      </p>
      <input
        ref={input}
        type="file"
        aria-label="Add a photo or video"
        accept={Object.keys(EVIDENCE_MIME_TYPES).join(',')}
        disabled={upload.isPending || full}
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

/** Buyer, DELIVERED: the inspection question, as its own step after delivery was confirmed. */
export function InspectionCard({ txn, accessToken, onUpdated }: CardProps) {
  const [error, setError] = useState<string | null>(null);
  const inspect = useMutation({
    mutationFn: (result: InspectionResult) => transactionsApi.inspect(accessToken, txn.id, result),
    onSuccess: (updated) => {
      setError(null);
      onUpdated(updated);
    },
    onError: (e) => {
      setError(errorMessage(e));
    },
  });
  const current = txn.inspectionResult;
  const choose = (result: InspectionResult) => {
    inspect.mutate(result);
  };

  return (
    <Card title="Inspect the product">
      <p className="text-sm text-ink-700">
        Delivery was confirmed. Your payment is still held. Check the product before you accept.
      </p>
      <fieldset>
        <legend className="text-base font-semibold text-ink-950">{INSPECTION_QUESTION}</legend>
        <div className="mt-3 flex flex-col gap-3 sm:flex-row">
          <Button
            variant={current === 'AS_EXPECTED' ? 'primary' : 'secondary'}
            aria-pressed={current === 'AS_EXPECTED'}
            disabled={inspect.isPending}
            onClick={() => {
              choose('AS_EXPECTED');
            }}
          >
            {OPTION_YES}
          </Button>
          <Button
            variant={current === 'PROBLEM_REPORTED' ? 'primary' : 'secondary'}
            aria-pressed={current === 'PROBLEM_REPORTED'}
            disabled={inspect.isPending}
            onClick={() => {
              choose('PROBLEM_REPORTED');
            }}
          >
            {OPTION_NO}
          </Button>
        </div>
      </fieldset>
      {error ? (
        <p role="alert" className="text-sm text-danger-700">
          {error}
        </p>
      ) : null}
      {current === 'PROBLEM_REPORTED' ? (
        <RaiseDispute
          txn={txn}
          accessToken={accessToken}
          intro="Your answer is recorded and the payment stays held. If the product is not right, raise a dispute and an administrator will review it. You can also change your answer before you accept."
        />
      ) : null}
      {current === 'AS_EXPECTED' ? (
        <EvidenceUploader txn={txn} accessToken={accessToken} onUpdated={onUpdated} />
      ) : null}
      <EvidenceList items={txn.evidence} accessToken={accessToken} />
    </Card>
  );
}

/** Buyer, DELIVERED with AS_EXPECTED: the deliberate last step that releases the payment. */
export function FinalAcceptanceCard({ txn, accessToken, onUpdated }: CardProps) {
  const key = useIdempotencyKey();
  const [confirmed, setConfirmed] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const toast = useToast();
  const accept = useMutation({
    mutationFn: () => transactionsApi.finalAcceptance(accessToken, txn.id, key.key()),
    onSuccess: (updated) => {
      key.renew();
      setError(null);
      toast.show('Purchase accepted. The simulated payment is released.');
      onUpdated(updated);
    },
    onError: (e) => {
      setError(errorMessage(e));
    },
  });

  return (
    <Card title="Final acceptance">
      <dl className="grid gap-2 text-sm sm:grid-cols-2">
        <div>
          <dt className="text-ink-500">Item</dt>
          <dd className="text-ink-900">{txn.title}</dd>
        </div>
        <div>
          <dt className="text-ink-500">Seller</dt>
          <dd className="text-ink-900">{txn.sellerName ?? 'Seller'}</dd>
        </div>
        <div>
          <dt className="text-ink-500">Simulated payment to release</dt>
          <dd className="text-ink-900">
            <Money kobo={txn.amountKobo} />
          </dd>
        </div>
      </dl>
      <p className="text-sm text-ink-700">{SIMULATION_NOTICE}</p>
      <label className="flex items-start gap-2 text-sm text-ink-900">
        <input
          type="checkbox"
          checked={confirmed}
          onChange={(e) => {
            setConfirmed(e.target.checked);
          }}
          className="mt-1 accent-brand-600"
        />
        <span>{ACCEPTANCE_TEXT}</span>
      </label>
      {error ? (
        <p role="alert" className="text-sm text-danger-700">
          {error}
        </p>
      ) : null}
      <Button
        variant="accent"
        size="lg"
        disabled={!confirmed || accept.isPending}
        onClick={() => {
          accept.mutate();
        }}
      >
        {accept.isPending ? 'Completing…' : 'Accept and release simulated payment'}
      </Button>
    </Card>
  );
}

/** Seller, or buyer after answering: what is happening after delivery. */
export function AwaitingInspectionCard({
  txn,
  accessToken,
}: Pick<CardProps, 'txn' | 'accessToken'>) {
  const seller = txn.myRole === 'SELLER';
  return (
    <Card title="Delivered">
      <p className="text-sm text-ink-700">
        {seller
          ? 'Delivery was confirmed with the handover code. The buyer now inspects the product. The simulated payment is only released when the buyer gives final acceptance.'
          : 'Delivery was confirmed.'}
      </p>
      {seller && txn.inspectionResult === 'PROBLEM_REPORTED' ? (
        <p className="text-sm text-ink-700">The buyer has reported a problem with the product.</p>
      ) : null}
      <EvidenceList items={txn.evidence} accessToken={accessToken} />
    </Card>
  );
}

/** Shown to both parties once the transaction is COMPLETED. */
export function ReceiptCard({ txn, accessToken }: Pick<CardProps, 'txn' | 'accessToken'>) {
  return (
    <Card title="Completed">
      <p className="text-sm text-ink-700">
        The buyer accepted the product and the simulated payment was released to the seller.
      </p>
      <dl className="grid gap-2 text-sm sm:grid-cols-2">
        <div>
          <dt className="text-ink-500">Reference</dt>
          <dd className="text-ink-900">{txn.reference}</dd>
        </div>
        <div>
          <dt className="text-ink-500">Item</dt>
          <dd className="text-ink-900">{txn.title}</dd>
        </div>
        <div>
          <dt className="text-ink-500">Amount (simulated)</dt>
          <dd className="text-ink-900">
            <Money kobo={txn.amountKobo} />
          </dd>
        </div>
        <div>
          <dt className="text-ink-500">Payment</dt>
          <dd className="text-ink-900">
            {txn.payment ? `${txn.payment.reference}, ${txn.payment.status.toLowerCase()}` : '-'}
          </dd>
        </div>
        <div>
          <dt className="text-ink-500">Buyer</dt>
          <dd className="text-ink-900">{txn.buyerName}</dd>
        </div>
        <div>
          <dt className="text-ink-500">Seller</dt>
          <dd className="text-ink-900">{txn.sellerName}</dd>
        </div>
        {txn.deliveredAt ? (
          <div>
            <dt className="text-ink-500">Delivered</dt>
            <dd className="text-ink-900">{formatDateTime(txn.deliveredAt)}</dd>
          </div>
        ) : null}
        {txn.completedAt ? (
          <div>
            <dt className="text-ink-500">Completed</dt>
            <dd className="text-ink-900">{formatDateTime(txn.completedAt)}</dd>
          </div>
        ) : null}
      </dl>
      <EvidenceList items={txn.evidence} accessToken={accessToken} />
      <p className="text-sm text-ink-500">{SIMULATION_NOTICE}</p>
    </Card>
  );
}
