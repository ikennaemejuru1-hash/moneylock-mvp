import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { getSupabaseClient } from '../lib/supabase';
import { AuthContext, type AuthContextValue } from './authContext';
import { createSupabaseAuthService, type AuthService, type AuthSession } from './authService';

function defaultService(): AuthService | null {
  try {
    return createSupabaseAuthService(getSupabaseClient());
  } catch {
    // Supabase is not configured: public pages keep working, auth pages explain the problem.
    return null;
  }
}

export function AuthProvider({
  children,
  service: injected,
}: {
  children: ReactNode;
  service?: AuthService;
}) {
  const [service] = useState<AuthService | null>(() => injected ?? defaultService());
  const [session, setSession] = useState<AuthSession | null>(null);
  const [loading, setLoading] = useState(service !== null);

  useEffect(() => {
    if (!service) return;
    let active = true;
    service
      .getSession()
      .then((s) => {
        if (active) setSession(s);
      })
      .catch(() => undefined)
      .finally(() => {
        if (active) setLoading(false);
      });
    const unsubscribe = service.onChange((s) => {
      if (active) setSession(s);
    });
    return () => {
      active = false;
      unsubscribe();
    };
  }, [service]);

  const value = useMemo<AuthContextValue>(
    () => ({ loading, session, service }),
    [loading, session, service],
  );
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}
