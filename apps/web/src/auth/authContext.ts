import { createContext, useContext } from 'react';
import type { AuthService, AuthSession } from './authService';

export interface AuthContextValue {
  /** True until the stored session has been read. */
  loading: boolean;
  session: AuthSession | null;
  /** Null when Supabase is not configured (public pages still work). */
  service: AuthService | null;
}

export const AuthContext = createContext<AuthContextValue | null>(null);

export function useAuth(): AuthContextValue {
  const value = useContext(AuthContext);
  if (!value) throw new Error('useAuth must be used inside <AuthProvider>');
  return value;
}
