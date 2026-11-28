# MoneyLock

MoneyLock is an escrow-style transaction-protection workflow for online buyers and sellers: agreed terms, verified delivery, buyer inspection and administrator-reviewed disputes.

> **MVP notice.** All payments are simulated. MoneyLock does not collect, hold, release or refund real money, does not collect card or bank details, and is not a licensed escrow service.

**Status:** Phase 0 (foundation). See [`.kiro/specs/moneylock-mvp/`](.kiro/specs/moneylock-mvp/) for requirements, design and the phased task plan.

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
supabase/         Supabase CLI config and SQL migrations (from Phase 1)
api/index.ts      Vercel function entry for the API
scripts/          Repository checks (secret scanner)
```

## Prerequisites

- Node.js 22.12 or later (`.nvmrc` pins 22)
- npm 10 or later
- A Supabase project for development
- Optional: Docker and the [Supabase CLI](https://supabase.com/docs/guides/local-development) to run Supabase locally (used by CI from Phase 1)

## Setup

```bash
npm install

cp apps/api/.env.example apps/api/.env
cp apps/web/.env.example apps/web/.env.local
# Fill in the values (see "Environment variables").

npm run dev        # API on :4000 and web on :5173 (Vite proxies /api to the API)
```

Open http://localhost:5173. The API health check is at http://localhost:5173/api/v1/health.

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
| `VITE_SUPABASE_URL` | yes (from Phase 1) | Project URL |
| `VITE_SUPABASE_ANON_KEY` | yes (from Phase 1) | Publishable key (`sb_publishable_…`) or legacy `anon` key |
| `VITE_API_BASE_URL` | no | Default `/api/v1` |

The web app refuses to initialise Supabase if given a secret/service-role key. If that ever happens, treat the key as exposed and rotate it in Supabase.

## Supabase configuration

1. Create a project at supabase.com.
2. **Authentication → Sign In / Providers → Email:** keep email sign-in enabled and turn **Confirm email** off for MVP development.
3. **Authentication → URL Configuration:** set Site URL to `http://localhost:5173` for development.
4. Copy the project URL, publishable key and secret key into the env files above.

`supabase/config.jsonc` mirrors these settings for local Supabase (`supabase start`). Migrations are in `supabase/migrations` (schema and RLS, then the workflow functions for create/accept/cancel/payment/dispatch, delivery code, inspection and final acceptance, disputes and admin dispute management). The admin-grant procedure is in `supabase/admin-grant.sql`; admins review disputes at `/admin/disputes`. API workflow tests run the SQL for real in an in-process Postgres (pglite), so no Docker or Supabase credentials are needed to run `npm test`.

**Before a public pilot:** turn on Confirm email, configure custom SMTP, set `REQUIRE_EMAIL_VERIFIED=true`, and add the production URL to the redirect allowlist.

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

`vercel.json` builds all workspaces, serves `apps/web/dist`, and routes `/api/*` to the Express app via `api/index.ts`. Set the API variables in the Vercel project settings (with `NODE_ENV=production` and `TRUST_PROXY_HOPS=1`) and the `VITE_*` variables for the build. A full deployment is verified in the release phase.

## Security notes

- The browser uses Supabase only for authentication. All data goes through the API, which checks identity and authorisation on every request.
- Row Level Security is enabled on every table, deny by default (from Phase 1).
- API errors use one JSON shape and never include stack traces or internal details.
- Logs contain no request headers, no query strings, and mask share/courier tokens in URLs.
