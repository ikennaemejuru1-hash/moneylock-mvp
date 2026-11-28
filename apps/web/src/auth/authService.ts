import type { SupabaseClient } from '@supabase/supabase-js';
import type { SignInInput, SignUpInput } from '@moneylock/shared';

export interface AuthSession {
  accessToken: string;
  userId: string;
  email: string;
}

export type SignUpResult = { status: 'signed_in' } | { status: 'confirm_email' };

/** The slice of Supabase Auth the UI needs. Tests inject a fake implementation. */
export interface AuthService {
  getSession(): Promise<AuthSession | null>;
  onChange(listener: (session: AuthSession | null) => void): () => void;
  signUp(input: SignUpInput): Promise<SignUpResult>;
  /** Throws AuthFailure with a generic message for any bad credentials. */
  signIn(input: SignInInput): Promise<void>;
  signOut(): Promise<void>;
}

export class AuthFailure extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'AuthFailure';
  }
}

export const GENERIC_SIGN_IN_ERROR = 'Incorrect email or password.';

type SupabaseSession = {
  access_token: string;
  user: { id: string; email?: string | undefined };
};

function toSession(session: SupabaseSession | null): AuthSession | null {
  return session
    ? {
        accessToken: session.access_token,
        userId: session.user.id,
        email: session.user.email ?? '',
      }
    : null;
}

export function createSupabaseAuthService(client: SupabaseClient): AuthService {
  return {
    async getSession() {
      const { data } = await client.auth.getSession();
      return toSession(data.session);
    },

    onChange(listener) {
      const { data } = client.auth.onAuthStateChange((_event, session) => {
        listener(toSession(session));
      });
      return () => {
        data.subscription.unsubscribe();
      };
    },

    async signUp({ email, password, fullName }) {
      const { data, error } = await client.auth.signUp({
        email,
        password,
        options: { data: { full_name: fullName } },
      });
      if (error) throw new AuthFailure(error.message);
      // With "Confirm email" on, Supabase returns a user but no session.
      return { status: data.session ? 'signed_in' : 'confirm_email' };
    },

    async signIn({ email, password }) {
      const { error } = await client.auth.signInWithPassword({ email, password });
      // Never reveal whether the email exists.
      if (error) throw new AuthFailure(GENERIC_SIGN_IN_ERROR);
    },

    async signOut() {
      await client.auth.signOut();
    },
  };
}
