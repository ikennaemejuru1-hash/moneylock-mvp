-- Phase 3: simulated payment and dispatch. No real money moves: a payment row is a record.
-- Conventions as in 20260101000004 (SECURITY DEFINER, row lock, audit in the same function).

-- p_outcome is 'SUCCESS' or 'FAILURE'. A failed attempt is recorded and the transaction stays
-- ACCEPTED. A second successful payment is impossible (also enforced by a partial unique index).
create function public.fn_simulate_payment(
  p_txn uuid, p_actor uuid, p_outcome text, p_reference text
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  t public.transactions;
begin
  if p_outcome not in ('SUCCESS', 'FAILURE') then raise exception 'ML:BAD_REQUEST'; end if;

  select * into t from public.transactions where id = p_txn for update;
  if not found or (p_actor is distinct from t.buyer_id and p_actor is distinct from t.seller_id) then
    raise exception 'ML:NOT_FOUND';
  end if;
  if t.buyer_id is distinct from p_actor then raise exception 'ML:FORBIDDEN'; end if;
  if exists (
    select 1 from public.simulated_payments sp
    where sp.transaction_id = t.id and sp.status <> 'FAILED'
  ) then
    raise exception 'ML:PAYMENT_ALREADY_SECURED';
  end if;
  if t.status <> 'ACCEPTED' then raise exception 'ML:INVALID_TRANSITION'; end if;

  if p_outcome = 'FAILURE' then
    insert into public.simulated_payments (transaction_id, reference, amount_kobo, currency, status)
    values (t.id, p_reference, t.amount_kobo, t.currency, 'FAILED');
    update public.transactions set updated_at = now() where id = t.id;
    perform public.write_audit(t.id, p_actor, 'BUYER', 'PAYMENT_ATTEMPT_FAILED',
      'ACCEPTED', 'ACCEPTED', jsonb_build_object('simulated', true));
  else
    insert into public.simulated_payments (transaction_id, reference, amount_kobo, currency, status)
    values (t.id, p_reference, t.amount_kobo, t.currency, 'SECURED');
    update public.transactions
       set status = 'PAYMENT_SECURED', paid_at = now(), updated_at = now()
     where id = t.id;
    perform public.write_audit(t.id, p_actor, 'BUYER', 'PAYMENT_SECURED',
      'ACCEPTED', 'PAYMENT_SECURED', jsonb_build_object('simulated', true));
  end if;
  return public.txn_view(t.id, p_actor);
end;
$$;

-- Dispatch requires PAYMENT_SECURED. OTP issuance is added in Phase 4.
create function public.fn_mark_dispatched(
  p_txn uuid, p_actor uuid, p_carrier text, p_tracking_ref text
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

  update public.transactions
     set status = 'DISPATCHED',
         carrier = nullif(p_carrier, ''),
         tracking_ref = nullif(p_tracking_ref, ''),
         dispatched_at = now(),
         updated_at = now()
   where id = t.id;

  perform public.write_audit(t.id, p_actor, 'SELLER', 'DISPATCHED',
    'PAYMENT_SECURED', 'DISPATCHED',
    jsonb_build_object('carrier', nullif(p_carrier, ''), 'tracking_ref', nullif(p_tracking_ref, '')));
  return public.txn_view(t.id, p_actor);
end;
$$;

revoke all on function
  public.fn_simulate_payment(uuid, uuid, text, text),
  public.fn_mark_dispatched(uuid, uuid, text, text)
  from public;
grant execute on function
  public.fn_simulate_payment(uuid, uuid, text, text),
  public.fn_mark_dispatched(uuid, uuid, text, text)
  to service_role;
