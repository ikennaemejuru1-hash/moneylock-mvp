import type { SupabaseClient } from '@supabase/supabase-js';

export type UserRole = 'user' | 'admin';

export interface Profile {
  id: string;
  fullName: string;
  email: string;
  role: UserRole;
  createdAt: string;
}

export interface AuthUser {
  id: string;
  email: string;
  emailVerified: boolean;
}

/**
 * Everything the API needs from the database and auth provider. Routes depend on this
 * interface only, so tests run against an in-memory fake with no credentials. Later phases
 * add the transaction workflow methods here.
 */
export interface DataLayer {
  /** Returns the user for a valid access token, or null if it is missing, expired or invalid. */
  verifyAccessToken(token: string): Promise<AuthUser | null>;
  getProfile(userId: string): Promise<Profile | null>;
}

interface ProfileRow {
  id: string;
  full_name: string;
  email: string;
  role: UserRole;
  created_at: string;
}

export function createSupabaseDataLayer(client: SupabaseClient): DataLayer {
  return {
    async verifyAccessToken(token) {
      const { data, error } = await client.auth.getUser(token);
      if (error || !data.user) return null;
      return {
        id: data.user.id,
        email: data.user.email ?? '',
        emailVerified: Boolean(data.user.email_confirmed_at),
      };
    },

    async getProfile(userId) {
      const { data, error } = await client
        .from('profiles')
        .select('id, full_name, email, role, created_at')
        .eq('id', userId)
        .maybeSingle<ProfileRow>();
      if (error) throw new Error(`Failed to load profile: ${error.message}`);
      if (!data) return null;
      return {
        id: data.id,
        fullName: data.full_name,
        email: data.email,
        role: data.role,
        createdAt: data.created_at,
      };
    },
  };
}
