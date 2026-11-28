# MoneyLock MVP: Architecture and Design

Revision 2. Approved decisions: per-transaction roles, NGN/kobo only, TypeScript everywhere, OTP Option A (handover code), inspection and final acceptance as separate steps, optional evidence, admin dispute review, email confirmation off during development.

## 1. System overview

```
┌──────────────────────┐  HTTPS + Bearer JWT   ┌─────────────────────────┐
│ React SPA (Vite, TS) │ ────────────────────▶ │ Express API (TS)        │
│ Tailwind, Router,    │ ◀──────────────────── │ Vercel Function         │
│ TanStack Query       │        JSON           │ zod · helmet · pino     │
└───┬──────────────┬───┘                       └────────────┬────────────┘
    │ Auth only    │ Evidence bytes only                    │ service-role key
    │ (anon key)   │ (signed upload/download URLs           │ (server env only)
    │              │  issued by the API)                    │
    ▼              ▼                                        ▼
┌──────────────────────────────────────────────────────────────────────────┐
│ Supabase: Auth · PostgreSQL (RLS on every table) · Storage (private      │
│ `evidence` bucket) · SQL functions for every workflow transition         │
└──────────────────────────────────────────────────────────────────────────┘
```

| Layer | Owns | Never does |
|---|---|---|
| Frontend | UI, client-side validation for UX, the Supabase session, uploading file bytes to a signed URL | Direct table reads/writes; business rules; holding secrets |
| Backend | Token verification, authorisation (party/admin), input validation, idempotency, rate limits, issuing signed storage URLs, error shaping | Trusting client-supplied roles or IDs; string-built SQL |
| Database | Schema, constraints, RLS, atomic state transitions, audit log | Granting writes to `anon`/`authenticated` |

The browser talks to Supabase directly only for authentication and for moving evidence bytes through URLs the API has already authorised. All data reads and writes go through the API, so business rules live in one place. RLS stays enabled and deny-by-default, so the public anon key cannot read or change anything on its own.

## 2. Repository layout (npm workspaces)

```
moneylock-mvp/
├── apps/
│   ├── web/                     # @moneylock/web, React + Vite + Tailwind
│   │   └── src/{app,pages,features,components,lib,styles}
│   └── api/                     # @moneylock/api, Express
│       ├── src/{config,lib,middleware,routes,services}
│       └── test/
├── packages/
│   └── shared/                  # @moneylock/shared: zod schemas, enums,
│                                #   state machines, money helpers, error codes
├── supabase/
│   ├── migrations/              # SQL: tables, RLS, functions, storage bucket
│   └── seed.sql                 # dev data (no real credentials)
├── api/index.ts                 # Vercel function entry, re-exports the Express app
├── vercel.json
├── .env.example                 # variable names and formats only
└── .github/workflows/ci.yml
```

`@moneylock/shared` is consumed as TypeScript source in development (custom export condition `@moneylock/source`) and as compiled `dist/` in production, so the frontend and backend validate with identical schemas.

## 3. Roles and authorisation model

- **Account role** (`profiles.role`): `user` or `admin`. Defaults to `user` through a database trigger on sign-up. There is no API or UI that writes this column. The owner grants admin by running a documented SQL statement in the Supabase SQL editor.
- **Transaction role** (derived): a user is `BUYER` if `transactions.buyer_id = uid`, `SELLER` if `seller_id = uid`. The creator chooses which column they fill; the counterparty fills the other on acceptance.
- **Courier**: not a user. Holds a courier-link token that authorises exactly one action (OTP entry) on one transaction.
- The API loads the profile from the database on every request. It does not trust role claims from the JWT or the request body.

| Action | Buyer | Seller | Courier link | Admin |
|---|---|---|---|---|
| Accept / decline share link | counterparty only | counterparty only | – | – |
| Cancel | when allowed | when allowed | – | – |
| Simulated payment | ✔ | – | – | – |
| Dispatch, issue courier link | – | ✔ | – | – |
| View OTP, reissue OTP | ✔ | – | – | – |
| Enter OTP | – | ✔ | ✔ | – |
| Inspection, final acceptance | ✔ | – | – | – |
| Raise dispute | ✔ (`PAYMENT_SECURED`, `DISPATCHED`, `DELIVERED`) | ✔ (`DISPATCHED`, `DELIVERED`) | – | – |
| Statements/evidence on active dispute | ✔ | ✔ | – | – |
| Review, update status, notes, resolve | – | – | – | ✔ (not on own transactions) |

## 4. State machines

### 4.1 Transaction

```
                         cancel (creator)
 PENDING_ACCEPTANCE ─────────────────────────────────────────▶ CANCELLED
        │ accept (counterparty)                                    ▲
        ▼                        cancel (either party)             │
     ACCEPTED ─────────────────────────────────────────────────────┘
        │ simulated payment SUCCESS (buyer)      (FAILED: stays ACCEPTED)
        ▼
  PAYMENT_SECURED ─────────────┐
        │ dispatch (seller)    │
        ▼                      │
     DISPATCHED ───────────────┤ raise dispute
        │ OTP verified         │ (see §3 for who/when)
        │ (seller or courier)  │
        ▼                      ▼
     DELIVERED ──────────▶ DISPUTED ── RELEASE_TO_SELLER ──▶ COMPLETED
        │                      │  └─── REFUND_TO_BUYER ────▶ REFUNDED
        │                      └────── RESUME_TRANSACTION ─▶ (pre-dispute status)
        │ final acceptance (buyer)
        │ requires inspection = AS_EXPECTED and no active dispute
        ▼
     COMPLETED
```

Inspection is an action inside `DELIVERED`, not a status. It sets `inspection_result` and writes an audit event. It can be changed while `DELIVERED` with no dispute. This keeps three events distinct and individually auditable:

1. `DELIVERY_VERIFIED` (OTP), status `DISPATCHED → DELIVERED`.
2. `INSPECTION_RECORDED`, no status change.
3. `FINAL_ACCEPTANCE`, status `DELIVERED → COMPLETED`, payment `SECURED → RELEASED`.

There is no code path from OTP verification to completion or payment release.

Terminal: `COMPLETED`, `REFUNDED`, `CANCELLED`.

### 4.2 Simulated payment

```
(attempt) ─▶ FAILED
(attempt) ─▶ SECURED ─▶ RELEASED   (final acceptance or RELEASE_TO_SELLER)
                    └─▶ REFUNDED   (REFUND_TO_BUYER)
```

At most one non-`FAILED` payment per transaction (partial unique index).

### 4.3 Dispute

```
OPEN ─▶ UNDER_REVIEW ⇄ AWAITING_INFORMATION
  │          │                 │
  └──────────┴─────────────────┴──▶ RESOLVED (outcome required)
```

- Only admins change dispute status.
- `AWAITING_INFORMATION` signals that the admin wants more from a party. Parties can add statements and evidence in any non-resolved status.
- `RESOLVED` is terminal and requires `outcome` and `resolution_summary`.

### 4.4 Where the rules live

- `packages/shared/src/stateMachine.ts`: transition table `(status, action, actorRole) → nextStatus`. Used by the UI to decide which actions to show and exhaustively unit-tested.
- Each SQL workflow function re-checks the same rules after locking the row. **The database is authoritative**; the shared table is a mirror for UX and tests. A test asserts both agree for every transition.

## 5. Data model (PostgreSQL)

### 5.1 Enums

```
user_role           user | admin
party_role          BUYER | SELLER
txn_status          PENDING_ACCEPTANCE | ACCEPTED | PAYMENT_SECURED | DISPATCHED
                    | DELIVERED | DISPUTED | COMPLETED | REFUNDED | CANCELLED
delivery_method     COURIER | SELLER_DELIVERY | PICKUP
payment_status      FAILED | SECURED | RELEASED | REFUNDED
inspection_result   AS_EXPECTED | PROBLEM_REPORTED
dispute_category    NOT_RECEIVED | NOT_AS_DESCRIBED | DAMAGED | WRONG_ITEM
                    | INCOMPLETE | OTHER
dispute_status      OPEN | UNDER_REVIEW | AWAITING_INFORMATION | RESOLVED
dispute_outcome     RELEASE_TO_SELLER | REFUND_TO_BUYER | RESUME_TRANSACTION
dispute_note_kind   PARTY_STATEMENT | ADMIN_INTERNAL
evidence_context    INSPECTION | DISPUTE
evidence_status     PENDING_UPLOAD | AVAILABLE | REJECTED
actor_type          USER | ADMIN | COURIER_LINK | SYSTEM
```

### 5.2 Tables

```
profiles
  id               uuid PK → auth.users(id) ON DELETE CASCADE
  full_name        text not null check (2..80)
  email            text not null            -- copied by trigger; admin-visible only
  role             user_role not null default 'user'
  created_at       timestamptz not null default now()

transactions
  id               uuid PK default gen_random_uuid()
  reference        text unique not null     -- human-friendly, e.g. ML-7K3Q9P
  share_token      text unique not null     -- 32 random bytes, base64url
  creator_id       uuid not null → profiles
  creator_role     party_role not null
  seller_id        uuid null → profiles
  buyer_id         uuid null → profiles
  title            text not null check (3..120)
  description      text not null check (≤ 2000)
  amount_kobo      bigint not null check (10000 ≤ amount_kobo ≤ 1000000000)
  currency         char(3) not null default 'NGN' check (currency = 'NGN')
  delivery_method  delivery_method not null
  delivery_notes   text check (≤ 500)
  est_delivery_days int not null check (1..60)
  status           txn_status not null default 'PENDING_ACCEPTANCE'
  pre_dispute_status txn_status null
  carrier          text, tracking_ref text
  inspection_result inspection_result null
  inspected_at, accepted_at, paid_at, dispatched_at, delivered_at,
  completed_at, cancelled_at, refunded_at   timestamptz null
  created_at, updated_at timestamptz not null
  CHECK (buyer_id is distinct from seller_id)
  CHECK (creator_role = 'SELLER' AND seller_id = creator_id
      OR creator_role = 'BUYER'  AND buyer_id  = creator_id)
  CHECK (status = 'PENDING_ACCEPTANCE' OR status = 'CANCELLED'
      OR (buyer_id IS NOT NULL AND seller_id IS NOT NULL))

simulated_payments
  id uuid PK, transaction_id uuid → transactions
  reference text unique              -- SIM-XXXXXXXX
  amount_kobo bigint, currency char(3)
  status payment_status
  created_at, released_at, refunded_at
  UNIQUE (transaction_id) WHERE status <> 'FAILED'

delivery_otps
  transaction_id uuid PK → transactions
  code_ciphertext text not null      -- AES-256-GCM, key in server env
  expires_at timestamptz, failed_attempts int default 0 check (≥ 0)
  locked_at, consumed_at timestamptz null
  issued_at timestamptz

courier_links
  id uuid PK, transaction_id uuid → transactions
  token_hash text unique not null    -- SHA-256 of the token
  created_by uuid → profiles
  expires_at, revoked_at, used_at timestamptz
  UNIQUE (transaction_id) WHERE revoked_at IS NULL AND used_at IS NULL

disputes
  id uuid PK, reference text unique  -- DSP-XXXXXX
  transaction_id uuid → transactions
  raised_by uuid → profiles, raised_by_role party_role
  category dispute_category, description text check (20..2000)
  status dispute_status default 'OPEN'
  outcome dispute_outcome null, resolution_summary text null
  resolved_by uuid null → profiles, resolved_at timestamptz null
  created_at, updated_at
  UNIQUE (transaction_id) WHERE status <> 'RESOLVED'
  CHECK ((status = 'RESOLVED') = (outcome IS NOT NULL AND resolution_summary IS NOT NULL))

dispute_notes
  id uuid PK, dispute_id uuid → disputes
  author_id uuid → profiles, kind dispute_note_kind
  body text check (1..2000), created_at
  -- append-only

evidence_files
  id uuid PK, transaction_id uuid → transactions
  dispute_id uuid null → disputes
  uploader_id uuid → profiles
  context evidence_context
  storage_path text unique           -- {transaction_id}/{evidence_id}.{ext}
  mime_type text, size_bytes bigint, original_name text check (≤ 200)
  status evidence_status default 'PENDING_UPLOAD'
  created_at, verified_at
  CHECK ((context = 'DISPUTE') = (dispute_id IS NOT NULL))

audit_log
  id bigint generated always as identity PK
  transaction_id uuid null, dispute_id uuid null
  actor_type actor_type, actor_id uuid null, actor_party_role party_role null
  action text not null               -- e.g. TRANSACTION_CREATED, DELIVERY_VERIFIED
  from_status txn_status null, to_status txn_status null
  visibility text check (in ('PARTIES','ADMIN')) default 'PARTIES'
  metadata jsonb default '{}'        -- never OTPs, tokens or URLs
  request_id text null, created_at timestamptz default now()

idempotency_keys
  user_id uuid, key uuid, endpoint text, request_hash text
  response_status int, response_body jsonb, created_at
  PK (user_id, key)                  -- rows older than 24 h purged
```

Indexes: `transactions(seller_id, status, updated_at)`, `transactions(buyer_id, status, updated_at)`, `disputes(status, created_at)`, `audit_log(transaction_id, created_at)`, `evidence_files(transaction_id)`, `evidence_files(dispute_id)`.

### 5.3 Row Level Security and grants

- RLS **enabled** on every table above.
- `authenticated` gets `SELECT` policies only:
  - `transactions`, `simulated_payments`: `auth.uid() IN (buyer_id, seller_id)`.
  - `disputes`, `evidence_files` (status `AVAILABLE`), `dispute_notes` (kind `PARTY_STATEMENT`), `audit_log` (visibility `PARTIES`): via the parent transaction's parties.
  - `profiles`: own row only.
  - Admin read policies use `public.is_admin()` (a `STABLE SECURITY DEFINER` function reading `profiles.role`).
- `delivery_otps`, `courier_links`, `idempotency_keys`: no client policies at all.
- No `INSERT/UPDATE/DELETE` policies for `anon` or `authenticated` on any table.
- `audit_log`, `dispute_notes`: a trigger raises an exception on `UPDATE`/`DELETE`; privileges revoked from all app roles.
- `profiles.role`: column-level `UPDATE` revoked; a trigger rejects role changes unless made by the `postgres` owner.

Because the API uses the service-role key (which bypasses RLS), authorisation is also enforced in each SQL function by passing the acting user's ID and checking it after locking the row. RLS protects against direct client access; the functions protect the workflow.

### 5.4 Atomic workflow functions

One `SECURITY DEFINER` function per action, `search_path` pinned to `public, pg_temp`, `EXECUTE` granted only to `service_role`:

```
fn_create_transaction        fn_accept_transaction       fn_decline_transaction
fn_cancel_transaction        fn_simulate_payment         fn_mark_dispatched
fn_issue_courier_link        fn_reissue_otp              fn_verify_delivery_otp
fn_record_inspection         fn_final_acceptance         fn_raise_dispute
fn_add_dispute_note          fn_update_dispute_status    fn_resolve_dispute
fn_register_evidence         fn_mark_evidence_available  fn_log_admin_access
```

Each function:

1. `SELECT … FROM transactions WHERE … FOR UPDATE` (locks the row; concurrent callers queue).
2. Checks actor, status and preconditions. Raises `SQLSTATE 'P0001'` with a message like `ML:INVALID_TRANSITION` that the API maps to an HTTP status.
3. Applies the change and any related rows (payment, OTP, dispute, evidence).
4. Inserts the audit record.
5. Returns the updated row.

OTP crypto happens in the API (Node `crypto`), not in SQL, so the encryption key never enters the database. Verification is two calls:

1. `fn_get_otp_for_check(txn, actor)` returns the ciphertext plus the OTP's `issued_at` and current attempt count, after checking the actor and that status is `DISPATCHED`.
2. The API decrypts and compares in constant time, then calls `fn_verify_delivery_otp(txn, actor, issued_at, matched boolean)`. This function locks the row and re-checks status, lock, expiry and that `issued_at` is unchanged (so a reissue in between invalidates the check). It then either records the failed attempt or moves the transaction to `DELIVERED`.

Two concurrent correct submissions produce one success and one `409`.

## 6. Delivery OTP and courier link (Option A)

1. `fn_mark_dispatched` succeeds → API generates a 6-digit code with `crypto.randomInt(0, 1_000_000)`, zero-padded, encrypts it with AES-256-GCM using `OTP_ENCRYPTION_KEY`, stores ciphertext, expiry 7 days.
2. Buyer opens the transaction → `GET /transactions/:id/delivery/otp` (buyer only) decrypts and returns the code with `Cache-Control: no-store`.
3. At handover the buyer reads the code out. The seller enters it at `POST /transactions/:id/delivery/verify`, or the courier enters it at `POST /courier/:token/verify`.
4. Correct code → `DELIVERED`, OTP consumed, courier link marked used, audit `DELIVERY_VERIFIED`. **Nothing else changes**: inspection result stays null, payment stays `SECURED`.
5. Wrong code → `failed_attempts + 1`; at 5 → `locked_at` set; response tells the user how many attempts remain.
6. Buyer can call `POST /transactions/:id/delivery/otp/reissue` while `DISPATCHED`: new code, counter reset, old code invalid.
7. Courier link: seller calls `POST /transactions/:id/courier-link` → API returns `https://…/d/<token>` once; only `sha256(token)` is stored. Generating again revokes the old link.

## 7. Evidence storage

- Supabase Storage bucket `evidence`: `public = false`, `file_size_limit = 50 MB`, `allowed_mime_types` = the list in Requirement 13. No Storage RLS policies for `anon`/`authenticated`, so clients can only use signed URLs.
- **Upload:**
  1. `POST /transactions/:id/evidence` `{ context, disputeId?, fileName, mimeType, sizeBytes }`. API checks party, state, type, size and per-context file count, then calls `fn_register_evidence` (row `PENDING_UPLOAD`) and returns a signed upload URL for `{transaction_id}/{evidence_id}.{ext}` (2-hour validity per Supabase).
  2. Browser uploads the bytes directly to Storage.
  3. `POST /evidence/:id/complete` → API reads the object's metadata from Storage, checks size and MIME type match, then `fn_mark_evidence_available`. Mismatch → `REJECTED` and the object is removed.
- **View:** `GET /evidence/:id/url` → party of the transaction or admin. Returns a 5-minute signed URL. Admin calls write `EVIDENCE_VIEWED` (visibility `ADMIN`).
- **Retention:** parties cannot delete evidence. Stale `PENDING_UPLOAD` rows older than 24 h are cleaned up by a scheduled job (pre-pilot task).
- **Known gaps (pre-pilot hardening):** no malware scanning; EXIF location data not stripped. The upload UI warns users that photo metadata may include location.

## 8. API

Base path `/api/v1`. JSON only. `Authorization: Bearer <Supabase access token>` unless marked public.

### 8.1 Endpoints

| Method | Path | Who | Notes |
|---|---|---|---|
| GET | `/health` | public | Liveness. No dependency details. |
| GET | `/me` | user | Profile, account role, `emailVerified` |
| POST | `/transactions` | user | Body includes `creatorRole`. `Idempotency-Key` required |
| GET | `/transactions?as=BUYER\|SELLER&status=&cursor=&limit=` | user | Dashboard lists |
| GET | `/transactions/:id` | party, admin | Detail, payment, inspection, dispute summary, party timeline |
| POST | `/transactions/:id/cancel` | party | |
| GET | `/share/:token` | public, rate-limited | Public summary |
| POST | `/share/:token/accept` | user | `{ acceptTerms: true }` |
| POST | `/share/:token/decline` | user | |
| POST | `/transactions/:id/payment` | buyer | `{ outcome: "SUCCESS" \| "FAILURE" }`. `Idempotency-Key` required |
| POST | `/transactions/:id/dispatch` | seller | `{ carrier?, trackingRef? }` |
| POST | `/transactions/:id/courier-link` | seller | Returns link once |
| DELETE | `/transactions/:id/courier-link` | seller | Revoke |
| GET | `/transactions/:id/delivery/otp` | buyer | `no-store` |
| POST | `/transactions/:id/delivery/otp/reissue` | buyer | |
| POST | `/transactions/:id/delivery/verify` | seller | `{ otp }` |
| GET | `/courier/:token` | public, rate-limited | Title + buyer first name |
| POST | `/courier/:token/verify` | public, rate-limited | `{ otp }` |
| POST | `/transactions/:id/inspection` | buyer | `{ result: "AS_EXPECTED" \| "PROBLEM_REPORTED" }` |
| POST | `/transactions/:id/final-acceptance` | buyer | `{ confirm: true }`. `Idempotency-Key` required |
| POST | `/transactions/:id/disputes` | party | `{ category, description }`. `Idempotency-Key` required |
| GET | `/disputes/:id` | party, admin | Status, outcome, public summary, party statements |
| POST | `/disputes/:id/statements` | party | `{ body }` while active |
| POST | `/transactions/:id/evidence` | party | Request signed upload URL |
| POST | `/evidence/:id/complete` | uploader | Verify and activate |
| GET | `/evidence/:id/url` | party, admin | 5-minute signed URL |
| GET | `/admin/disputes?status=&category=&cursor=` | admin | Queue |
| GET | `/admin/disputes/:id` | admin | Full case file incl. buyer/seller info (logged) |
| PATCH | `/admin/disputes/:id/status` | admin | `{ status }` (not `RESOLVED`) |
| POST | `/admin/disputes/:id/notes` | admin | Internal note |
| POST | `/admin/disputes/:id/resolve` | admin | `{ outcome, resolutionSummary, internalNote? }`. `Idempotency-Key` required |

### 8.2 Validation

- Every body, query and path parameter is parsed with a Zod schema from `@moneylock/shared`, using strict objects (unknown keys → `422`).
- Money crosses the API as an integer kobo number (`amountKobo`, safe integer, range-checked). The UI converts the typed naira string to kobo with string parsing (no `parseFloat`).
- IDs are validated as UUIDs; tokens as base64url of the expected length; OTP as `^\d{6}$`.

### 8.3 Errors

```json
{
  "error": {
    "code": "INVALID_TRANSITION",
    "message": "This transaction is not awaiting payment.",
    "requestId": "9b2f…",
    "fields": { "title": ["Must be at least 3 characters"] }
  }
}
```

| HTTP | Codes |
|---|---|
| 400 | `BAD_REQUEST`, `MALFORMED_JSON` |
| 401 | `UNAUTHENTICATED` |
| 403 | `FORBIDDEN`, `EMAIL_NOT_VERIFIED`, `ADMIN_CONFLICT_OF_INTEREST` |
| 404 | `NOT_FOUND` |
| 409 | `INVALID_TRANSITION`, `ALREADY_ACCEPTED`, `PAYMENT_ALREADY_SECURED`, `INSPECTION_REQUIRED`, `ACTIVE_DISPUTE`, `DISPUTE_ALREADY_RESOLVED`, `IDEMPOTENCY_KEY_REUSED` |
| 410 | `OTP_EXPIRED`, `LINK_EXPIRED` |
| 413 | `PAYLOAD_TOO_LARGE` |
| 422 | `VALIDATION_FAILED`, `OTP_INCORRECT`, `OTP_LOCKED` |
| 429 | `RATE_LIMITED` |
| 500 | `INTERNAL_ERROR` (message generic; detail only in server logs) |

### 8.4 Middleware order

request ID → structured logger (redacts `authorization`, `cookie`, `otp`, `password`, `token`, `*key*`) → helmet → CORS allowlist → JSON body parser (16 kB limit) → global rate limit → route-level rate limit → auth → email-verified gate → validation → controller → service → 404 handler → central error handler.

### 8.5 Idempotency

`Idempotency-Key` (UUID v4) is required on the endpoints marked above. The API stores `(user, key, endpoint, sha256(body))`. A repeat with the same body returns the stored response; a repeat with a different body returns `409 IDEMPOTENCY_KEY_REUSED`. Row locks in the SQL functions remain the primary guard; idempotency makes retries after network failures safe and returns the original result.

### 8.6 Rate limits

`express-rate-limit`: global 300 requests / 15 min per IP; `/share/*` 60 / min; `/courier/*` 20 / min; OTP verification additionally limited by the 5-attempt lock. On Vercel, memory is per function instance, so limits are approximate. Upgrade path: a Redis store (e.g. Upstash) before a public pilot.

## 9. Authentication

- Supabase Auth email + password. Browser uses `@supabase/supabase-js` with the anon/publishable key.
- The API verifies each bearer token with `supabase.auth.getUser(token)` and then loads `profiles` for the account role.
- `REQUIRE_EMAIL_VERIFIED` (default `false` in development). When `true`, users without `email_confirmed_at` get `403 EMAIL_NOT_VERIFIED`.
- Sign-up UI handles both "session returned" (confirmation off) and "no session, check your inbox" (confirmation on).
- **Before public pilot:** enable "Confirm email" in Supabase Auth, configure custom SMTP, set `REQUIRE_EMAIL_VERIFIED=true`, configure redirect URLs.

## 10. Audit logging

- Written inside the same SQL function as the change (§5.4), so an action and its audit record commit or roll back together.
- Actions: `TRANSACTION_CREATED`, `TRANSACTION_ACCEPTED`, `TRANSACTION_DECLINED`, `TRANSACTION_CANCELLED`, `PAYMENT_ATTEMPT_FAILED`, `PAYMENT_SECURED`, `DISPATCHED`, `COURIER_LINK_ISSUED`, `COURIER_LINK_REVOKED`, `OTP_REISSUED`, `OTP_FAILED_ATTEMPT`, `OTP_LOCKED`, `DELIVERY_VERIFIED`, `INSPECTION_RECORDED`, `FINAL_ACCEPTANCE`, `PAYMENT_RELEASED`, `PAYMENT_REFUNDED`, `DISPUTE_RAISED`, `DISPUTE_STATEMENT_ADDED`, `DISPUTE_STATUS_CHANGED`, `ADMIN_NOTE_ADDED`, `DISPUTE_RESOLVED`, `EVIDENCE_ADDED`, `EVIDENCE_REJECTED`, `EVIDENCE_VIEWED`, `PARTY_INFO_VIEWED`.
- Party timelines show `visibility = 'PARTIES'` events only.
- Application logs (pino, JSON) are separate from the audit log and carry the same `request_id` for correlation.

## 11. User journeys

### 11.1 Seller-created deal (happy path)
1. Seller signs in → Selling → **New transaction** → role "I'm selling" → fills terms → creates.
2. Copies share link, sends to buyer.
3. Buyer opens link → signs up/in → reviews → ticks terms → **Accept**.
4. Buyer → **Make simulated payment** → sees "Payment secured (simulated)".
5. Seller → **Mark dispatched** (carrier, tracking) → optionally **Create courier link**.
6. Buyer sees the 6-digit handover code on the transaction page.
7. At handover, buyer reads the code to the seller/courier, who enters it → "Delivery verified".
8. Buyer is asked **"Is the product you received exactly what you ordered?"**
9. Buyer taps **"Yes, product received as expected."** → optional photos → final acceptance screen → ticks confirmation → **Release simulated payment** → `COMPLETED`.

### 11.2 Buyer-created deal
Same as 11.1, but the buyer creates with role "I'm buying", and the seller accepts through the share link. Payment happens after the seller accepts.

### 11.3 Courier
Opens `/d/<token>` on a phone → sees item title and buyer's first name → enters the code the buyer gives → sees "Delivery verified" → link stops working.

### 11.4 Buyer reports a problem
At step 8 the buyer taps **"No, there's a problem."** → complaint form (category, description, optional photos/videos) → **Submit dispute** → confirmation with reference `DSP-…` → transaction shows "Dispute under review". The buyer can also tap **Raise a Dispute** from `PAYMENT_SECURED` or `DISPATCHED` (e.g. not received).

### 11.5 Admin
Admin signs in → **Disputes** queue → opens oldest `OPEN` → moves to `UNDER_REVIEW` → reviews complaint, evidence, terms, timeline, buyer and seller info → optionally `AWAITING_INFORMATION` and waits for party statements → **Resolve**: choose outcome, write public summary and internal note → confirm → both parties see the outcome.

## 12. Frontend

- **Stack:** Vite, React, TypeScript, React Router, TanStack Query, React Hook Form + Zod resolver, Tailwind CSS, Framer Motion (route and status transitions only), lucide-react icons.
- **Routes:** `/`, `/login`, `/signup`, `/t/:token` (share), `/d/:token` (courier), `/app/selling`, `/app/buying`, `/app/transactions/new`, `/app/transactions/:id`, `/app/disputes/:id`, `/admin/disputes`, `/admin/disputes/:id`.
- **Transaction page:** a stepper (Agreed → Paid → Dispatched → Delivered → Inspected → Completed) plus a single "next action" card for the current user, the timeline, and dispute banner when relevant.
- **Design system:**
  - Type: Inter for UI with tabular figures for amounts; Manrope for display headings.
  - Colour: ink/navy neutrals, emerald accent for "secured/complete", amber for "action needed", rose for disputes, all at AA contrast.
  - Components: Button, Input, Select, Textarea, Card, StatusBadge, Stepper, Timeline, Dialog, Toast, Skeleton, EmptyState, MoneyDisplay (kobo in, `₦1,234.56` out), FileDropzone.
  - Motion: 150–250 ms opacity/translate; disabled under `prefers-reduced-motion`.
  - Layout: mobile-first; bottom navigation on small screens, sidebar from `lg`.
- **Simulation notice:** persistent banner in the app shell, plus explicit copy on payment, final acceptance and dispute resolution screens.
- **Env guard:** the web app refuses to initialise Supabase with a key that starts with `sb_secret_` or a JWT whose `role` claim is `service_role`.

## 13. Configuration and secrets

```
# Browser (bundled, public by design)
VITE_SUPABASE_URL=
VITE_SUPABASE_ANON_KEY=           # anon or sb_publishable_… key
VITE_API_BASE_URL=/api/v1

# Server only
NODE_ENV=development
PORT=4000
LOG_LEVEL=info
CORS_ORIGINS=http://localhost:5173
SUPABASE_URL=
SUPABASE_SERVICE_ROLE_KEY=        # service_role or sb_secret_… key
REQUIRE_EMAIL_VERIFIED=false
OTP_ENCRYPTION_KEY=               # added in Phase 4: 32 random bytes, base64
```

- `.env*` gitignored except `.env.example` files. The repository is public.
- API validates env with Zod at startup; missing or malformed values stop the process with a message naming the variable (never its value).
- CI fails if a tracked file contains a string that looks like a Supabase secret key or a service-role JWT.
- Production values live in Vercel project settings.

## 14. Error handling

- Services throw `AppError(code, status, message, fields?)`. SQL errors with `ML:<CODE>` messages are mapped to `AppError`; any other database error becomes `500 INTERNAL_ERROR`.
- The central handler logs the full error with request ID and returns the stable error shape. In production, 5xx messages are generic.
- Malformed JSON → `400 MALFORMED_JSON`; oversize body → `413`.
- Frontend: a typed `ApiError` from the fetch wrapper; TanStack Query surfaces errors to toasts or inline messages; 401 triggers one session refresh, then sign-out; an error boundary catches render failures.

## 15. Testing

| Level | Tool | Covers |
|---|---|---|
| Unit | Vitest | State machines (every status × action × actor), money parsing/formatting, Zod schemas, error mapping, env validation, OTP crypto |
| API | Vitest + Supertest | Route wiring, validation, auth/role failures, error shape. Data layer mocked so these run anywhere |
| Integration | Vitest + Supertest against local Supabase (`supabase start`, CI only) | Happy path to `COMPLETED`; OTP does **not** complete; final acceptance blocked without `AS_EXPECTED` or with active dispute; each dispute outcome; concurrent accept/payment/resolve → exactly one success; idempotent retries |
| Database | SQL via the same harness | RLS isolation, no client writes, append-only audit, role column immutable |
| Frontend | Vitest + Testing Library | Forms, next-action card per status/role, inspection flow, simulation notice present |
| E2E (Phase 8) | Playwright | One smoke test of the full flow |

CI (GitHub Actions): install → secret-pattern check → lint → typecheck → unit/API tests → build. The Supabase integration job is added in Phase 1.

## 16. Deployment (Vercel)

- One project. Vite output in `apps/web/dist` served statically. `api/index.ts` exports the Express app as a Node function. `vercel.json` rewrites `/api/(.*)` to the function and everything else to `index.html`.
- SPA and API share an origin in production, so CORS stays strict and simple.
- Supabase migrations applied with the Supabase CLI (`supabase db push`), never by the app at runtime.
- Phase 0 ships the configuration; a real deployment is verified in the release phase.

## 14. Implementation notes and deviations (Phases 2 and 3)

- **Read helpers are SQL functions too.** `fn_get_transaction`, `fn_list_transactions` (keyset pagination on `updated_at, id`) and `fn_get_share` return jsonb, so the API has one mapping path and the read rules (party-only, share token visible to the creator only, `PARTIES` timeline only) are tested in SQL.
- **Idempotency** is implemented by `fn_claim_idempotency_key`, `fn_complete_idempotency_key`, `fn_release_idempotency_key` and `fn_purge_idempotency_keys`. Only successful (2xx) responses are stored. A failed request releases its key so the client can retry with it. A duplicate that arrives while the first is still running gets `409 IDEMPOTENCY_KEY_REUSED`. Keys older than 24 h count as expired. A missing or non-UUID header is `400 BAD_REQUEST`. Required on `POST /transactions` and `POST /transactions/:id/payment` in these phases.
- **Terms immutability (Req 3.7)** is also enforced in the database by the trigger `transactions_terms_immutable`, which rejects any change to terms or parties once `accepted_at` is set, even for the table owner.
- **Decline** returns `{ status }` only, and writes `TRANSACTION_DECLINED` with the decliner as actor. The creator sees the event on the timeline without the decliner's identity.
- **Error precedence** in the SQL functions: not a party gives `NOT_FOUND`; wrong party role gives `FORBIDDEN`; a second payment gives `PAYMENT_ALREADY_SECURED`; any other state problem gives `INVALID_TRANSITION`. Accepting when both parties are bound gives `ALREADY_ACCEPTED` (this is what the losing concurrent accept sees).
- **Dispatch** does not issue an OTP yet. `fn_mark_dispatched` gains OTP issuance in Phase 4 (task 4.2), in the same function, so dispatch and OTP stay atomic.
- **References** are `ML-` plus 8 characters from an unambiguous alphabet (design example showed 6) and payment references `SIM-` plus 8. They are generated by the API; share tokens are 32 random bytes as base64url.
- **Routes:** `/dashboard` stays as the signed-in landing page. It shows the Buying tab, and `/app/buying` and `/app/selling` select the tab. Other routes follow section 12 (`/app/transactions/new`, `/app/transactions/:id`, `/t/:token`).
- **Shared state machine** covers the Phase 2 and 3 actions (`ACCEPT`, `DECLINE`, `CANCEL`, `PAY_SUCCESS`, `PAY_FAILURE`, `DISPATCH`). Later phases extend it. `apps/api/test/workflow.contract.test.ts` runs every (status, action, actor) combination through both the in-memory fake and the real SQL (pglite) and compares the outcome with `transition()`.
- **Test strategy:** the workflow API tests run twice, against the in-memory `FakeDataLayer` and against the production Supabase data layer wired to pglite through an `rpc` shim (`test/pgDataLayer.ts`), so the fake cannot drift from the SQL.

## 15. Implementation notes and deviations (Phase 4)

- **Dispatch issues the OTP in the same SQL function.** `fn_mark_dispatched` gained a fifth argument, the AES-256-GCM ciphertext produced by the API (`iv.tag.ciphertext`, base64url). The old four-argument function was dropped. The key never enters the database.
- **A wrong code is a result, not an exception.** `fn_verify_delivery_otp` returns `{outcome: OK | INCORRECT | LOCKED, attempts_remaining}` for wrong codes, because raising would roll back the attempt counter. The API turns `INCORRECT` and `LOCKED` into `422 OTP_INCORRECT` and `422 OTP_LOCKED`. Already locked, expired, stale (reissued meanwhile) and not-`DISPATCHED` cases do raise (`OTP_LOCKED`, `410 OTP_EXPIRED`, `409 INVALID_TRANSITION`).
- **One verify function serves seller and courier.** Seller: `p_actor` is the seller, `p_token_hash` is null. Courier: `p_token_hash` set, `p_actor` null, audit actor type `COURIER_LINK`. Both paths share one counter on `delivery_otps`.
- **Read helpers:** `fn_get_otp_for_check(txn, actor, role)` serves the buyer's code view (role `BUYER`) and the seller's verification (role `SELLER`). `fn_get_otp_for_courier(hash)` and `fn_courier_view(hash)` use the helper `courier_txn(hash)`: unknown token is `404`; revoked, used, expired or transaction not `DISPATCHED` is `410 LINK_EXPIRED`.
- **Courier link response** returns the raw `token` and `expiresAt`, not a URL. The web app builds `https://<origin>/d/<token>` so the API does not need to know the public web origin. Only `sha256(token)` is stored.
- **Transaction detail** gained `deliveredAt`, `deliveryCode` (state and attempts, never the code) and `courierLink` (seller only, expiry of the active link).
- **State machine** gained `VERIFY_OTP` (seller, `DISPATCHED` to `DELIVERED`) and `REISSUE_OTP` (buyer, `DISPATCHED`). The courier is not a party, so the courier path is tested separately.
- **Audit actions added:** `OTP_ATTEMPT_FAILED`, `OTP_LOCKED`, `OTP_REISSUED`, `COURIER_LINK_ISSUED`, `COURIER_LINK_REVOKED`, `DELIVERY_VERIFIED`. None carry a code or token in metadata.
- **Courier rate limit** is 20 per minute per IP on `/courier/*`, injectable as `courierRateLimit` in `createApp` for tests.

## 16. Implementation notes and deviations (Phase 5)

- **Three separate events, three functions.** `fn_record_inspection` (no status change, repeatable while `DELIVERED`, audit `INSPECTION_RECORDED`), `fn_final_acceptance` (only path from `DELIVERED` to `COMPLETED`; sets the payment to `RELEASED` in the same function; audit `FINAL_ACCEPTANCE`). Nothing in the OTP code path touches inspection, completion or payment.
- **Final acceptance error precedence:** non-party `NOT_FOUND`; not the buyer `FORBIDDEN`; open dispute `409 ACTIVE_DISPUTE`; status not `DELIVERED` `409 INVALID_TRANSITION`; latest inspection not `AS_EXPECTED` `409 INSPECTION_REQUIRED`. It requires an `Idempotency-Key` and `{confirm: true}`.
- **State machine** gained `RECORD_INSPECTION` and `FINAL_ACCEPT`. `transition()` takes an optional fourth argument `{inspection}` because `FINAL_ACCEPT` depends on more than status and actor. `stepsCompleted(status, inspected)` counts the Inspected step once the answer is `AS_EXPECTED`. `nextActionFor` takes the inspection result.
- **Evidence flow.** `POST /transactions/:id/evidence` validates type and size with the shared schema, registers a `PENDING_UPLOAD` row (`fn_register_evidence`, which re-checks type, size, party, state and count in SQL) and returns a signed upload URL. `POST /evidence/:id/complete` reads the stored object's size and content type through Storage `info()`. A mismatch removes the object and marks the row `REJECTED` (`422`). `GET /evidence/:id/url` returns a 300 second signed URL.
- **Limits.** Images up to 10 MB (JPEG, PNG, WebP, HEIC), videos up to 50 MB (MP4, MOV, WebM), 10 files per inspection. Pending uploads older than 24 h no longer count against the 10. Only `INSPECTION` evidence exists until phase 6 adds `DISPUTE`.
- **Access.** `fn_get_evidence_access(evidence, actor, 'COMPLETE' | 'VIEW')` is the only door: uploader to complete; party or admin to view an `AVAILABLE` file. Everyone else gets `404`. An admin view is logged as `EVIDENCE_VIEWED` with `ADMIN` visibility and does not appear on party timelines.
- **Storage access sits in the DataLayer** (`createEvidenceUploadUrl`, `statEvidenceObject`, `removeEvidenceObject`, `createEvidenceViewUrl`) so tests replace the HTTP service with `FakeStorage` while the SQL stays real.
- **Transaction detail** gained `inspectionResult`, `inspectedAt`, `completedAt` and `evidence` (id, name, type, size, uploader role; never paths or URLs). List summaries carry the inspection result so the dashboard label can read "Inspect the product" or "Give final acceptance".
- **Inspection "No" answer.** The dispute form belongs to phase 6, so for now the UI records `PROBLEM_REPORTED`, keeps the payment held and says the dispute step is coming. Phase 6 replaces that message with the **Raise a Dispute** button.
- **Bucket.** Migration 7 creates the private `evidence` bucket (50 MB, MIME allow-list) and no Storage policies for client roles.

## 17. Implementation notes and deviations (Phase 6)

- **Raising a dispute** is `fn_raise_dispute(txn, actor, category, description, reference)`. Error precedence: non-party `NOT_FOUND`; description outside 20 to 2000 characters `VALIDATION_FAILED`; an unresolved dispute exists `409 ACTIVE_DISPUTE`; status not allowed for the role `409 INVALID_TRANSITION`. It stores `pre_dispute_status`, sets the status to `DISPUTED` and writes `DISPUTE_RAISED` (`PARTIES` visibility, with `dispute_id`). Requires an `Idempotency-Key`.
- **The freeze needs no extra checks.** Every other workflow function already requires a specific status, so while `DISPUTED` dispatch, OTP verify, OTP reissue, courier link, payment and cancel fail with `409 INVALID_TRANSITION` and the courier endpoints with `410 LINK_EXPIRED`. Inspection and final acceptance check for an unresolved dispute first and return `409 ACTIVE_DISPUTE`.
- **Shared pure rules** (`stateMachine.ts`): `canRaiseDispute`, `canChangeDisputeStatus`, `canResolveDispute`, `resolutionEffect`. They are kept apart from `transition()` because a dispute is a second entity and the outcome depends on `pre_dispute_status`. A test confirms no ordinary `TXN_ACTION` is allowed from `DISPUTED`.
- **Dispute view.** `GET /disputes/:id` returns the same party-safe view to parties and admins: complaint, party statements, dispute evidence, outcome and public summary. Internal admin notes never appear in it. `myRole` is null for an admin who is not a party. A non-party non-admin gets `404`.
- **Statements** go through `fn_add_dispute_note` (`PARTY_STATEMENT`, 1 to 2000 characters, append-only table, only while not `RESOLVED`).
- **Dispute evidence** uses the existing evidence endpoints with `context: DISPUTE`. `fn_register_evidence` was replaced (same signature): either party, only while a dispute is unresolved, at most 10 files per person per dispute. Admins can view it through `fn_get_evidence_access`, which logs `EVIDENCE_VIEWED`.
- **Transaction detail** gained `dispute` (the unresolved dispute, else the latest resolved one).
- **Web.** The complaint form is `RaiseDispute`. In the inspection card it replaces the phase 5 placeholder (shown after "No, there's a problem"); on the transaction page it is shown for the allowed statuses otherwise. Submitting opens `/app/disputes/:id` with the confirmation and the tracker.
- **Reference format** `DSP-` plus six characters from the same alphabet as other references.

## 18. Implementation notes and deviations (Phase 7)

- **Admin check lives in the database.** Every admin function starts with `assert_admin(actor)`, which reads `profiles.role` and raises `FORBIDDEN` for a non-admin or a null actor. The API adds `requireAdmin` on the `/admin` prefix (role loaded from the database on each request), so a non-admin gets `403` before any function runs.
- **An admin cannot act on a transaction they are a party to.** Status updates, internal notes and resolution all raise `FORBIDDEN` when the admin is the buyer or seller, checked with `IS DISTINCT FROM` so an unset party cannot slip through. Reading the queue and case file is not restricted.
- **Status moves** are only `OPEN` to `UNDER_REVIEW` and `UNDER_REVIEW` to and from `AWAITING_INFORMATION`. `RESOLVED` is refused with `422` by the status endpoint. Status changes are `DISPUTE_STATUS_CHANGED` events visible to the parties.
- **Resolution** (`fn_resolve_dispute`) locks the transaction row, then the dispute. A second resolver waits, then finds the dispute `RESOLVED` and gets `409 INVALID_TRANSITION`, so concurrent resolution yields one success. Outcomes: `RELEASE_TO_SELLER` sets the payment `RELEASED` and the transaction `COMPLETED`; `REFUND_TO_BUYER` sets the payment `REFUNDED` and the transaction `REFUNDED` (with `refunded_at`); `RESUME_TRANSACTION` restores `pre_dispute_status` and leaves the payment `SECURED`. `pre_dispute_status` is cleared afterwards. A secured payment must exist, otherwise the whole call rolls back. It requires an `Idempotency-Key`.
- **Audit on resolve:** `DISPUTE_RESOLVED` (parties see it), `PAYMENT_RELEASED` or `PAYMENT_REFUNDED` (parties see it), and `ADMIN_NOTE_ADDED` with `ADMIN` visibility when an internal note was supplied. The public summary is the dispute's `resolution_summary`; internal notes are `ADMIN_INTERNAL` rows that `dispute_view` never returns.
- **Admin access logging.** `fn_admin_case_file` calls `fn_log_admin_access` to write `PARTY_INFO_VIEWED` (`ADMIN` visibility, actor type `ADMIN`) every time the case file opens. Admin views of evidence are logged as `EVIDENCE_VIEWED` by `fn_get_evidence_access` (phase 5). The party timeline filters on `visibility = 'PARTIES'`, so neither appears there. The web case file page does not refetch on window focus, so merely switching tabs does not create audit events.
- **Queue** is oldest first with a keyset cursor on `(created_at, id)`. The cursor encoder from the transaction lists is reused: its `updatedAt` slot carries `createdAt`.
- **Case file** returns buyer and seller name and email, the transaction terms and payment, every available evidence file (inspection and dispute), party statements, internal notes and the full audit timeline including `ADMIN` events.
- **Web.** `/admin/disputes` and `/admin/disputes/:id` sit behind `RequireAdmin` (role from `GET /me`; a non-admin sees an access message). Admins get a "Review disputes" button on the dashboard. The resolve form needs an outcome, a public summary and a confirmation checkbox, and repeats the simulation notice.
