# MoneyLock MVP: Requirements

Revision 2. Incorporates the approved decisions: per-transaction roles, NGN only, TypeScript, delivery OTP Option A (handover code), separate buyer inspection and final acceptance, optional evidence uploads, dispute and admin review workflow.

## Introduction

MoneyLock is a transaction-protection platform for online buyers and sellers. It models an escrow-style workflow so both sides can see where a deal stands and what happens next: agree terms → simulated payment → dispatch → verified delivery → buyer inspection → final acceptance, with disputes reviewed by administrators.

**MVP boundary:** every payment operation is simulated. MoneyLock does not collect, move, hold, release or refund real money, does not collect card or bank details, and must never be represented as a licensed escrow service.

## Glossary

| Term | Meaning |
|---|---|
| User | Anyone with an account. Every user can act as a buyer on some transactions and a seller on others. |
| Creator | The user who created a transaction. The creator chooses whether they are the buyer or the seller. |
| Counterparty | The user who accepts a transaction through its share link. They take the other role. |
| Buyer / Seller | Roles held **per transaction**, never per account. |
| Courier | A person delivering on the seller's behalf. Couriers have no account; they use a delivery-only link issued by the seller. |
| Admin | A user whose profile role is `admin`. Assigned out-of-band by the project owner, never through the app. |
| Share link | A URL with an unguessable token that lets one counterparty view and accept a transaction. |
| Courier link | A URL with an unguessable token that only allows delivery-OTP entry for one transaction. |
| Delivery OTP | A 6-digit handover code the buyer gives to the seller or courier at delivery. Proves physical delivery only. |
| Inspection | The buyer's answer to "Is the product you received exactly what you ordered?" |
| Final acceptance | The buyer's explicit confirmation that triggers completion and simulated payment release. |
| Simulated payment | A record that represents a payment state. No payment processor is called. |
| Evidence | Optional photos or videos attached to an inspection or dispute. |
| Active dispute | A dispute whose status is not `RESOLVED`. |
| Kobo | Integer minor unit of NGN. ₦1 = 100 kobo. |

## Requirement 1: Registration and authentication

**User story:** As a visitor, I want to create an account and sign in securely, so that my transactions are tied to my identity.

1. WHEN a visitor submits sign-up with a valid email, password (min 8 chars) and full name (2–80 chars) THEN the system SHALL create an account through Supabase Auth and a matching profile with role `user`.
2. WHEN sign-up input is invalid THEN the system SHALL show field-level errors and SHALL NOT create an account.
3. WHEN a user signs in with valid credentials THEN the system SHALL start a session and route them to their dashboard.
4. WHEN credentials are wrong THEN the system SHALL show a generic error that does not reveal whether the email exists.
5. No user SHALL be able to set or change any profile role, including their own, through the app or API.
6. WHEN an API request has a missing, expired or invalid token THEN the API SHALL respond `401`.
7. WHEN an authenticated user calls an endpoint they are not authorised for THEN the API SHALL respond `403`, or `404` where confirming the resource exists would leak data.
8. Users SHALL be able to sign out, which ends the session on the client.
9. **Email confirmation:** during MVP development, Supabase email confirmation SHALL be disabled. The system SHALL support enabling it without code changes:
   - The sign-up UI SHALL handle both outcomes: an immediate session, or a "check your email" state.
   - The API SHALL honour a `REQUIRE_EMAIL_VERIFIED` setting. WHEN it is `true` AND the user's email is unconfirmed THEN protected endpoints SHALL respond `403 EMAIL_NOT_VERIFIED`.

## Requirement 2: Dashboards

**User story:** As a user, I want separate views of what I'm selling and what I'm buying, so that I can see what needs my action.

1. Every user SHALL have access to both a Selling dashboard (transactions where they are seller) and a Buying dashboard (transactions where they are buyer).
2. Each list item SHALL show title, amount in NGN, counterparty display name, current status and last-updated time.
3. Each dashboard SHALL highlight transactions awaiting the current user's action (for example "Pay now", "Mark dispatched", "Inspect product", "Dispute under review").
4. Lists SHALL support filtering by status and SHALL paginate.
5. Users SHALL NOT see transactions they are not a party to.

## Requirement 3: Create a transaction

**User story:** As a buyer or seller, I want to set out the deal terms, so that the other party can review and accept them.

1. WHEN a user creates a transaction THEN they SHALL choose their role (`BUYER` or `SELLER`) and provide: title (3–120 chars), description (≤ 2000 chars), price in NGN, delivery method (`COURIER`, `SELLER_DELIVERY`, `PICKUP`), delivery notes (≤ 500 chars, optional), and estimated delivery time (1–60 days).
2. Price SHALL be ≥ ₦100 and ≤ ₦10,000,000 and SHALL be stored as integer kobo. The system SHALL NOT use floating-point arithmetic for money anywhere, including input parsing.
3. Currency SHALL be `NGN`; any other value SHALL be rejected.
4. WHEN input fails validation THEN the API SHALL respond `422` with per-field errors and SHALL NOT create a record.
5. WHEN created THEN the transaction status SHALL be `PENDING_ACCEPTANCE` with the creator bound to their chosen role and the other role empty.
6. A duplicate create request with the same idempotency key SHALL return the original result and SHALL NOT create a second transaction.
7. Terms (title, description, price, delivery details) SHALL be immutable once the counterparty accepts.

## Requirement 4: Shareable transaction link

**User story:** As the creator, I want a link I can send to the other party, so that they can review the deal.

1. WHEN a transaction is created THEN the system SHALL generate a share token with at least 128 bits of randomness, distinct from the transaction ID.
2. The creator SHALL be able to copy the share link from the transaction page.
3. WHEN anyone opens a valid share link THEN the system SHALL show a public summary: title, description, price, delivery terms, the creator's display name and role, and status. It SHALL NOT show email, phone or internal IDs.
4. WHEN the token is unknown THEN the system SHALL show a "not found" page.
5. The public share endpoint SHALL be rate limited.

## Requirement 5: Counterparty reviews and accepts

**User story:** As the counterparty, I want to review and explicitly accept the terms, so that we both agree before any payment.

1. WHEN an unauthenticated visitor tries to accept THEN the system SHALL ask them to sign in or sign up, then return them to the same link.
2. WHEN an authenticated user who is not the creator accepts a `PENDING_ACCEPTANCE` transaction and ticks the terms checkbox THEN the system SHALL bind them to the empty role, record `accepted_at`, and move status to `ACCEPTED`.
3. The creator SHALL NOT be able to accept their own transaction.
4. WHEN a transaction already has both parties THEN no other user SHALL be able to accept it (`409`).
5. WHEN two users accept at the same moment THEN exactly one SHALL succeed and the other SHALL receive `409`.
6. A signed-in non-creator SHALL be able to decline. Declining is recorded in the audit log, does not bind the user, and leaves the transaction `PENDING_ACCEPTANCE`.
7. The creator SHALL be able to cancel while `PENDING_ACCEPTANCE`. Either party SHALL be able to cancel while `ACCEPTED` (before payment).

## Requirement 6: Simulated payment

**User story:** As a buyer, I want to "pay" so the seller knows to dispatch, without real money moving in this MVP.

1. WHEN the buyer triggers payment on an `ACCEPTED` transaction THEN the system SHALL create a simulated payment with a reference like `SIM-XXXXXXXX`, set payment status `SECURED`, and move the transaction to `PAYMENT_SECURED`.
2. The payment step SHALL be labelled "Simulated payment" and SHALL state that no real money is charged, held or transferred.
3. The system SHALL support a simulated failure outcome that records a `FAILED` payment attempt and leaves the transaction `ACCEPTED`.
4. Only the buyer SHALL be able to pay. A second successful payment on the same transaction SHALL be impossible (`409`), including under concurrent or repeated requests.
5. The system SHALL NOT collect card numbers, bank details or any real payment credentials.

## Requirement 7: Dispatch

**User story:** As a seller, I want to mark an order as dispatched with tracking info, so the buyer knows it is on its way.

1. WHEN the seller marks a `PAYMENT_SECURED` transaction as dispatched, optionally with carrier name (≤ 80 chars) and tracking reference (≤ 80 chars) THEN the system SHALL move status to `DISPATCHED`, record `dispatched_at`, and issue the delivery OTP.
2. Only the seller SHALL be able to mark dispatch.

## Requirement 8: Delivery OTP verification (Option A, handover code)

**User story:** As a buyer, I want delivery verified by a code only I can give, so that "delivered" means it actually reached me.

1. WHEN a transaction becomes `DISPATCHED` THEN the system SHALL generate a 6-digit OTP using a cryptographically secure random source, store it encrypted (never in plaintext), and set a 7-day expiry.
2. Only the buyer SHALL be able to view the OTP, on their transaction page.
3. The buyer gives the OTP to the seller or courier at handover. The seller (from their transaction page) or a courier (through a courier link, Requirement 9) enters it.
4. WHEN the correct, unexpired OTP is entered THEN the system SHALL mark the OTP consumed, record `delivered_at`, and move the transaction to `DELIVERED`.
5. **Successful OTP verification confirms physical delivery only.** It SHALL NOT record an inspection result, SHALL NOT count as final acceptance, SHALL NOT complete the transaction and SHALL NOT release the simulated payment.
6. WHEN an incorrect or expired OTP is entered THEN the system SHALL reject it with a clear message and increment the failed-attempt counter.
7. After 5 failed attempts the OTP SHALL lock. The buyer SHALL be able to issue a replacement code, which invalidates the old one and resets the counter.
8. OTP comparison SHALL be constant-time. OTPs SHALL NOT appear in logs, error messages or audit metadata.
9. OTP entry SHALL be blocked while the transaction is `DISPUTED`.

## Requirement 9: Courier delivery link

**User story:** As a seller using a courier, I want to give the courier a limited link, so they can verify handover without access to my account.

1. WHEN the transaction is `DISPATCHED` THEN the seller SHALL be able to generate a courier link. Generating a new link SHALL revoke any previous one.
2. The courier link token SHALL have at least 128 bits of randomness and SHALL be stored only as a hash.
3. The courier page SHALL show only the transaction title, the buyer's first name, and an OTP entry field. It SHALL NOT show price, address details, contact details or any action other than OTP entry.
4. The courier link SHALL stop working once the OTP is consumed, the transaction leaves `DISPATCHED`, the seller revokes it, or it expires (7 days).
5. The courier endpoint SHALL be rate limited and SHALL share the OTP failed-attempt counter.
6. OTP verifications through a courier link SHALL be recorded in the audit log with actor type `COURIER_LINK`.

## Requirement 10: Buyer product inspection

**User story:** As a buyer, after delivery I want to say whether the product is what I ordered, so that the seller is only paid when I'm satisfied.

1. WHEN a transaction is `DELIVERED` THEN the buyer SHALL be shown the question **"Is the product you received exactly what you ordered?"** with two options:
   - **"Yes, product received as expected."**
   - **"No, there's a problem."**
2. Inspection SHALL be a separate step from OTP verification, recorded as its own audit event with its own timestamp.
3. WHEN the buyer selects "Yes" THEN the system SHALL record inspection result `AS_EXPECTED`, offer optional evidence upload (Requirement 13), and present the final acceptance step (Requirement 11). The transaction SHALL remain `DELIVERED` until final acceptance.
4. WHEN the buyer selects "No" THEN the system SHALL record inspection result `PROBLEM_REPORTED` and take the buyer directly to the dispute form (Requirement 12) with a prominent **Raise a Dispute** button.
5. While the transaction is `DELIVERED` and no dispute exists, the buyer MAY change their inspection answer. Each answer is recorded in the audit log.
6. Only the buyer SHALL be able to record an inspection.

## Requirement 11: Final acceptance and completion

**User story:** As a buyer, I want a deliberate final step before the seller is paid, so that I can't release payment by accident.

1. The final acceptance screen SHALL summarise the transaction and require the buyer to tick: "I confirm I received the product as described and I agree to release the simulated payment to the seller."
2. WHEN the buyer submits final acceptance THEN the system SHALL move the transaction to `COMPLETED` and the simulated payment to `RELEASED` **only if all** of the following hold:
   - status is `DELIVERED` (so delivery OTP was verified);
   - the latest inspection result is `AS_EXPECTED`;
   - no active dispute exists;
   - the request comes from the buyer.
   Otherwise the API SHALL respond `409` with a code naming the unmet condition.
3. Completion and payment release SHALL happen in one atomic database operation.
4. The system SHALL NOT complete a transaction or release payment automatically (no timers, no OTP side effects) in the MVP. Completion happens only through buyer final acceptance or admin dispute resolution.
5. `COMPLETED`, `REFUNDED` and `CANCELLED` SHALL be terminal.

## Requirement 12: Raising a dispute

**User story:** As a buyer, when something is wrong I want an obvious way to complain, so that an administrator reviews it before anyone is paid.

1. A clearly visible **Raise a Dispute** button SHALL be shown to the buyer whenever a dispute can be raised: `PAYMENT_SECURED`, `DISPATCHED` and `DELIVERED`. It SHALL be the primary action after a "No, there's a problem" inspection answer.
2. The seller SHALL also be able to raise a dispute in `DISPATCHED` or `DELIVERED` (for example, the buyer refuses to give the OTP or never completes inspection).
3. The complaint form SHALL contain:
   - category: `NOT_RECEIVED`, `NOT_AS_DESCRIBED`, `DAMAGED`, `WRONG_ITEM`, `INCOMPLETE`, `OTHER`;
   - description (20–2000 chars);
   - optional photo/video attachments (Requirement 13).
4. WHEN a dispute is submitted THEN the system SHALL, atomically:
   - create the dispute with status `OPEN`;
   - store the transaction's prior status;
   - move the transaction to `DISPUTED`;
   - write an audit event.
5. WHEN the dispute is submitted THEN the user SHALL see a confirmation with the dispute reference, and both parties SHALL see a dispute banner on the transaction.
6. While a dispute is active: final acceptance, payment release, dispatch and OTP entry SHALL be blocked, and the transaction SHALL remain `DISPUTED` until an admin resolves it.
7. Only one active dispute SHALL exist per transaction.
8. Both parties SHALL be able to track dispute status (`OPEN`, `UNDER_REVIEW`, `AWAITING_INFORMATION`, `RESOLVED`) and, once resolved, see the outcome and the admin's public resolution summary.
9. While the dispute is active, either party MAY add a written statement (≤ 2000 chars) and evidence.
10. Dispute records, statements and evidence SHALL be preserved after resolution and SHALL NOT be editable or deletable by parties.

## Requirement 13: Optional evidence uploads

**User story:** As a buyer, I want to attach photos or videos, so that the product's condition is on record.

1. Evidence upload SHALL be optional everywhere in the MVP.
2. The buyer MAY attach evidence when recording an inspection. Either party MAY attach evidence to an active dispute.
3. Accepted types: JPEG, PNG, WebP, HEIC images (≤ 10 MB each); MP4, MOV, WebM videos (≤ 50 MB each). Max 10 files per inspection and 10 per party per dispute.
4. The system SHALL validate type and size before issuing an upload URL, and SHALL verify the stored object's size and type after upload before marking it usable.
5. Evidence SHALL be stored in a private bucket. Files SHALL only be viewable through short-lived (≤ 5 min) signed URLs issued by the API to the transaction's parties and to admins.
6. Uploaded evidence SHALL NOT be deletable by parties once attached.
7. Admin views of evidence SHALL be recorded in the audit log.

## Requirement 14: Admin dispute management

**User story:** As an administrator, I want to review complaints with full context and record a decision, so that disputes are resolved fairly and traceably.

1. Only users whose profile role is `admin` SHALL access admin pages and endpoints. Others SHALL receive `403`. The role SHALL be checked against the database on every request.
2. Admin privileges SHALL only be granted by the project owner directly in the database. No API endpoint or UI SHALL grant, request or change roles.
3. Admins SHALL be able to:
   - list disputes, filtered by status and category, oldest first by default;
   - view a dispute with: complaint, statements, evidence (inline preview through signed URLs), full transaction terms, payment and delivery timestamps, inspection result, and the transaction audit timeline;
   - view buyer and seller information: display name, email, account creation date, and counts of their past transactions and disputes;
   - move dispute status between `OPEN`, `UNDER_REVIEW` and `AWAITING_INFORMATION`;
   - add internal admin notes (visible to admins only);
   - resolve the dispute.
4. Resolution SHALL require an outcome and a public resolution summary (20–2000 chars), plus optional internal notes. Outcomes:
   - `RELEASE_TO_SELLER` → transaction `COMPLETED`, simulated payment `RELEASED`;
   - `REFUND_TO_BUYER` → transaction `REFUNDED`, simulated payment `REFUNDED`;
   - `RESUME_TRANSACTION` → transaction returns to its pre-dispute status (for example, a "not received" claim raised while the parcel was in transit). A new dispute may be raised later.
5. An admin SHALL NOT resolve a dispute on a transaction where they are the buyer or seller.
6. Resolution SHALL be atomic and idempotent: a second resolve on a resolved dispute SHALL return `409`.
7. Every admin action (status change, note, resolution, evidence view, party-information view) SHALL be recorded in the audit log with the admin's ID.

## Requirement 15: Audit log and transaction timeline

1. Every state change and important action SHALL write an append-only audit record containing actor ID (or actor type for courier links), actor role in context, action, entity, from/to status, request ID, timestamp and non-sensitive metadata.
2. Audit records SHALL be written in the same database transaction as the change they describe.
3. Audit records SHALL NOT be updatable or deletable through any role used by the app.
4. Parties SHALL see a human-readable timeline of their transaction's events. Admin-only events (internal notes, evidence views) SHALL NOT appear in party timelines.
5. Audit metadata SHALL NOT contain OTPs, tokens, passwords or full evidence URLs.

## Non-functional requirements

### Security
- Supabase Row Level Security enabled on every table, deny by default. Client roles get no direct write access.
- The service-role key and every other privileged secret live only in server environment variables. They are never prefixed `VITE_`, never sent to the browser, never logged, never committed. The repository is public, so this is enforced by `.gitignore`, env validation and CI checks.
- The browser bundle SHALL refuse to start with a key that looks like a secret/service-role key.
- The API validates its environment at startup and refuses to boot if a required variable is missing or malformed.
- All API input validated with shared Zod schemas; unknown fields rejected.
- Helmet security headers, CORS allowlist, JSON body limit, rate limits on public and token-based endpoints.
- Mutating endpoints that create money-relevant records accept an `Idempotency-Key` header.
- Tokens (share, courier) have ≥ 128 bits of randomness; courier tokens are stored hashed.
- Errors return a stable JSON shape without stack traces, SQL or internal details in production.

### Reliability and integrity
- Every workflow transition runs in a single database transaction with a row lock, so concurrent or duplicate requests cannot skip stages or apply twice.
- The state machine is defined once in the shared package (for UI and tests) and enforced authoritatively in the database.
- Money stored as `bigint` kobo with currency fixed to `NGN`.

### UX and accessibility
- Modern, premium fintech look: clean layout, professional typography, subtle motion.
- Mobile-first, responsive from 360 px.
- WCAG 2.1 AA contrast, keyboard navigable, visible focus states, `prefers-reduced-motion` respected.
- Every async action shows loading, success and error states.

### Compliance and honesty
- Persistent notice in the app shell: payments are simulated and no real money is processed or held.
- Copy says "escrow-style protection workflow". It SHALL NOT say "licensed escrow", "we hold your funds" or similar.

### Testing
- Unit tests for the transaction and dispute state machines (every allowed and forbidden transition for every actor).
- API integration tests for: the happy path through final acceptance; OTP verification not completing the transaction; final acceptance blocked without inspection or with an active dispute; every dispute outcome; authorisation failures; concurrent accept, payment and resolution.
- Database tests for RLS isolation and append-only audit log.
- CI runs lint, typecheck, tests and build on every push and pull request.

## Out of scope for MVP
Real payments or payouts, KYC, platform fees, chat between parties, email/SMS notifications, automatic release timers, multi-currency, courier accounts, malware scanning and metadata stripping of evidence (noted as pre-pilot hardening), mobile apps.
