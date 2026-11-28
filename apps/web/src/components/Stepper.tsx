import { STEPPER_STEPS, stepsCompleted, type TxnStatus } from '@moneylock/shared';
import { Check } from 'lucide-react';

/** Agreed, Paid, Dispatched, Delivered, Inspected, Completed. */
export function Stepper({ status, inspected = false }: { status: TxnStatus; inspected?: boolean }) {
  const done = stepsCompleted(status, inspected);
  const cancelled = status === 'CANCELLED';
  return (
    <ol aria-label="Transaction progress" className="grid grid-cols-3 gap-3 sm:grid-cols-6">
      {STEPPER_STEPS.map((label, index) => {
        const complete = !cancelled && index < done;
        const current = !cancelled && index === done;
        return (
          <li
            key={label}
            aria-current={current ? 'step' : undefined}
            className="flex flex-col items-center gap-1 text-center text-xs sm:text-sm"
          >
            <span
              className={`flex size-8 items-center justify-center rounded-full text-sm font-semibold ${
                complete
                  ? 'bg-brand-600 text-white'
                  : current
                    ? 'bg-white text-ink-950 ring-2 ring-brand-500'
                    : 'bg-ink-100 text-ink-500'
              }`}
            >
              {complete ? <Check aria-hidden="true" className="size-4" /> : index + 1}
            </span>
            <span className={complete || current ? 'font-semibold text-ink-900' : 'text-ink-500'}>
              {label}
              <span className="sr-only">{complete ? ' (done)' : current ? ' (current)' : ''}</span>
            </span>
          </li>
        );
      })}
    </ol>
  );
}
