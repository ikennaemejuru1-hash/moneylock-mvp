-- Phase 1.3 and 1.4: row level security, grants, append-only tables.

-- Helpers. SECURITY DEFINER so policies can read profiles and transactions without recursion.
create function public.is_admin()
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select exists (select 1 from public.profiles where id = auth.uid() and role = 'admin');
$$;

create function public.is_transaction_party(txn uuid)
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select exists (
    select 1 from public.transactions
    where id = txn and auth.uid() in (buyer_id, seller_id)
  );
$$;

create function public.is_dispute_party(dsp uuid)
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select exists (
    select 1 from public.disputes d
    join public.transactions t on t.id = d.transaction_id
    where d.id = dsp and auth.uid() in (t.buyer_id, t.seller_id)
  );
$$;

revoke all on function public.is_admin(), public.is_transaction_party(uuid), public.is_dispute_party(uuid)
  from public;
grant execute on function public.is_admin(), public.is_transaction_party(uuid), public.is_dispute_party(uuid)
  to authenticated, service_role;

-- Grants: start from nothing. Clients get SELECT only (further limited by RLS).
revoke all on all tables in schema public from anon, authenticated, service_role;
alter default privileges in schema public revoke all on tables from anon, authenticated, service_role;

grant select on public.profiles, public.transactions, public.simulated_payments,
  public.disputes, public.dispute_notes, public.evidence_files, public.audit_log
  to authenticated;

grant select, insert, update, delete on public.profiles, public.transactions,
  public.simulated_payments, public.delivery_otps, public.courier_links, public.disputes,
  public.evidence_files, public.idempotency_keys
  to service_role;
-- service_role cannot change profiles.role: the guard trigger rejects it.
-- Append-only tables: no UPDATE or DELETE privilege for anyone but the owner (and a trigger).
grant select, insert on public.dispute_notes, public.audit_log to service_role;
grant usage on all sequences in schema public to service_role;

alter table public.profiles enable row level security;
alter table public.transactions enable row level security;
alter table public.simulated_payments enable row level security;
alter table public.delivery_otps enable row level security;
alter table public.courier_links enable row level security;
alter table public.disputes enable row level security;
alter table public.dispute_notes enable row level security;
alter table public.evidence_files enable row level security;
alter table public.audit_log enable row level security;
alter table public.idempotency_keys enable row level security;

-- delivery_otps, courier_links, idempotency_keys: no client policies at all.

create policy profiles_select_own on public.profiles
  for select to authenticated using (id = auth.uid() or public.is_admin());

create policy transactions_select on public.transactions
  for select to authenticated using (auth.uid() in (buyer_id, seller_id) or public.is_admin());

create policy simulated_payments_select on public.simulated_payments
  for select to authenticated
  using (public.is_transaction_party(transaction_id) or public.is_admin());

create policy disputes_select on public.disputes
  for select to authenticated
  using (public.is_transaction_party(transaction_id) or public.is_admin());

create policy evidence_files_select on public.evidence_files
  for select to authenticated
  using (
    (status = 'AVAILABLE' and public.is_transaction_party(transaction_id)) or public.is_admin()
  );

create policy dispute_notes_select on public.dispute_notes
  for select to authenticated
  using (
    (kind = 'PARTY_STATEMENT' and public.is_dispute_party(dispute_id)) or public.is_admin()
  );

create policy audit_log_select on public.audit_log
  for select to authenticated
  using (
    (visibility = 'PARTIES' and transaction_id is not null
      and public.is_transaction_party(transaction_id))
    or public.is_admin()
  );

-- Append-only enforcement (also blocks the table owner).
create function public.reject_mutation()
returns trigger
language plpgsql
as $$
begin
  raise exception '% on % is not allowed: table is append-only', tg_op, tg_table_name
    using errcode = '42501';
end;
$$;

create trigger audit_log_append_only
  before update or delete on public.audit_log
  for each row execute function public.reject_mutation();
create trigger audit_log_no_truncate
  before truncate on public.audit_log
  for each statement execute function public.reject_mutation();
create trigger dispute_notes_append_only
  before update or delete on public.dispute_notes
  for each row execute function public.reject_mutation();
create trigger dispute_notes_no_truncate
  before truncate on public.dispute_notes
  for each statement execute function public.reject_mutation();
