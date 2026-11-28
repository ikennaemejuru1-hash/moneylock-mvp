import { useAuth } from '../../auth/authContext';

/** The signed-in user's access token. Only call inside routes wrapped by RequireAuth. */
export function useAccessToken(): string {
  const { session } = useAuth();
  if (!session) throw new Error('useAccessToken requires a signed-in session');
  return session.accessToken;
}
