import type { AuthService, AuthSession, SignUpResult } from './authService';
import { AuthFailure, GENERIC_SIGN_IN_ERROR } from './authService';

/** In-memory AuthService for tests. */
export function createFakeAuthService(
  options: { initial?: AuthSession | null; confirmEmail?: boolean } = {},
): AuthService & { current: AuthSession | null } {
  let current = options.initial ?? null;
  const listeners = new Set<(s: AuthSession | null) => void>();
  const set = (s: AuthSession | null) => {
    current = s;
    listeners.forEach((l) => {
      l(s);
    });
  };
  const session = (email: string): AuthSession => ({
    accessToken: 'fake-token',
    userId: '11111111-1111-4111-8111-111111111111',
    email,
  });
  return {
    get current() {
      return current;
    },
    getSession: () => Promise.resolve(current),
    onChange(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    signUp({ email }): Promise<SignUpResult> {
      if (options.confirmEmail) return Promise.resolve({ status: 'confirm_email' });
      set(session(email));
      return Promise.resolve({ status: 'signed_in' });
    },
    signIn({ email, password }) {
      if (password !== 'correct-password') {
        return Promise.reject(new AuthFailure(GENERIC_SIGN_IN_ERROR));
      }
      set(session(email));
      return Promise.resolve();
    },
    signOut() {
      set(null);
      return Promise.resolve();
    },
  };
}
