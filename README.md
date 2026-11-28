# MoneyLock

MoneyLock is an escrow-style transaction-protection workflow for online buyers and sellers: agreed terms, verified delivery, buyer inspection and administrator-reviewed disputes.

> **MVP notice.** All payments are simulated. MoneyLock does not collect, hold, release or refund real money, does not collect card or bank details, and is not a licensed escrow service.

**Status:** Phases 0 to 7 are implemented (auth, transactions, simulated payment, dispatch, delivery code, inspection, disputes, admin review). Phase 8 (release polish) is done except the Playwright smoke test; see "Not verified" below. See [`.kiro/specs/moneylock-mvp/`](.kiro/specs/moneylock-mvp/) for requirements, design and the phased task plan.

## Stack

| Layer | Technology |
|---|---|
| Web | React, TypeScript, Vite, Tailwind CSS, React Router, TanStack Query |
| API | Node.js, Express 5, TypeScript, Zod, Helmet, Pino |
| Data and auth | Supabase (PostgreSQL with Row Level Security, Auth, Storage) |
| Tooling | npm workspaces, Vitest, ESLint, Prettier, GitHub Actions |
| Hosting | Vercel (static web app and Express as a Node function) |

## Repository layout

```
apps/web          React app (@moneylock/web)
apps/api          Express API (@moneylock/api)
packages/shared   Shared Zod schemas, constants and types (@moneylock/shared)
supabase/         Supabase CLI config and SQL migrations 
api/index.ts      Vercel function entry for the API
scripts/          Repository checks (secret scanner)
```

## Prerequisites

- Node.js 22.12 or later (`.nvmrc` pins 22)
- npm 10 or later
- A Supabase project for development
- Optional: Docker and the [Supabase CLI](https://supabase.com/docs/guides/local-development) to run Supabase locally (used by CI from Phase 1)

## Quick start (local)

Follow these steps in order. Steps 2 to 5 need a Supabase project (free tier is fine).

1. **Install dependencies**

   ```bash
   npm install
   ```

2. **Create a Supabase project** at [supabase.com](https://supabase.com) (New project, any region, save the database password).
3. **Disable email confirmation.** Dashboard, Authentication, Sign In / Providers, Email: keep Email enabled and turn **Confirm email** off. Otherwise sign-up returns no session and you cannot sign in without a real inbox.
4. **Apply the migrations.** All 10 files in `supabase/migrations` must be applied in filename order. This includes `20260101000007_phase5_evidence_bucket.sql`, which creates the private `evidence` storage bucket, so you do not need to create it by hand.
   - With the CLI: `npx supabase login`, `npx supabase link --project-ref <ref>`, then `npx supabase db push`.
   - Without the CLI: open Dashboard, SQL Editor, and run each file's contents in order (`...01` to `...10`).
5. **Copy the keys.** Dashboard, Project Settings, API Keys (or API):
   - Project URL goes in `SUPABASE_URL` (API) and `VITE_SUPABASE_URL` (web).
   - Publishable key (`sb_publishable_...`, or legacy `anon`) goes in `VITE_SUPABASE_ANON_KEY` (web).
   - Secret key (`sb_secret_...`, or legacy `service_role`) goes in `SUPABASE_SERVICE_ROLE_KEY` (API only).
6. **Create the env files and fill them in.**

   ```bash
   cp apps/api/.env.example apps/api/.env
   cp apps/web/.env.example apps/web/.env.local
   ```

7. **Generate the delivery-code encryption key** and paste it as `OTP_ENCRYPTION_KEY` in `apps/api/.env`:

   ```bash
   openssl rand -base64 32
   # or, without openssl:
   node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"
   ```

8. **Run the app**

   ```bash
   npm run dev        # API on :4000, web on :5173 (Vite proxies /api to the API)
   ```

   Open http://localhost:5173. Health check: http://localhost:5173/api/v1/health.

9. **Make yourself an admin** (needed for `/admin/disputes`). Sign up in the app first, then run `supabase/admin-grant.sql` in the Dashboard SQL Editor after replacing the placeholder email. It only works as the database owner; the app and API cannot grant admin.

### Optional demo users (local Supabase only)

`npm run seed:dev` (`scripts/dev-seed.mjs`) creates `demo.buyer@example.com` and `demo.seller@example.com` with random passwords printed once. It requires a local Supabase (`npx supabase start`, Docker needed):

```bash
SUPABASE_URL=http://127.0.0.1:54321 SUPABASE_SERVICE_ROLE_KEY=<secret key from supabase status> npm run seed:dev
```

It refuses non-local URLs unless `ALLOW_REMOTE_SEED=true`. On a hosted project it is simpler to sign up through the UI.

### Trying the full flow with several accounts

Use separate browser profiles (or one normal and one private window per account), because the session is stored per browser profile.

1. **Seller** signs up and creates a transaction and shares the invite link.
2. **Buyer** signs up, opens the link, and accepts. The buyer then makes the simulated payment ("funds locked").
3. **Seller** dispatches the item. The app produces a **courier link**.
4. **Courier** opens the courier link (no account needed) and enters the delivery code the buyer reads out at the door.
5. **Buyer** inspects the item and either accepts it (simulated release) or raises a dispute with evidence.
6. **Admin** (account granted in step 9) opens `/admin/disputes`, reviews the case file, adds notes and records an outcome.

Everything runs against simulated money only.

## Environment variables

Real values never go in git. `.env` files are gitignored, and CI fails if a key-like string is committed. The repository is public.

### API (`apps/api/.env`, server only)

| Variable | Required | Description |
|---|---|---|
| `SUPABASE_URL` | yes | Project URL, e.g. `https://<ref>.supabase.co` |
| `SUPABASE_SERVICE_ROLE_KEY` | yes | Secret key (`sb_secret_…`) or legacy `service_role` key. **Server only.** |
| `NODE_ENV` | no | `development` (default), `test` or `production` |
| `PORT` | no | Default `4000` |
| `LOG_LEVEL` | no | Default `info` |
| `CORS_ORIGINS` | no | Comma-separated origins allowed cross-origin. Leave empty when same-origin |
| `TRUST_PROXY_HOPS` | no | `0` locally, `1` on Vercel |
| `REQUIRE_EMAIL_VERIFIED` | no | `false` during development; `true` before a public pilot |
| `OTP_ENCRYPTION_KEY` | yes | 32 random bytes, base64. Generate: `node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"` |

The API validates these at startup and exits with the names of any missing or invalid variables. It never prints their values. It also rejects a publishable/anon key supplied as the service-role key.

### Web (`apps/web/.env.local`, bundled into the browser, public)

| Variable | Required | Description |
|---|---|---|
| `VITE_SUPABASE_URL` | yes | Project URL |
| `VITE_SUPABASE_ANON_KEY` | yes | Publishable key (`sb_publishable_…`) or legacy `anon` key |
| `VITE_API_BASE_URL` | no | Default `/api/v1` |

The web app refuses to initialise Supabase if given a secret/service-role key. If that ever happens, treat the key as exposed and rotate it in Supabase.

## Supabase configuration

`supabase/config.jsonc` mirrors the dashboard settings for local Supabase (`supabase start`). Migrations are in `supabase/migrations` (schema and RLS, workflow functions, delivery code, inspection and acceptance, the private evidence bucket, disputes, admin dispute management). API workflow tests run the SQL for real in an in-process Postgres (pglite), so `npm test` needs no Docker or Supabase credentials.

Authentication, URL Configuration: set Site URL to `http://localhost:5173` for development and add your production URL to the redirect allowlist when deploying.

## Pre-pilot checklist

Before real users touch it:

- Turn on **Confirm email**, configure custom SMTP, and set `REQUIRE_EMAIL_VERIFIED=true`.
- Schedule `select public.fn_purge_idempotency_keys();` daily (Supabase `pg_cron`).
- Decide on an evidence cleanup job for storage objects of closed transactions, and on EXIF stripping and malware scanning for uploads. None of these exist yet.
- The rate limiter is in memory per process, so on Vercel the limits apply per function instance. Use a shared store (for example Redis) if you need strict limits.

## Scripts

| Command | What it does |
|---|---|
| `npm run dev` | API and web in watch mode |
| `npm test` | All unit and API tests (Vitest) |
| `npm run lint` | ESLint |
| `npm run typecheck` | TypeScript across all packages |
| `npm run build` | Builds shared, API and web |
| `npm run check:secrets` | Scans tracked files for committed credentials |
| `npm run ci` | Everything CI runs, locally |

## Deployment (Vercel)

`vercel.json` runs `npm ci` and `npm run build`, serves `apps/web/dist`, routes `/api/*` to the Express app through `api/index.ts`, rewrites other paths to `index.html`, and sets basic security headers.

1. Apply the migrations to the hosted Supabase project (Quick start, step 4).
2. Import the repository in Vercel. Keep the root directory at the repo root; the settings come from `vercel.json`.
3. Add environment variables (Production, and Preview if wanted):

   | Variable | Value |
   |---|---|
   | `SUPABASE_URL` | Project URL |
   | `SUPABASE_SERVICE_ROLE_KEY` | Secret key (server only) |
   | `OTP_ENCRYPTION_KEY` | Generated as above. Use a different key from local |
   | `NODE_ENV` | `production` |
   | `TRUST_PROXY_HOPS` | `1` |
   | `REQUIRE_EMAIL_VERIFIED` | `true` once Confirm email is on |
   | `VITE_SUPABASE_URL` | Project URL (build time) |
   | `VITE_SUPABASE_ANON_KEY` | Publishable key (build time) |
   | `VITE_API_BASE_URL` | `/api/v1` |

   Leave `CORS_ORIGINS` empty: the web app and API share an origin.
4. Deploy. Then set the Supabase Site URL and redirect allowlist to the Vercel URL, and check `https://<your-app>/api/v1/health`.

If the function fails at cold start, the logs list the names of missing or invalid variables (never values).

## Not verified without a live Supabase project

Automated tests cover the SQL (in pglite), API workflows (in-memory fake) and web components. These have not been exercised against a real project:

- Applying the migrations through `supabase db push` or the SQL editor on a hosted project.
- Supabase Auth behaviour: sign-up and sign-in with Confirm email off, JWT validation by the API, and the Site URL settings.
- Storage: the private `evidence` bucket, signed upload and download URLs, and size and type limits against the real Storage service.
- Real RLS enforcement through PostgREST with the publishable key.
- The Vercel deployment itself (`vercel.json` routing, the `api/index.ts` function, cold start with production env).
- `npm run seed:dev` (needs local Supabase and Docker).
- The end-to-end browser flow. No Playwright smoke test exists, because browsers are not available in the build environment. Do the multi-account walkthrough above by hand.
- The UI polish (landing page, skeleton loaders, toasts, empty states, motion, collapsible mobile nav, aria-live form errors) is implemented and unit tested, but the 360/768/1280 px layouts were not checked in a real browser, and no automated accessibility audit (axe, Lighthouse) was run.

## Dependency audit

`npm audit` reported 0 vulnerabilities when this README was last updated. Re-run it before each release.

## Security notes

- The browser uses Supabase only for authentication. All data goes through the API, which checks identity and authorisation on every request.
- Row Level Security is enabled on every table, deny by default .
- API errors use one JSON shape and never include stack traces or internal details.
- Logs contain no request headers, no query strings, and mask share/courier tokens in URLs.
