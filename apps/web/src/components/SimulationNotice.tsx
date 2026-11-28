import { SIMULATION_NOTICE } from '@moneylock/shared';
import { Info } from 'lucide-react';

/** Persistent, non-dismissable notice that all payments are simulated. */
export function SimulationNotice() {
  return (
    <div
      role="note"
      aria-label="Simulated payments notice"
      className="bg-ink-950 text-ink-100 text-xs sm:text-sm"
    >
      <div className="mx-auto flex max-w-6xl items-center justify-center gap-2 px-4 py-2 text-center">
        <Info aria-hidden="true" className="size-4 shrink-0 text-brand-400" />
        <p>
          <span className="font-semibold text-white">MVP demo.</span> {SIMULATION_NOTICE}
        </p>
      </div>
    </div>
  );
}
