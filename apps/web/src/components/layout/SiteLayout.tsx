import { PRODUCT_DISCLAIMER } from '@moneylock/shared';
import { Outlet } from 'react-router';
import { Logo } from '../Logo';
import { SimulationNotice } from '../SimulationNotice';

export function SiteLayout() {
  return (
    <div className="flex min-h-dvh flex-col">
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-50 focus:rounded-lg focus:bg-white focus:px-4 focus:py-2 focus:shadow-card"
      >
        Skip to content
      </a>
      <SimulationNotice />
      <header className="border-b border-ink-100 bg-white/80 backdrop-blur">
        <div className="mx-auto flex h-16 max-w-6xl items-center justify-between px-4">
          <Logo />
          <nav aria-label="Primary" className="text-sm text-ink-500">
            <a href="/#how-it-works" className="rounded-md px-2 py-1 hover:text-ink-900">
              How it works
            </a>
          </nav>
        </div>
      </header>

      <main id="main" className="flex-1">
        <Outlet />
      </main>

      <footer className="border-t border-ink-100 bg-white">
        <div className="mx-auto max-w-6xl px-4 py-8 text-sm text-ink-500">
          <p>{PRODUCT_DISCLAIMER}</p>
          <p className="mt-2">
            © {new Date().getFullYear()} MoneyLock. MVP for demonstration only.
          </p>
        </div>
      </footer>
    </div>
  );
}
