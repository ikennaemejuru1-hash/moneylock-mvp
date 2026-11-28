import {
  BadgeCheck,
  ClipboardCheck,
  Handshake,
  KeyRound,
  ShieldCheck,
  Truck,
  type LucideIcon,
} from 'lucide-react';
import { Link } from 'react-router';
import { ButtonLink } from '../components/ui/Button';
import { buttonClasses } from '../components/ui/buttonClasses';

interface Step {
  title: string;
  body: string;
  icon: LucideIcon;
}

const steps: Step[] = [
  {
    title: 'Agree the terms',
    body: 'Buyer or seller sets out the item, price in naira and delivery details. The other party reviews and accepts through a private link.',
    icon: Handshake,
  },
  {
    title: 'Secure the payment',
    body: 'The buyer completes a simulated payment. The seller can see it is secured before dispatching.',
    icon: ShieldCheck,
  },
  {
    title: 'Dispatch',
    body: 'The seller marks the order as dispatched and can add tracking details or send a courier link.',
    icon: Truck,
  },
  {
    title: 'Verify delivery',
    body: 'At handover the buyer gives a one-time code to the seller or courier. This confirms delivery only.',
    icon: KeyRound,
  },
  {
    title: 'Inspect the product',
    body: 'The buyer confirms the item is exactly what was ordered, or raises a dispute for an administrator to review.',
    icon: ClipboardCheck,
  },
  {
    title: 'Complete',
    body: 'Only after the buyer’s final acceptance, with no open dispute, is the simulated payment released.',
    icon: BadgeCheck,
  },
];

export function HomePage() {
  return (
    <>
      <section className="relative overflow-hidden bg-ink-950 text-white">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -top-40 right-[-10%] size-[32rem] rounded-full bg-brand-500/20 blur-3xl"
        />
        <div className="relative mx-auto max-w-6xl px-4 py-20 sm:py-28">
          <p className="animate-fade-up text-sm font-semibold uppercase tracking-widest text-brand-400">
            Transaction protection for online commerce
          </p>
          <h1 className="animate-fade-up mt-4 max-w-3xl text-4xl font-extrabold leading-tight sm:text-5xl lg:text-6xl">
            Buy and sell online with confidence.
          </h1>
          <p className="animate-fade-up mt-6 max-w-2xl text-lg text-ink-300">
            MoneyLock walks buyers and sellers through an escrow-style workflow: agreed terms,
            verified delivery, buyer inspection and fair dispute review.
          </p>
          <div className="animate-fade-up mt-10 flex flex-col gap-3 sm:flex-row">
            <Link to="/sign-up" className={buttonClasses('accent', 'lg')}>
              Create a free account
            </Link>
            <ButtonLink href="#how-it-works" variant="secondary" size="lg">
              See how it works
            </ButtonLink>
          </div>
          <p className="animate-fade-up mt-6 max-w-2xl rounded-xl bg-white/10 px-4 py-3 text-sm text-ink-100 ring-1 ring-white/20">
            This is an MVP for demonstration. No real money moves: every payment is simulated and
            nobody is ever asked for card or bank details.
          </p>
        </div>
      </section>

      <section id="how-it-works" className="mx-auto max-w-6xl scroll-mt-8 px-4 py-16 sm:py-24">
        <h2 className="text-3xl font-bold text-ink-950 sm:text-4xl">How MoneyLock works</h2>
        <p className="mt-3 max-w-2xl text-ink-500">
          Every step is recorded, and payment is only released when both delivery and the buyer’s
          inspection are confirmed.
        </p>
        <ol className="mt-10 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {steps.map((step, index) => (
            <li
              key={step.title}
              className="rounded-2xl bg-white p-6 shadow-card ring-1 ring-ink-100 transition duration-200 hover:-translate-y-0.5"
            >
              <div className="flex items-center gap-3">
                <span className="flex size-10 items-center justify-center rounded-xl bg-brand-100 text-brand-700">
                  <step.icon aria-hidden="true" className="size-5" />
                </span>
                <span className="text-sm font-semibold text-ink-500 tabular">Step {index + 1}</span>
              </div>
              <h3 className="mt-4 text-lg font-bold text-ink-950">{step.title}</h3>
              <p className="mt-2 text-sm leading-relaxed text-ink-500">{step.body}</p>
            </li>
          ))}
        </ol>
      </section>

      <section className="bg-white">
        <div className="mx-auto flex max-w-6xl flex-col items-start gap-4 px-4 py-14 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h2 className="text-2xl font-bold text-ink-950">Try the full flow in minutes</h2>
            <p className="mt-1 max-w-xl text-ink-500">
              Sign up, create a transaction, then open the share link in another browser profile to
              play the other party.
            </p>
          </div>
          <Link to="/sign-up" className={buttonClasses('primary', 'lg')}>
            Get started
          </Link>
        </div>
      </section>
    </>
  );
}
