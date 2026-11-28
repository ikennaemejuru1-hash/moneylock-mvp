import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import type { Env } from '../config/env.js';

/**
 * Server-only Supabase client using the service-role key. It bypasses RLS, so every use
 * must be preceded by an explicit authorisation check (and, from Phase 1, go through the
 * workflow SQL functions that re-check the acting user).
 *
 * Never import this module from code that could be bundled for the browser.
 */
export function createSupabaseAdminClient(
  env: Pick<Env, 'SUPABASE_URL' | 'SUPABASE_SERVICE_ROLE_KEY'>,
): SupabaseClient {
  return createClient(env.SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
  });
}
