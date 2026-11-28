import { Navigate, Outlet, useLocation } from 'react-router';
import { useAuth } from './authContext';

/** Route guard: sends signed-out visitors to sign-in and returns them afterwards. */
export function RequireAuth() {
  const { loading, session } = useAuth();
  const location = useLocation();

  if (loading) {
    return (
      <p role="status" className="px-4 py-16 text-center text-ink-500">
        Loading your session…
      </p>
    );
  }
  if (!session) {
    return (
      <Navigate to="/sign-in" replace state={{ from: `${location.pathname}${location.search}` }} />
    );
  }
  return <Outlet />;
}
