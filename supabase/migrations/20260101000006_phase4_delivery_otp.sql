-- Phase 4: delivery OTP (handover code) and courier link.
--
-- Crypto happens in the API: the database only ever sees the AES-256-GCM ciphertext of the code
-- and the SHA-256 hash of a courier token. Successful verification moves the transaction to
-- DELIVERED and nothing else: the payment stays SECURED and no inspection is recorded.

-- Transaction view: add delivery timestamp, code state (never the code) and courier link ------

create or replace function public.txn_view(p_txn uuid, p_actor uuid)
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
    'delivered_at', t.delivered_at,
    'cancelled_at', t.cancelled_at,
    'delivery_code', (
      select jsonb_build_object(
        'issued_at', o.issued_at,
        'expires_at', o.expires_at,
        'failed_attempts', o.failed_attempts,
        'locked', o.locked_at is not null,
        'expired', o.expires_at <= now())
      from public.delivery_otps o
      where o.transaction_id = t.id and o.consumed_at is null
    ),
    'courier_link', case when t.seller_id = p_actor then (
      select jsonb_build_object('expires_at', c.expires_at)
      from public.courier_links c
      where c.transaction_id = t.id and c.revoked_at is null and c.used_at is null
        and c.expires_at > now()
    ) end,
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

-- Dispatch now issues the OTP in the same function, so the two cannot get out of step. ---------

drop function public.fn_mark_dispatched(uuid, uuid, text, text);

create function public.fn_mark_dispatched(
  p_txn uuid, p_actor uuid, p_carrier text, p_tracking_ref text, p_otp_ciphertext text
)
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
  if t.seller_id is distinct from p_actor then raise exception 'ML:FORBIDDEN'; end if;
  if t.status <> 'PAYMENT_SECURED' then raise exception 'ML:INVALID_TRANSITION'; end if;
  if p_otp_ciphertext is null or p_otp_ciphertext = '' then raise exception 'ML:BAD_REQUEST'; end if;

  update public.transactions
     set status = 'DISPATCHED',
         carrier = nullif(p_carrier, ''),
         tracking_ref = nullif(p_tracking_ref, ''),
         dispatched_at = now(),
         updated_at = now()
   where id = t.id;

  insert into public.delivery_otps (transaction_id, code_ciphertext, issued_at, expires_at)
  values (t.id, p_otp_ciphertext, clock_timestamp(), now() + interval '7 days');

  perform public.write_audit(t.id, p_actor, 'SELLER', 'DISPATCHED',
    'PAYMENT_SECURED', 'DISPATCHED',
    jsonb_build_object('carrier', nullif(p_carrier, ''), 'tracking_ref', nullif(p_tracking_ref, ''),
      'otp_issued', true));
  return public.txn_view(t.id, p_actor);
end;
$$;

-- Courier link helpers -----------------------------------------------------------------------

-- Returns the transaction behind a courier token if the link is usable now. Unknown token is
-- NOT_FOUND; revoked, used, expired or no longer DISPATCHED is LINK_EXPIRED.
create function public.courier_txn(p_token_hash text)
returns public.transactions
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  l public.courier_links;
  t public.transactions;
begin
  select * into l from public.courier_links where token_hash = p_token_hash;
  if not found then raise exception 'ML:NOT_FOUND'; end if;
  select * into t from public.transactions where id = l.transaction_id;
  if l.revoked_at is not null or l.used_at is not null or l.expires_at <= now()
     or t.status <> 'DISPATCHED' then
    raise exception 'ML:LINK_EXPIRED';
  end if;
  return t;
end;
$$;

-- What a courier may see: the title and the buyer's first name, nothing else.
create function public.fn_courier_view(p_token_hash text)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  t public.transactions;
begin
  t := public.courier_txn(p_token_hash);
  return jsonb_build_object(
    'title', t.title,
    'buyer_first_name', coalesce(
      (select split_part(p.full_name, ' ', 1) from public.profiles p where p.id = t.buyer_id), ''));
end;
$$;

create function public.fn_issue_courier_link(p_txn uuid, p_actor uuid, p_token_hash text)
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
  if t.seller_id is distinct from p_actor then raise exception 'ML:FORBIDDEN'; end if;
  if t.status <> 'DISPATCHED' then raise exception 'ML:INVALID_TRANSITION'; end if;

  -- Generating a new link revokes the previous one.
  update public.courier_links set revoked_at = now()
   where transaction_id = t.id and revoked_at is null and used_at is null;
  insert into public.courier_links (transaction_id, token_hash, created_by, expires_at)
  values (t.id, p_token_hash, p_actor, now() + interval '7 days');

  perform public.write_audit(t.id, p_actor, 'SELLER', 'COURIER_LINK_ISSUED',
    t.status, t.status);
  return public.txn_view(t.id, p_actor);
end;
$$;

create function public.fn_revoke_courier_link(p_txn uuid, p_actor uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  t public.transactions;
  n int;
begin
  select * into t from public.transactions where id = p_txn for update;
  if not found or (p_actor is distinct from t.buyer_id and p_actor is distinct from t.seller_id) then
    raise exception 'ML:NOT_FOUND';
  end if;
  if t.seller_id is distinct from p_actor then raise exception 'ML:FORBIDDEN'; end if;

  update public.courier_links set revoked_at = now()
   where transaction_id = t.id and revoked_at is null and used_at is null;
  get diagnostics n = row_count;
  if n = 0 then raise exception 'ML:INVALID_TRANSITION'; end if;

  perform public.write_audit(t.id, p_actor, 'SELLER', 'COURIER_LINK_REVOKED',
    t.status, t.status);
  return public.txn_view(t.id, p_actor);
end;
$$;

-- OTP check, reissue and verification ----------------------------------------------------------

-- Step 1 of verification (and the buyer's view of the code): returns the ciphertext and the
-- facts the API needs. p_role is the party role the actor must hold (SELLER to verify, BUYER to
-- read the code).
create function public.fn_get_otp_for_check(p_txn uuid, p_actor uuid, p_role public.party_role)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  t public.transactions;
  o public.delivery_otps;
begin
  select * into t from public.transactions where id = p_txn;
  if not found or (p_actor is distinct from t.buyer_id and p_actor is distinct from t.seller_id) then
    raise exception 'ML:NOT_FOUND';
  end if;
  if public.party_role_of(t, p_actor) is distinct from p_role then raise exception 'ML:FORBIDDEN'; end if;
  if t.status <> 'DISPATCHED' then raise exception 'ML:INVALID_TRANSITION'; end if;
  select * into o from public.delivery_otps where transaction_id = t.id and consumed_at is null;
  if not found then raise exception 'ML:INVALID_TRANSITION'; end if;
  return jsonb_build_object(
    'txn_id', t.id,
    'ciphertext', o.code_ciphertext,
    'issued_at', o.issued_at,
    'expires_at', o.expires_at,
    'failed_attempts', o.failed_attempts,
    'locked', o.locked_at is not null);
end;
$$;

create function public.fn_get_otp_for_courier(p_token_hash text)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  t public.transactions;
  o public.delivery_otps;
begin
  t := public.courier_txn(p_token_hash);
  select * into o from public.delivery_otps where transaction_id = t.id and consumed_at is null;
  if not found then raise exception 'ML:LINK_EXPIRED'; end if;
  return jsonb_build_object(
    'txn_id', t.id,
    'ciphertext', o.code_ciphertext,
    'issued_at', o.issued_at,
    'expires_at', o.expires_at,
    'failed_attempts', o.failed_attempts,
    'locked', o.locked_at is not null);
end;
$$;

-- Buyer replaces the code: the old one stops working and the attempt counter resets.
create function public.fn_reissue_otp(p_txn uuid, p_actor uuid, p_otp_ciphertext text)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  t public.transactions;
  n int;
begin
  select * into t from public.transactions where id = p_txn for update;
  if not found or (p_actor is distinct from t.buyer_id and p_actor is distinct from t.seller_id) then
    raise exception 'ML:NOT_FOUND';
  end if;
  if t.buyer_id is distinct from p_actor then raise exception 'ML:FORBIDDEN'; end if;
  if t.status <> 'DISPATCHED' then raise exception 'ML:INVALID_TRANSITION'; end if;
  if p_otp_ciphertext is null or p_otp_ciphertext = '' then raise exception 'ML:BAD_REQUEST'; end if;

  update public.delivery_otps
     set code_ciphertext = p_otp_ciphertext,
         issued_at = clock_timestamp(),
         expires_at = now() + interval '7 days',
         failed_attempts = 0,
         locked_at = null
   where transaction_id = t.id and consumed_at is null;
  get diagnostics n = row_count;
  if n = 0 then raise exception 'ML:INVALID_TRANSITION'; end if;

  update public.transactions set updated_at = now() where id = t.id;
  perform public.write_audit(t.id, p_actor, 'BUYER', 'OTP_REISSUED', t.status, t.status);
  return public.txn_view(t.id, p_actor);
end;
$$;

-- Step 2 of verification. The API has compared the code and passes only the verdict.
--  * Seller path: p_actor is the seller and p_token_hash is null.
--  * Courier path: p_token_hash is the link's hash and p_actor is null.
-- A wrong code is recorded and returned as a result (not raised) so the attempt count persists.
-- Returns {outcome: OK | INCORRECT | LOCKED, attempts_remaining}.
create function public.fn_verify_delivery_otp(
  p_txn uuid, p_actor uuid, p_token_hash text, p_issued_at timestamptz, p_matched boolean
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  t public.transactions;
  o public.delivery_otps;
  l public.courier_links;
  v_courier boolean := p_token_hash is not null;
  v_attempts int;
begin
  select * into t from public.transactions where id = p_txn for update;
  if not found then raise exception 'ML:NOT_FOUND'; end if;

  if v_courier then
    select * into l from public.courier_links
     where token_hash = p_token_hash and transaction_id = t.id for update;
    if not found then raise exception 'ML:NOT_FOUND'; end if;
    if l.revoked_at is not null or l.used_at is not null or l.expires_at <= now()
       or t.status <> 'DISPATCHED' then
      raise exception 'ML:LINK_EXPIRED';
    end if;
  else
    if p_actor is distinct from t.buyer_id and p_actor is distinct from t.seller_id then
      raise exception 'ML:NOT_FOUND';
    end if;
    if t.seller_id is distinct from p_actor then raise exception 'ML:FORBIDDEN'; end if;
    if t.status <> 'DISPATCHED' then raise exception 'ML:INVALID_TRANSITION'; end if;
  end if;

  select * into o from public.delivery_otps where transaction_id = t.id for update;
  if not found or o.consumed_at is not null or o.issued_at is distinct from p_issued_at then
    -- No code, already used, or the buyer reissued it since the API read it.
    raise exception 'ML:INVALID_TRANSITION';
  end if;
  if o.locked_at is not null then raise exception 'ML:OTP_LOCKED'; end if;
  if o.expires_at <= now() then raise exception 'ML:OTP_EXPIRED'; end if;

  if not coalesce(p_matched, false) then
    update public.delivery_otps
       set failed_attempts = failed_attempts + 1,
           locked_at = case when failed_attempts + 1 >= 5 then now() end
     where transaction_id = t.id
     returning failed_attempts into v_attempts;
    insert into public.audit_log
      (transaction_id, actor_type, actor_id, actor_party_role, action, from_status, to_status, metadata)
    values (t.id, case when v_courier then 'COURIER_LINK' else 'USER' end::public.actor_type,
      p_actor, case when v_courier then null else 'SELLER' end::public.party_role,
      case when v_attempts >= 5 then 'OTP_LOCKED' else 'OTP_ATTEMPT_FAILED' end,
      t.status, t.status, jsonb_build_object('attempts', v_attempts));
    return jsonb_build_object(
      'outcome', case when v_attempts >= 5 then 'LOCKED' else 'INCORRECT' end,
      'attempts_remaining', greatest(5 - v_attempts, 0));
  end if;

  -- Correct code: physical delivery is confirmed. Nothing else changes.
  update public.delivery_otps set consumed_at = now() where transaction_id = t.id;
  update public.courier_links set used_at = now()
   where transaction_id = t.id and revoked_at is null and used_at is null;
  update public.transactions
     set status = 'DELIVERED', delivered_at = now(), updated_at = now()
   where id = t.id;
  insert into public.audit_log
    (transaction_id, actor_type, actor_id, actor_party_role, action, from_status, to_status, metadata)
  values (t.id, case when v_courier then 'COURIER_LINK' else 'USER' end::public.actor_type,
    p_actor, case when v_courier then null else 'SELLER' end::public.party_role,
    'DELIVERY_VERIFIED', 'DISPATCHED', 'DELIVERED',
    jsonb_build_object('via', case when v_courier then 'courier_link' else 'seller' end));
  return jsonb_build_object('outcome', 'OK', 'attempts_remaining', 5);
end;
$$;

revoke all on function
  public.courier_txn(text),
  public.fn_mark_dispatched(uuid, uuid, text, text, text),
  public.fn_courier_view(text),
  public.fn_issue_courier_link(uuid, uuid, text),
  public.fn_revoke_courier_link(uuid, uuid),
  public.fn_get_otp_for_check(uuid, uuid, public.party_role),
  public.fn_get_otp_for_courier(text),
  public.fn_reissue_otp(uuid, uuid, text),
  public.fn_verify_delivery_otp(uuid, uuid, text, timestamptz, boolean)
  from public;
grant execute on function
  public.fn_mark_dispatched(uuid, uuid, text, text, text),
  public.fn_courier_view(text),
  public.fn_issue_courier_link(uuid, uuid, text),
  public.fn_revoke_courier_link(uuid, uuid),
  public.fn_get_otp_for_check(uuid, uuid, public.party_role),
  public.fn_get_otp_for_courier(text),
  public.fn_reissue_otp(uuid, uuid, text),
  public.fn_verify_delivery_otp(uuid, uuid, text, timestamptz, boolean)
  to service_role;
