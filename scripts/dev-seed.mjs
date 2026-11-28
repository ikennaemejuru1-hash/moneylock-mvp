#!/usr/bin/env node
/**
 * Creates demo users in a LOCAL Supabase instance (`supabase start`). Passwords are random,
 * generated at run time and printed once, so no credentials live in the repository.
 *
 *   SUPABASE_URL=http://127.0.0.1:54321 SUPABASE_SERVICE_ROLE_KEY=<local secret key> \
 *     npm run seed:dev
 *
 * Refuses to run against a non-local URL unless ALLOW_REMOTE_SEED=true.
 */
import { randomBytes } from 'node:crypto';
import { createClient } from '@supabase/supabase-js';

const url = process.env.SUPABASE_URL;
const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!url || !key) {
  console.error('Set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY (from `supabase status`).');
  process.exit(1);
}
const isLocal = /^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?\/?$/.test(url);
if (!isLocal && process.env.ALLOW_REMOTE_SEED !== 'true') {
  console.error(
    'Refusing to seed a non-local Supabase project. Set ALLOW_REMOTE_SEED=true to override.',
  );
  process.exit(1);
}

const supabase = createClient(url, key, {
  auth: { persistSession: false, autoRefreshToken: false },
});
const users = [
  { email: 'demo.buyer@example.com', fullName: 'Demo Buyer' },
  { email: 'demo.seller@example.com', fullName: 'Demo Seller' },
];

for (const user of users) {
  const password = randomBytes(12).toString('base64url');
  const { error } = await supabase.auth.admin.createUser({
    email: user.email,
    password,
    email_confirm: true,
    user_metadata: { full_name: user.fullName },
  });
  if (error) {
    console.error(`${user.email}: ${error.message}`);
  } else {
    console.warn(`${user.email}  password: ${password}`);
  }
}
