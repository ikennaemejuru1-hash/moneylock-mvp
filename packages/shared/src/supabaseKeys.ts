/**
 * Classifies a Supabase API key without verifying it, so each side of the app can refuse
 * a key of the wrong kind:
 *  - the browser must never receive a secret / service-role key;
 *  - the server should not be configured with a publishable / anon key by mistake.
 *
 * Supports both key formats:
 *  - new keys: `sb_publishable_…` and `sb_secret_…`
 *  - legacy JWT keys whose payload has `role: "anon"` or `role: "service_role"`
 */
export type SupabaseKeyKind = 'publishable' | 'secret' | 'unknown';

const PUBLISHABLE_PREFIX = 'sb_publishable_';
const SECRET_PREFIX = 'sb_secret_';

export function classifySupabaseKey(key: string): SupabaseKeyKind {
  const trimmed = key.trim();
  if (trimmed.startsWith(SECRET_PREFIX)) return 'secret';
  if (trimmed.startsWith(PUBLISHABLE_PREFIX)) return 'publishable';

  const role = readJwtRole(trimmed);
  if (role === 'service_role') return 'secret';
  if (role === 'anon') return 'publishable';
  return 'unknown';
}

function readJwtRole(token: string): string | undefined {
  const parts = token.split('.');
  if (parts.length !== 3 || !parts[1]) return undefined;
  try {
    const base64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
    const padded = base64.padEnd(base64.length + ((4 - (base64.length % 4)) % 4), '=');
    const payload: unknown = JSON.parse(atob(padded));
    if (payload && typeof payload === 'object' && 'role' in payload) {
      const role = (payload as { role: unknown }).role;
      return typeof role === 'string' ? role : undefined;
    }
  } catch {
    return undefined;
  }
  return undefined;
}
