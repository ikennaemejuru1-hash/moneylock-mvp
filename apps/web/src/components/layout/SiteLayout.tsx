import { PRODUCT_DISCLAIMER } from '@moneylock/shared';
import { Link, Outlet } from 'react-router';
import { useAuth } from '../../auth/authContext';
import { Logo } from '../Logo';
import { SimulationNotice } from '../SimulationNotice';

export function SiteLayout() {
  const { session, service } = useAuth();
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
            {session ? (
              <>
                <Link to="/dashboard" className="ml-2 rounded-md px-2 py-1 hover:text-ink-900">
                  Dashboard
                </Link>
                <Link
                  to="/app/transactions/new"
                  className="ml-2 rounded-md px-2 py-1 hover:text-ink-900"
                >
                  New transaction
                </Link>
                <button
                  type="button"
                  onClick={() => void service?.signOut()}
                  className="ml-2 rounded-md px-2 py-1 hover:text-ink-900"
                >
                  Sign out
                </button>
              </>
            ) : (
              <>
                <Link to="/sign-in" className="ml-2 rounded-md px-2 py-1 hover:text-ink-900">
                  Sign in
                </Link>
                <Link to="/sign-up" className="ml-2 rounded-md px-2 py-1 hover:text-ink-900">
                  Sign up
                </Link>
              </>
            )}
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
