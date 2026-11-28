import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { getWebEnv } from './env';

let client: SupabaseClient | undefined;

/**
 * Browser Supabase client. Used for authentication (and, later, uploading evidence bytes to
 * signed URLs issued by the API). All data reads and writes go through the MoneyLock API.
 * Configured with the publishable/anon key only; getWebEnv() refuses secret keys.
 */
export function getSupabaseClient(): SupabaseClient {
  if (!client) {
    const env = getWebEnv();
    client = createClient(env.supabaseUrl, env.supabaseAnonKey, {
      auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true },
    });
  }
  return client;
}
