-- Phase 1.2: core tables, constraints and indexes (design section 5.2).

create table public.transactions (
  id uuid primary key default gen_random_uuid(),
  reference text not null unique,
  share_token text not null unique,
  creator_id uuid not null references public.profiles (id),
  creator_role public.party_role not null,
  seller_id uuid references public.profiles (id),
  buyer_id uuid references public.profiles (id),
  title text not null check (char_length(title) between 3 and 120),
  description text not null check (char_length(description) <= 2000),
  amount_kobo bigint not null check (amount_kobo between 10000 and 1000000000),
  currency char(3) not null default 'NGN' check (currency = 'NGN'),
  delivery_method public.delivery_method not null,
  delivery_notes text check (char_length(delivery_notes) <= 500),
  est_delivery_days int not null check (est_delivery_days between 1 and 60),
  status public.txn_status not null default 'PENDING_ACCEPTANCE',
  pre_dispute_status public.txn_status,
  carrier text,
  tracking_ref text,
  inspection_result public.inspection_result,
  inspected_at timestamptz,
  accepted_at timestamptz,
  paid_at timestamptz,
  dispatched_at timestamptz,
  delivered_at timestamptz,
  completed_at timestamptz,
  cancelled_at timestamptz,
  refunded_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint transactions_distinct_parties check (buyer_id is distinct from seller_id),
  constraint transactions_creator_is_party check (
    (creator_role = 'SELLER' and seller_id = creator_id)
    or (creator_role = 'BUYER' and buyer_id = creator_id)
  ),
  constraint transactions_parties_set check (
    status in ('PENDING_ACCEPTANCE', 'CANCELLED')
    or (buyer_id is not null and seller_id is not null)
  )
);
create index transactions_seller_idx on public.transactions (seller_id, status, updated_at);
create index transactions_buyer_idx on public.transactions (buyer_id, status, updated_at);

create table public.simulated_payments (
  id uuid primary key default gen_random_uuid(),
  transaction_id uuid not null references public.transactions (id),
  reference text not null unique,
  amount_kobo bigint not null check (amount_kobo > 0),
  currency char(3) not null default 'NGN' check (currency = 'NGN'),
  status public.payment_status not null,
  created_at timestamptz not null default now(),
  released_at timestamptz,
  refunded_at timestamptz
);
create unique index simulated_payments_one_active_idx
  on public.simulated_payments (transaction_id) where status <> 'FAILED';

create table public.delivery_otps (
  transaction_id uuid primary key references public.transactions (id),
  code_ciphertext text not null,
  issued_at timestamptz not null default now(),
  expires_at timestamptz not null,
  failed_attempts int not null default 0 check (failed_attempts >= 0),
  locked_at timestamptz,
  consumed_at timestamptz
);

create table public.courier_links (
  id uuid primary key default gen_random_uuid(),
  transaction_id uuid not null references public.transactions (id),
  token_hash text not null unique,
  created_by uuid not null references public.profiles (id),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  revoked_at timestamptz,
  used_at timestamptz
);
create unique index courier_links_one_active_idx
  on public.courier_links (transaction_id) where revoked_at is null and used_at is null;

create table public.disputes (
  id uuid primary key default gen_random_uuid(),
  reference text not null unique,
  transaction_id uuid not null references public.transactions (id),
  raised_by uuid not null references public.profiles (id),
  raised_by_role public.party_role not null,
  category public.dispute_category not null,
  description text not null check (char_length(description) between 20 and 2000),
  status public.dispute_status not null default 'OPEN',
  outcome public.dispute_outcome,
  resolution_summary text,
  resolved_by uuid references public.profiles (id),
  resolved_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint disputes_resolved_consistency check (
    (status = 'RESOLVED') = (outcome is not null and resolution_summary is not null)
  )
);
create unique index disputes_one_active_idx
  on public.disputes (transaction_id) where status <> 'RESOLVED';
create index disputes_status_idx on public.disputes (status, created_at);

create table public.dispute_notes (
  id uuid primary key default gen_random_uuid(),
  dispute_id uuid not null references public.disputes (id),
  author_id uuid not null references public.profiles (id),
  kind public.dispute_note_kind not null,
  body text not null check (char_length(body) between 1 and 2000),
  created_at timestamptz not null default now()
);

create table public.evidence_files (
  id uuid primary key default gen_random_uuid(),
  transaction_id uuid not null references public.transactions (id),
  dispute_id uuid references public.disputes (id),
  uploader_id uuid not null references public.profiles (id),
  context public.evidence_context not null,
  storage_path text not null unique,
  mime_type text not null,
  size_bytes bigint not null check (size_bytes > 0),
  original_name text not null check (char_length(original_name) <= 200),
  status public.evidence_status not null default 'PENDING_UPLOAD',
  created_at timestamptz not null default now(),
  verified_at timestamptz,
  constraint evidence_context_matches_dispute check ((context = 'DISPUTE') = (dispute_id is not null))
);
create index evidence_files_transaction_idx on public.evidence_files (transaction_id);
create index evidence_files_dispute_idx on public.evidence_files (dispute_id);

create table public.audit_log (
  id bigint generated always as identity primary key,
  transaction_id uuid,
  dispute_id uuid,
  actor_type public.actor_type not null,
  actor_id uuid,
  actor_party_role public.party_role,
  action text not null,
  from_status public.txn_status,
  to_status public.txn_status,
  visibility text not null default 'PARTIES' check (visibility in ('PARTIES', 'ADMIN')),
  metadata jsonb not null default '{}',
  request_id text,
  created_at timestamptz not null default now()
);
create index audit_log_transaction_idx on public.audit_log (transaction_id, created_at);

create table public.idempotency_keys (
  user_id uuid not null,
  key uuid not null,
  endpoint text not null,
  request_hash text not null,
  response_status int,
  response_body jsonb,
  created_at timestamptz not null default now(),
  primary key (user_id, key)
);
