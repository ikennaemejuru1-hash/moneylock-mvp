import { API_BASE_PATH, classifySupabaseKey } from '@moneylock/shared';
import { z } from 'zod';

export const webEnvSchema = z.object({
  VITE_SUPABASE_URL: z.url({ protocol: /^https?$/, error: 'Must be the Supabase project URL' }),
  VITE_SUPABASE_ANON_KEY: z
    .string({ error: 'Required' })
    .trim()
    .min(20, { error: 'Looks too short to be a Supabase key' })
    .refine((key) => classifySupabaseKey(key) !== 'secret', {
      message:
        'This is a SECRET / service-role key. It must never be used in the browser. Use the publishable (anon) key and rotate the exposed secret key.',
    }),
  VITE_API_BASE_URL: z.string().trim().min(1).default(API_BASE_PATH),
});

export interface WebEnv {
  supabaseUrl: string;
  supabaseAnonKey: string;
  apiBaseUrl: string;
}

export class WebEnvError extends Error {
  constructor(readonly issues: string[]) {
    super(`Invalid web configuration:\n  - ${issues.join('\n  - ')}`);
    this.name = 'WebEnvError';
  }
}

/** Validates browser configuration. Messages name variables, never their values. */
export function parseWebEnv(source: Record<string, unknown>): WebEnv {
  const result = webEnvSchema.safeParse(source);
  if (!result.success) {
    throw new WebEnvError(
      result.error.issues.map((issue) => {
        const message = issue.code === 'invalid_type' ? 'Required' : issue.message;
        return `${issue.path.join('.')}: ${message}`;
      }),
    );
  }
  return {
    supabaseUrl: result.data.VITE_SUPABASE_URL,
    supabaseAnonKey: result.data.VITE_SUPABASE_ANON_KEY,
    apiBaseUrl: result.data.VITE_API_BASE_URL.replace(/\/+$/, ''),
  };
}

/** API base URL does not depend on Supabase config, so it is available without it. */
export function getApiBaseUrl(): string {
  const value: unknown = import.meta.env.VITE_API_BASE_URL;
  return (typeof value === 'string' && value.trim() ? value.trim() : API_BASE_PATH).replace(
    /\/+$/,
    '',
  );
}

let cached: WebEnv | undefined;

/** Lazily validated so public pages render even before Supabase is configured. */
export function getWebEnv(): WebEnv {
  cached ??= parseWebEnv(import.meta.env);
  return cached;
}
