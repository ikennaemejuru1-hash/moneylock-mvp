-- Phase 2: idempotency, read helpers and the create / accept / decline / cancel workflow.
--
-- Conventions (design section 5.4):
--  * Every workflow function is SECURITY DEFINER with a pinned search_path and is executable
--    by service_role only. The API passes the acting user id; the function re-checks it.
--  * Rows are locked with FOR UPDATE before any check, so concurrent callers queue.
--  * Failures raise P0001 with a message 'ML:<CODE>' which the API maps to an HTTP status.
--  * The audit record is written in the same function as the change.
--  * Every function returns jsonb (snake_case keys) so the API has one mapping path.

-- Internal helpers (not callable by API roles) -------------------------------------------

create function public.write_audit(
  p_txn uuid,
  p_actor uuid,
  p_party public.party_role,
  p_action text,
  p_from public.txn_status,
  p_to public.txn_status,
  p_metadata jsonb default '{}'
)
returns void
language sql
security definer
set search_path = public, pg_temp
as $$
  insert into public.audit_log
    (transaction_id, actor_type, actor_id, actor_party_role, action, from_status, to_status, metadata)
  values (p_txn, 'USER', p_actor, p_party, p_action, p_from, p_to, p_metadata);
$$;

create function public.party_role_of(t public.transactions, p_actor uuid)
returns public.party_role
language sql
immutable
as $$
  select case
    when t.buyer_id = p_actor then 'BUYER'::public.party_role
    when t.seller_id = p_actor then 'SELLER'::public.party_role
  end;
$$;

create function public.txn_summary(t public.transactions)
returns jsonb
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select jsonb_build_object(
    'id', t.id,
    'reference', t.reference,
    'title', t.title,
    'amount_kobo', t.amount_kobo,
    'currency', t.currency,
    'status', t.status,
    'creator_id', t.creator_id,
    'creator_role', t.creator_role,
    'seller_id', t.seller_id,
    'buyer_id', t.buyer_id,
    'seller_name', (select p.full_name from public.profiles p where p.id = t.seller_id),
    'buyer_name', (select p.full_name from public.profiles p where p.id = t.buyer_id),
    'created_at', t.created_at,
    'updated_at', t.updated_at
  );
$$;

-- Full view for a party. The share token is only included for the creator.
create function public.txn_view(p_txn uuid, p_actor uuid)
returns jsonb
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select public.txn_summary(t) || jsonb_build_object(
    'description', t.description,
    'delivery_method', t.delivery_method,
    'delivery_notes', t.delivery_notes,
    'est_delivery_days', t.est_delivery_days,
    'share_token', case when t.creator_id = p_actor then t.share_token end,
    'carrier', t.carrier,
    'tracking_ref', t.tracking_ref,
    'accepted_at', t.accepted_at,
    'paid_at', t.paid_at,
    'dispatched_at', t.dispatched_at,
    'cancelled_at', t.cancelled_at,
    'payment', (
      select jsonb_build_object(
        'reference', sp.reference, 'status', sp.status,
        'amount_kobo', sp.amount_kobo, 'created_at', sp.created_at)
      from public.simulated_payments sp
      where sp.transaction_id = t.id
      order by (sp.status <> 'FAILED') desc, sp.created_at desc, sp.id desc
      limit 1
    ),
    'failed_payment_attempts', (
      select count(*) from public.simulated_payments sp
      where sp.transaction_id = t.id and sp.status = 'FAILED'
    ),
    'timeline', coalesce((
      select jsonb_agg(jsonb_build_object(
        'action', a.action,
        'from_status', a.from_status,
        'to_status', a.to_status,
        'actor_party_role', a.actor_party_role,
        'created_at', a.created_at
      ) order by a.id)
      from public.audit_log a
      where a.transaction_id = t.id and a.visibility = 'PARTIES'
    ), '[]'::jsonb)
  )
  from public.transactions t
  where t.id = p_txn;
$$;

revoke all on function
  public.write_audit(uuid, uuid, public.party_role, text, public.txn_status, public.txn_status, jsonb),
  public.party_role_of(public.transactions, uuid),
  public.txn_summary(public.transactions),
  public.txn_view(uuid, uuid)
  from public;

-- Terms immutability (Req 3.7) -------------------------------------------------------------

-- Once the counterparty has accepted, the agreed terms can never change, whoever tries.
create function public.guard_transaction_terms()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
begin
  if old.accepted_at is not null and (
    new.title is distinct from old.title
    or new.description is distinct from old.description
    or new.amount_kobo is distinct from old.amount_kobo
    or new.currency is distinct from old.currency
    or new.delivery_method is distinct from old.delivery_method
    or new.delivery_notes is distinct from old.delivery_notes
    or new.est_delivery_days is distinct from old.est_delivery_days
    or new.creator_id is distinct from old.creator_id
    or new.creator_role is distinct from old.creator_role
    or new.buyer_id is distinct from old.buyer_id
    or new.seller_id is distinct from old.seller_id
  ) then
    raise exception 'Transaction terms cannot be changed after acceptance'
      using errcode = '42501';
  end if;
  return new;
end;
$$;

create trigger transactions_terms_immutable
  before update on public.transactions
  for each row execute function public.guard_transaction_terms();

-- Idempotency (design section 8.5) --------------------------------------------------------

-- Returns {state: new | replay | mismatch | in_progress, status, body}. Keys older than 24 h
-- are treated as expired. A concurrent duplicate waits on the unique index, then sees the row.
create function public.fn_claim_idempotency_key(
  p_user uuid, p_key uuid, p_endpoint text, p_request_hash text
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  r public.idempotency_keys;
  inserted int;
begin
  delete from public.idempotency_keys
   where user_id = p_user and key = p_key and created_at < now() - interval '24 hours';

  insert into public.idempotency_keys (user_id, key, endpoint, request_hash)
  values (p_user, p_key, p_endpoint, p_request_hash)
  on conflict (user_id, key) do nothing;
  get diagnostics inserted = row_count;
  if inserted = 1 then
    return jsonb_build_object('state', 'new');
  end if;

  select * into r from public.idempotency_keys where user_id = p_user and key = p_key;
  if r.endpoint <> p_endpoint or r.request_hash <> p_request_hash then
    return jsonb_build_object('state', 'mismatch');
  end if;
  if r.response_status is null then
    return jsonb_build_object('state', 'in_progress');
  end if;
  return jsonb_build_object('state', 'replay', 'status', r.response_status, 'body', r.response_body);
end;
$$;

create function public.fn_complete_idempotency_key(
  p_user uuid, p_key uuid, p_status int, p_body jsonb
)
returns void
language sql
security definer
set search_path = public, pg_temp
as $$
  update public.idempotency_keys
     set response_status = p_status, response_body = p_body
   where user_id = p_user and key = p_key and response_status is null;
$$;

-- Frees a key whose request failed, so the client can retry with the same key.
create function public.fn_release_idempotency_key(p_user uuid, p_key uuid)
returns void
language sql
security definer
set search_path = public, pg_temp
as $$
  delete from public.idempotency_keys
   where user_id = p_user and key = p_key and response_status is null;
$$;

-- Scheduled cleanup. Returns the number of rows removed.
create function public.fn_purge_idempotency_keys(p_older_than interval default interval '24 hours')
returns int
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  n int;
begin
  delete from public.idempotency_keys where created_at < now() - p_older_than;
  get diagnostics n = row_count;
  return n;
end;
$$;

-- Reads -----------------------------------------------------------------------------------

-- Null when the actor is not a party (the API answers 404).
create function public.fn_get_transaction(p_txn uuid, p_actor uuid)
returns jsonb
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select public.txn_view(t.id, p_actor)
  from public.transactions t
  where t.id = p_txn and p_actor in (t.buyer_id, t.seller_id);
$$;

-- Keyset pagination on (updated_at desc, id desc). Returns {items, has_more}.
create function public.fn_list_transactions(
  p_actor uuid,
  p_as public.party_role,
  p_status public.txn_status default null,
  p_cursor_ts timestamptz default null,
  p_cursor_id uuid default null,
  p_limit int default 20
)
returns jsonb
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  with page as (
    select t.id, t.updated_at
    from public.transactions t
    where ((p_as = 'BUYER' and t.buyer_id = p_actor) or (p_as = 'SELLER' and t.seller_id = p_actor))
      and (p_status is null or t.status = p_status)
      and (p_cursor_ts is null or (t.updated_at, t.id) < (p_cursor_ts, p_cursor_id))
    order by t.updated_at desc, t.id desc
    limit least(greatest(p_limit, 1), 50) + 1
  ), numbered as (
    select page.*, row_number() over (order by page.updated_at desc, page.id desc) as rn
    from page
  )
  select jsonb_build_object(
    'items', coalesce(
      jsonb_agg(public.txn_summary(tt) order by n.rn) filter (where n.rn <= least(greatest(p_limit, 1), 50)),
      '[]'::jsonb),
    'has_more', coalesce(bool_or(n.rn > least(greatest(p_limit, 1), 50)), false)
  )
  from numbered n
  join public.transactions tt on tt.id = n.id;
$$;

-- Public summary for a share link. No emails or internal ids. Null when the token is unknown.
create function public.fn_get_share(p_share_token text)
returns jsonb
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select jsonb_build_object(
    'title', t.title,
    'description', t.description,
    'amount_kobo', t.amount_kobo,
    'currency', t.currency,
    'delivery_method', t.delivery_method,
    'delivery_notes', t.delivery_notes,
    'est_delivery_days', t.est_delivery_days,
    'status', t.status,
    'creator_name', (select p.full_name from public.profiles p where p.id = t.creator_id),
    'creator_role', t.creator_role
  )
  from public.transactions t
  where t.share_token = p_share_token;
$$;

-- Workflow --------------------------------------------------------------------------------

create function public.fn_create_transaction(
  p_actor uuid,
  p_creator_role public.party_role,
  p_title text,
  p_description text,
  p_amount_kobo bigint,
  p_delivery_method public.delivery_method,
  p_delivery_notes text,
  p_est_delivery_days int,
  p_reference text,
  p_share_token text
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  t public.transactions;
begin
  insert into public.transactions (
    reference, share_token, creator_id, creator_role, seller_id, buyer_id, title, description,
    amount_kobo, delivery_method, delivery_notes, est_delivery_days
  ) values (
    p_reference, p_share_token, p_actor, p_creator_role,
    case when p_creator_role = 'SELLER' then p_actor end,
    case when p_creator_role = 'BUYER' then p_actor end,
    p_title, p_description, p_amount_kobo, p_delivery_method,
    nullif(p_delivery_notes, ''), p_est_delivery_days
  ) returning * into t;

  perform public.write_audit(t.id, p_actor, p_creator_role, 'TRANSACTION_CREATED',
    null, t.status, jsonb_build_object('creator_role', p_creator_role));
  return public.txn_view(t.id, p_actor);
end;
$$;

create function public.fn_accept_transaction(p_share_token text, p_actor uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  t public.transactions;
  v_role public.party_role;
begin
  select * into t from public.transactions where share_token = p_share_token for update;
  if not found then raise exception 'ML:NOT_FOUND'; end if;
  if t.creator_id = p_actor then raise exception 'ML:FORBIDDEN'; end if;
  if t.buyer_id is not null and t.seller_id is not null then
    raise exception 'ML:ALREADY_ACCEPTED';
  end if;
  if t.status <> 'PENDING_ACCEPTANCE' then raise exception 'ML:INVALID_TRANSITION'; end if;

  v_role := case when t.creator_role = 'SELLER' then 'BUYER' else 'SELLER' end;
  update public.transactions
     set buyer_id = case when v_role = 'BUYER' then p_actor else buyer_id end,
         seller_id = case when v_role = 'SELLER' then p_actor else seller_id end,
         status = 'ACCEPTED',
         accepted_at = now(),
         updated_at = now()
   where id = t.id;

  perform public.write_audit(t.id, p_actor, v_role, 'TRANSACTION_ACCEPTED',
    'PENDING_ACCEPTANCE', 'ACCEPTED');
  return public.txn_view(t.id, p_actor);
end;
$$;

-- Declining does not bind the user and leaves the transaction PENDING_ACCEPTANCE.
create function public.fn_decline_transaction(p_share_token text, p_actor uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  t public.transactions;
begin
  select * into t from public.transactions where share_token = p_share_token for update;
  if not found then raise exception 'ML:NOT_FOUND'; end if;
  if t.creator_id = p_actor then raise exception 'ML:FORBIDDEN'; end if;
  if t.buyer_id is not null and t.seller_id is not null then
    raise exception 'ML:ALREADY_ACCEPTED';
  end if;
  if t.status <> 'PENDING_ACCEPTANCE' then raise exception 'ML:INVALID_TRANSITION'; end if;

  perform public.write_audit(t.id, p_actor, null, 'TRANSACTION_DECLINED',
    'PENDING_ACCEPTANCE', 'PENDING_ACCEPTANCE');
  return jsonb_build_object('status', t.status);
end;
$$;

create function public.fn_cancel_transaction(p_txn uuid, p_actor uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  t public.transactions;
begin
  select * into t from public.transactions where id = p_txn for update;
  if not found or (p_actor is distinct from t.buyer_id and p_actor is distinct from t.seller_id) then
    raise exception 'ML:NOT_FOUND';
  end if;
  if t.status = 'PENDING_ACCEPTANCE' then
    if t.creator_id is distinct from p_actor then raise exception 'ML:FORBIDDEN'; end if;
  elsif t.status <> 'ACCEPTED' then
    raise exception 'ML:INVALID_TRANSITION';
  end if;

  update public.transactions
     set status = 'CANCELLED', cancelled_at = now(), updated_at = now()
   where id = t.id;

  perform public.write_audit(t.id, p_actor, public.party_role_of(t, p_actor),
    'TRANSACTION_CANCELLED', t.status, 'CANCELLED');
  return public.txn_view(t.id, p_actor);
end;
$$;

revoke all on function
  public.fn_claim_idempotency_key(uuid, uuid, text, text),
  public.fn_complete_idempotency_key(uuid, uuid, int, jsonb),
  public.fn_release_idempotency_key(uuid, uuid),
  public.fn_purge_idempotency_keys(interval),
  public.fn_get_transaction(uuid, uuid),
  public.fn_list_transactions(uuid, public.party_role, public.txn_status, timestamptz, uuid, int),
  public.fn_get_share(text),
  public.fn_create_transaction(uuid, public.party_role, text, text, bigint, public.delivery_method, text, int, text, text),
  public.fn_accept_transaction(text, uuid),
  public.fn_decline_transaction(text, uuid),
  public.fn_cancel_transaction(uuid, uuid)
  from public;
grant execute on function
  public.fn_claim_idempotency_key(uuid, uuid, text, text),
  public.fn_complete_idempotency_key(uuid, uuid, int, jsonb),
  public.fn_release_idempotency_key(uuid, uuid),
  public.fn_purge_idempotency_keys(interval),
  public.fn_get_transaction(uuid, uuid),
  public.fn_list_transactions(uuid, public.party_role, public.txn_status, timestamptz, uuid, int),
  public.fn_get_share(text),
  public.fn_create_transaction(uuid, public.party_role, text, text, bigint, public.delivery_method, text, int, text, text),
  public.fn_accept_transaction(text, uuid),
  public.fn_decline_transaction(text, uuid),
  public.fn_cancel_transaction(uuid, uuid)
  to service_role;
