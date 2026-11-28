# MoneyLock MVP: Implementation Tasks

Revision 2. Built as vertical slices. Each phase ends with passing tests and a review checkpoint. **No phase starts without explicit approval.**

Requirement numbers refer to `requirements.md`.

## Phase 0: Foundation ✅ (awaiting review)
- [x] 0.1 npm workspaces monorepo: `apps/web`, `apps/api`, `packages/shared`, `supabase/`
- [x] 0.2 TypeScript (strict), ESLint, Prettier, Vitest in each workspace; root scripts for `dev`, `lint`, `typecheck`, `test`, `build`
- [x] 0.3 `.gitignore`, `.env.example` files, API env validation (Zod, fail fast, names only in errors)
- [x] 0.4 Express skeleton: request ID, redacting logger, helmet, CORS allowlist, body limit, global rate limit, 404 + central error handler, `GET /api/v1/health`
- [x] 0.5 Shared package skeleton: error codes and error schema, health schema, NGN constants
- [x] 0.6 Supabase preparation: server client factory (service role, server only), browser client factory with secret-key guard, `supabase/` folder with config and migration directory
- [x] 0.7 Vite + React + Tailwind skeleton: design tokens, fonts, app shell with simulation notice, landing and 404 pages, typed API client
- [x] 0.8 `vercel.json` + `api/index.ts` entry
- [x] 0.9 GitHub Actions CI: secret-pattern check, lint, typecheck, test, build
- [x] 0.10 Skeleton tests: health, error shape, 404, malformed JSON, security headers, env validation, secret-key guard, app shell render
- **Checkpoint:** app and API run locally; CI green.

## Phase 1: Database foundation and authentication (Req 1, 15)
- [x] 1.1 Migration: enums, `profiles`, sign-up trigger (role `user`, email copy), role-change guard trigger
- [x] 1.2 Migration: all tables from design §5.2 with constraints and indexes
- [x] 1.3 RLS: enable everywhere, party/admin `SELECT` policies, no client writes; `is_admin()`
- [x] 1.4 Append-only triggers on `audit_log` and `dispute_notes`
- [x] 1.5 Documented SQL to grant admin; dev seed without real credentials
- [x] 1.6 API: auth middleware (verify token, load profile), `requireAdmin`, email-verified gate, `GET /me`
- [x] 1.7 Web: Supabase session, sign-up (both confirmation outcomes), sign-in, sign-out, protected routes, token in API client
- [x] 1.8 CI: Supabase integration job (`supabase start`, apply migrations)
- [x] 1.9 Tests: 401/403 paths, RLS cross-user isolation, clients cannot write, role column immutable, audit log append-only

## Phase 2: Create, share, accept (Req 2–5) ✅ (awaiting review)
- [x] 2.1 Shared: transaction state machine, Zod schemas, kobo parsing/formatting (+ exhaustive unit tests)
- [x] 2.2 Idempotency middleware and table cleanup
- [x] 2.3 SQL: `fn_create_transaction` (creator role), `fn_accept_transaction`, `fn_decline_transaction`, `fn_cancel_transaction`
- [x] 2.4 API: create, list (as buyer/seller, filters, cursor), detail with party timeline, public share view, accept, decline, cancel; share rate limit
- [x] 2.5 Web: both dashboards, create form with role choice, transaction page (stepper, next-action card, timeline), copy link, share page with sign-in redirect
- [x] 2.6 Tests: validation 422, creator cannot accept, concurrent accept → one 409, non-party → 404, idempotent create, terms immutable after accept

## Phase 3: Simulated payment and dispatch (Req 6–7) ✅ (awaiting review)
- [x] 3.1 SQL: `fn_simulate_payment`, `fn_mark_dispatched`
- [x] 3.2 API + Web: payment step with simulation copy and success/failure toggle; dispatch form
- [x] 3.3 Tests: only buyer pays, concurrent/duplicate payment → one success, failure keeps `ACCEPTED`, only seller dispatches, no dispatch before payment

## Phase 4: Delivery OTP and courier link (Req 8–9)
- [x] 4.1 OTP generation, AES-256-GCM encryption, expiry, attempt lock, reissue; add `OTP_ENCRYPTION_KEY` to env validation
- [x] 4.2 SQL: OTP issue on dispatch, `fn_get_otp_for_check`, `fn_verify_delivery_otp`, `fn_reissue_otp`, `fn_issue_courier_link`
- [x] 4.3 API: buyer OTP view (`no-store`), reissue, seller verify, courier link issue/revoke, courier view/verify (rate-limited)
- [x] 4.4 Web: buyer handover code card, seller OTP entry, courier page `/d/:token`
- [x] 4.5 Tests: **OTP verification moves to `DELIVERED` only (payment stays `SECURED`, no inspection, no completion)**; wrong code counts; lock at 5; expired; reissue invalidates old; courier link scope and expiry; OTP never in logs

## Phase 5: Inspection, final acceptance, inspection evidence (Req 10, 11, 13)
- [x] 5.1 Storage migration: private `evidence` bucket with size and MIME limits
- [x] 5.2 SQL: `fn_record_inspection`, `fn_final_acceptance`, `fn_register_evidence`, `fn_mark_evidence_available`
- [x] 5.3 API: inspection, final acceptance, evidence upload URL / complete / view URL
- [x] 5.4 Web: inspection question with the two exact options, optional uploads, final acceptance confirmation, completion receipt
- [x] 5.5 Tests: final acceptance blocked before delivery, without `AS_EXPECTED`, by non-buyer; atomic `COMPLETED` + `RELEASED`; evidence type/size/count limits; non-party cannot get URLs

## Phase 6: Disputes (Req 12, 13)
- [x] 6.1 Shared: dispute state machine + tests
- [x] 6.2 SQL: `fn_raise_dispute`, `fn_add_dispute_note` (party statements)
- [x] 6.3 API: raise dispute, dispute view, statements, dispute evidence
- [x] 6.4 Web: **Raise a Dispute** button in allowed states, complaint form, submission confirmation, dispute status tracker, dispute banner
- [x] 6.5 Tests: allowed states per role; one active dispute; dispatch/OTP/final acceptance blocked while disputed; records not editable

## Phase 7: Admin dispute management (Req 14)
- [x] 7.1 SQL: `fn_update_dispute_status`, admin notes, `fn_resolve_dispute` (three outcomes), `fn_log_admin_access`
- [x] 7.2 API: admin queue, case file (party info, evidence, timeline), status update, notes, resolve
- [x] 7.3 Web: admin layout, queue with filters, case view with evidence viewer, resolution dialog
- [x] 7.4 Tests: non-admin 403; admin cannot resolve own transaction; each outcome's transaction and payment state; `RESUME_TRANSACTION` restores pre-dispute status; concurrent resolve → one success; admin views logged

## Phase 8: Polish and release
- [x] 8.1 Landing page, empty states, skeletons, toasts, motion pass
- [x] 8.2 Accessibility and responsive QA (360 / 768 / 1280 px) (implemented with responsive classes and unit tests; not verified in a real browser)
- [x] 8.3 Security review: headers, CORS, rate limits, log redaction, dependency audit (0 vulnerabilities), Redis rate-limit store decision (deferred, documented in README)
- [x] 8.4 (documented in README) Pre-pilot checklist: email confirmation on, SMTP, `REQUIRE_EMAIL_VERIFIED=true`, evidence cleanup job, schedule `fn_purge_idempotency_keys()` daily, EXIF/malware decision
- [ ] 8.5 (skipped: no browsers available) Playwright smoke test of the full flow
- [x] 8.6 README deployment guide and Supabase setup steps written (actual deployment and migration push need live accounts, not done)
