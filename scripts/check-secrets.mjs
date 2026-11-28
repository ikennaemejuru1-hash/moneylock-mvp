#!/usr/bin/env node
/**
 * Fails if any tracked (or staged) file looks like it contains a credential.
 * The repository is public, so this runs first in CI and can be run locally:
 *   npm run check:secrets
 *
 * Checks:
 *  - real .env files tracked in git (only .env.example is allowed)
 *  - Supabase new-format secret keys
 *  - JWTs whose payload carries a Supabase role claim (anon or service_role)
 *  - private key blocks
 */
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

const SECRET_KEY = /\bsb_secret_[A-Za-z0-9_-]{16,}/;
const JWT = /\beyJ[A-Za-z0-9_-]{8,}\.(eyJ[A-Za-z0-9_-]{8,})\.[A-Za-z0-9_-]{8,}/g;
const PRIVATE_KEY = /-----BEGIN [A-Z ]*PRIVATE KEY-----/;
const ENV_FILE = /(^|\/)\.env(\..+)?$/;
const MAX_BYTES = 2 * 1024 * 1024;

function listFiles() {
  const output = execFileSync(
    'git',
    ['ls-files', '-z', '--cached', '--others', '--exclude-standard'],
    {
      encoding: 'utf8',
    },
  );
  return output.split('\0').filter(Boolean);
}

function jwtHasSupabaseRole(payloadSegment) {
  try {
    const json = Buffer.from(payloadSegment, 'base64url').toString('utf8');
    const payload = JSON.parse(json);
    return payload && (payload.role === 'service_role' || payload.role === 'anon');
  } catch {
    return false;
  }
}

const findings = [];

for (const file of listFiles()) {
  if (ENV_FILE.test(file) && !file.endsWith('.env.example')) {
    findings.push(`${file}: environment file must not be committed`);
    continue;
  }
  if (file === 'package-lock.json') continue;

  let content;
  try {
    const buffer = readFileSync(file);
    if (buffer.length > MAX_BYTES || buffer.includes(0)) continue; // skip large/binary files
    content = buffer.toString('utf8');
  } catch {
    continue; // deleted in working tree
  }

  content.split('\n').forEach((line, index) => {
    const where = `${file}:${index + 1}`;
    if (SECRET_KEY.test(line)) findings.push(`${where}: looks like a Supabase secret key`);
    if (PRIVATE_KEY.test(line)) findings.push(`${where}: private key block`);
    for (const match of line.matchAll(JWT)) {
      if (jwtHasSupabaseRole(match[1])) findings.push(`${where}: Supabase API key (JWT)`);
    }
  });
}

if (findings.length > 0) {
  console.error('Possible secrets found. Remove them and rotate any real keys:\n');
  for (const finding of findings) console.error(`  - ${finding}`);
  process.exit(1);
}

console.warn('check-secrets: no secrets found.');
