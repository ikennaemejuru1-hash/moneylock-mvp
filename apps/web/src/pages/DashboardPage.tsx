import { meResponseSchema } from '@moneylock/shared';
import { useQuery } from '@tanstack/react-query';
import { useAuth } from '../auth/authContext';
import { apiRequest } from '../lib/apiClient';

export function DashboardPage() {
  const { session } = useAuth();
  const accessToken = session?.accessToken;
  const me = useQuery({
    queryKey: ['me', session?.userId],
    queryFn: () =>
      apiRequest('/me', { schema: meResponseSchema, ...(accessToken ? { accessToken } : {}) }),
    enabled: Boolean(accessToken),
  });

  return (
    <section className="mx-auto max-w-6xl px-4 py-12">
      <h1 className="text-3xl font-bold text-ink-950">Dashboard</h1>
      {me.isPending ? (
        <p role="status" className="mt-4 text-ink-500">
          Loading your profile…
        </p>
      ) : me.isError ? (
        <p role="alert" className="mt-4 text-red-700">
          We could not load your profile. Please try again.
        </p>
      ) : (
        <p className="mt-4 text-ink-500">Welcome, {me.data.fullName}.</p>
      )}
      <p className="mt-6 text-ink-500">Your transactions will appear here.</p>
    </section>
  );
}
