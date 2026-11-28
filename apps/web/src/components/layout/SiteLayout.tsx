import { PRODUCT_DISCLAIMER } from '@moneylock/shared';
import { Menu, X } from 'lucide-react';
import { useState } from 'react';
import { Link, Outlet } from 'react-router';
import { useAuth } from '../../auth/authContext';
import { Logo } from '../Logo';
import { SimulationNotice } from '../SimulationNotice';

const navLink =
  'inline-flex min-h-11 items-center rounded-md px-3 py-2 hover:bg-ink-50 hover:text-ink-950 sm:min-h-0 sm:py-1';

export function SiteLayout() {
  const { session, service } = useAuth();
  const [menuOpen, setMenuOpen] = useState(false);
  const closeMenu = () => {
    setMenuOpen(false);
  };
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
        <div className="mx-auto flex min-h-16 max-w-6xl flex-wrap items-center justify-between gap-x-4 px-4">
          <Logo />
          <button
            type="button"
            aria-expanded={menuOpen}
            aria-controls="primary-nav"
            onClick={() => {
              setMenuOpen((open) => !open);
            }}
            className="inline-flex h-11 items-center gap-2 rounded-lg px-3 text-sm font-medium text-ink-700 hover:bg-ink-50 sm:hidden"
          >
            {menuOpen ? (
              <X aria-hidden="true" className="size-5" />
            ) : (
              <Menu aria-hidden="true" className="size-5" />
            )}
            Menu
          </button>
          <nav
            id="primary-nav"
            aria-label="Primary"
            onClick={closeMenu}
            className={`${menuOpen ? 'flex' : 'hidden'} w-full flex-col pb-3 text-sm text-ink-700 sm:flex sm:w-auto sm:flex-row sm:items-center sm:gap-1 sm:pb-0`}
          >
            <a href="/#how-it-works" className={navLink}>
              How it works
            </a>
            {session ? (
              <>
                <Link to="/dashboard" className={navLink}>
                  Dashboard
                </Link>
                <Link to="/app/transactions/new" className={navLink}>
                  New transaction
                </Link>
                <button
                  type="button"
                  onClick={() => void service?.signOut()}
                  className={`${navLink} text-left`}
                >
                  Sign out
                </button>
              </>
            ) : (
              <>
                <Link to="/sign-in" className={navLink}>
                  Sign in
                </Link>
                <Link to="/sign-up" className={navLink}>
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
