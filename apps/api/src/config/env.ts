import { classifySupabaseKey } from '@moneylock/shared';
import { z } from 'zod';

const booleanFlag = z
  .enum(['true', 'false'], { error: 'Must be "true" or "false"' })
  .default('false')
  .transform((value) => value === 'true');

const corsOrigins = z
  .string()
  .default('')
  .transform((value) =>
    value
      .split(',')
      .map((origin) => origin.trim())
      .filter((origin) => origin.length > 0),
  )
  .pipe(
    z.array(
      z.string().refine(isOrigin, {
        message: 'Each entry must be an origin such as https://app.example.com (no path)',
      }),
    ),
  );

function isOrigin(value: string): boolean {
  try {
    const url = new URL(value);
    return (url.protocol === 'https:' || url.protocol === 'http:') && url.origin === value;
  } catch {
    return false;
  }
}

export const envSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    PORT: z.coerce.number().int().min(1).max(65535).default(4000),
    LOG_LEVEL: z
      .enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'])
      .default('info'),
    CORS_ORIGINS: corsOrigins,
    TRUST_PROXY_HOPS: z.coerce.number().int().min(0).max(5).default(0),
    SUPABASE_URL: z.url({ protocol: /^https?$/, error: 'Must be the Supabase project URL' }),
    SUPABASE_SERVICE_ROLE_KEY: z
      .string({ error: 'Required' })
      .trim()
      .min(20, { error: 'Looks too short to be a Supabase key' })
      .refine((key) => classifySupabaseKey(key) !== 'publishable', {
        message: 'This is a publishable/anon key. The API needs the secret (service role) key',
      }),
    REQUIRE_EMAIL_VERIFIED: booleanFlag,
    OTP_ENCRYPTION_KEY: z
      .string({ error: 'Required' })
      .trim()
      .refine((key) => Buffer.from(key, 'base64').length === 32, {
        message: 'Must be 32 random bytes, base64 encoded',
      }),
  })
  .superRefine((env, ctx) => {
    if (env.NODE_ENV === 'production' && !env.SUPABASE_URL.startsWith('https://')) {
      ctx.addIssue({
        code: 'custom',
        path: ['SUPABASE_URL'],
        message: 'Must use https in production',
      });
    }
  });

export type Env = z.infer<typeof envSchema>;

export class EnvValidationError extends Error {
  readonly issues: string[];

  constructor(issues: string[]) {
    super(`Invalid environment configuration:\n  - ${issues.join('\n  - ')}`);
    this.name = 'EnvValidationError';
    this.issues = issues;
  }
}

/**
 * Parses and validates environment variables. Error messages name the variable and the
 * problem but never include the value, so secrets cannot leak into logs.
 */
export function loadEnv(source: NodeJS.ProcessEnv = process.env): Env {
  const result = envSchema.safeParse(source);
  if (!result.success) {
    const issues = result.error.issues.map((issue) => {
      const name = issue.path.join('.') || '(root)';
      const message = issue.code === 'invalid_type' ? 'Required' : issue.message;
      return `${name}: ${message}`;
    });
    throw new EnvValidationError(issues);
  }
  return result.data;
}
