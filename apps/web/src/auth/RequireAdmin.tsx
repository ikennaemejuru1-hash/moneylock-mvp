import { meResponseSchema } from '@moneylock/shared';
import { useQuery } from '@tanstack/react-query';
import { Link, Outlet } from 'react-router';
import { apiRequest } from '../lib/apiClient';
import { useAuth } from './authContext';

/**
 * Route guard for admin pages. Must sit inside RequireAuth. The role comes from GET /me, which
 * reads the database. This only decides what to show: every admin API call is checked again.
 */
export function RequireAdmin() {
  const { session } = useAuth();
  const accessToken = session?.accessToken ?? '';
  const me = useQuery({
    queryKey: ['me', session?.userId],
    queryFn: () => apiRequest('/me', { schema: meResponseSchema, accessToken }),
    enabled: Boolean(accessToken),
  });

  if (me.isPending) {
    return (
      <p role="status" className="px-4 py-16 text-center text-ink-500">
        Checking your access…
      </p>
    );
  }
  if (me.isError || me.data.role !== 'admin') {
    return (
      <section className="mx-auto max-w-xl px-4 py-16 text-center">
        <h1 className="text-2xl font-bold text-ink-950">You do not have access to this page</h1>
        <p className="mt-2 text-ink-700">This area is for MoneyLock administrators.</p>
        <Link to="/dashboard" className="mt-4 inline-block text-brand-700">
          Back to your dashboard
        </Link>
      </section>
    );
  }
  return <Outlet />;
}
