-- Phase 5: buyer inspection, separate final acceptance, evidence registration.
--
-- Three distinct, individually audited events (design 4.1):
--   DELIVERY_VERIFIED (phase 4), INSPECTION_RECORDED (no status change), FINAL_ACCEPTANCE.
-- Final acceptance is the only path to COMPLETED here, and it releases the simulated payment in
-- the same function, so the two cannot disagree.

-- Summary rows (lists) carry the inspection result so the dashboard can say what the buyer does next.
create or replace function public.txn_summary(t public.transactions)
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
    'inspection_result', t.inspection_result,
    'created_at', t.created_at,
    'updated_at', t.updated_at
  );
$$;

-- Transaction view: inspection, completion and verified evidence ---------------------------------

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
    'inspected_at', t.inspected_at,
    'completed_at', t.completed_at,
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
    'evidence', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', e.id,
        'context', e.context,
        'file_name', e.original_name,
        'mime_type', e.mime_type,
        'size_bytes', e.size_bytes,
        'uploader_role', public.party_role_of(t, e.uploader_id),
        'created_at', e.created_at
      ) order by e.created_at, e.id)
      from public.evidence_files e
      where e.transaction_id = t.id and e.status = 'AVAILABLE'
    ), '[]'::jsonb),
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

-- Inspection ---------------------------------------------------------------------------------------

-- The buyer answers the inspection question. Allowed repeatedly while DELIVERED; every answer is
-- an audit event. The status does not change.
create function public.fn_record_inspection(
  p_txn uuid, p_actor uuid, p_result public.inspection_result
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
  if t.buyer_id is distinct from p_actor then raise exception 'ML:FORBIDDEN'; end if;
  if exists (select 1 from public.disputes d where d.transaction_id = t.id and d.status <> 'RESOLVED') then
    raise exception 'ML:ACTIVE_DISPUTE';
  end if;
  if t.status <> 'DELIVERED' then raise exception 'ML:INVALID_TRANSITION'; end if;

  update public.transactions
     set inspection_result = p_result, inspected_at = now(), updated_at = now()
   where id = t.id;

  perform public.write_audit(t.id, p_actor, 'BUYER', 'INSPECTION_RECORDED',
    'DELIVERED', 'DELIVERED', jsonb_build_object('result', p_result));
  return public.txn_view(t.id, p_actor);
end;
$$;

-- Final acceptance ----------------------------------------------------------------------------------

-- DELIVERED to COMPLETED and payment SECURED to RELEASED, in one function, only if: the actor is
-- the buyer, the status is DELIVERED, the latest inspection is AS_EXPECTED and no dispute is open.
create function public.fn_final_acceptance(p_txn uuid, p_actor uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  t public.transactions;
  pay public.simulated_payments;
begin
  select * into t from public.transactions where id = p_txn for update;
  if not found or (p_actor is distinct from t.buyer_id and p_actor is distinct from t.seller_id) then
    raise exception 'ML:NOT_FOUND';
  end if;
  if t.buyer_id is distinct from p_actor then raise exception 'ML:FORBIDDEN'; end if;
  if exists (select 1 from public.disputes d where d.transaction_id = t.id and d.status <> 'RESOLVED') then
    raise exception 'ML:ACTIVE_DISPUTE';
  end if;
  if t.status <> 'DELIVERED' then raise exception 'ML:INVALID_TRANSITION'; end if;
  if t.inspection_result is distinct from 'AS_EXPECTED' then raise exception 'ML:INSPECTION_REQUIRED'; end if;

  select * into pay from public.simulated_payments
   where transaction_id = t.id and status = 'SECURED' for update;
  if not found then raise exception 'ML:INVALID_TRANSITION'; end if;

  update public.simulated_payments set status = 'RELEASED', released_at = now() where id = pay.id;
  update public.transactions
     set status = 'COMPLETED', completed_at = now(), updated_at = now()
   where id = t.id;

  perform public.write_audit(t.id, p_actor, 'BUYER', 'FINAL_ACCEPTANCE',
    'DELIVERED', 'COMPLETED', jsonb_build_object('payment_released', true, 'simulated', true));
  return public.txn_view(t.id, p_actor);
end;
$$;

-- Evidence ---------------------------------------------------------------------------------------------

-- Registers a pending upload. Type, size and count are re-checked here so the database stays the
-- authority even if the API is bypassed. Inspection evidence: buyer only, while DELIVERED, max 10.
create function public.fn_register_evidence(
  p_txn uuid, p_actor uuid, p_evidence_id uuid, p_context public.evidence_context,
  p_file_name text, p_mime_type text, p_size_bytes bigint, p_storage_path text
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  t public.transactions;
  v_max bigint;
  v_count int;
begin
  select * into t from public.transactions where id = p_txn for update;
  if not found or (p_actor is distinct from t.buyer_id and p_actor is distinct from t.seller_id) then
    raise exception 'ML:NOT_FOUND';
  end if;

  if p_mime_type in ('image/jpeg', 'image/png', 'image/webp', 'image/heic') then
    v_max := 10 * 1024 * 1024;
  elsif p_mime_type in ('video/mp4', 'video/quicktime', 'video/webm') then
    v_max := 50 * 1024 * 1024;
  else
    raise exception 'ML:VALIDATION_FAILED';
  end if;
  if p_size_bytes is null or p_size_bytes < 1 or p_size_bytes > v_max
     or p_file_name is null or char_length(p_file_name) not between 1 and 200 then
    raise exception 'ML:VALIDATION_FAILED';
  end if;

  if p_context = 'INSPECTION' then
    if t.buyer_id is distinct from p_actor then raise exception 'ML:FORBIDDEN'; end if;
    if t.status <> 'DELIVERED' then raise exception 'ML:INVALID_TRANSITION'; end if;
    -- Uploads abandoned for more than a day do not count against the limit.
    select count(*) into v_count from public.evidence_files e
     where e.transaction_id = t.id and e.context = 'INSPECTION'
       and (e.status = 'AVAILABLE'
            or (e.status = 'PENDING_UPLOAD' and e.created_at > now() - interval '24 hours'));
    if v_count >= 10 then raise exception 'ML:EVIDENCE_LIMIT'; end if;
  else
    -- Dispute evidence arrives with the dispute workflow (phase 6).
    raise exception 'ML:BAD_REQUEST';
  end if;

  insert into public.evidence_files
    (id, transaction_id, uploader_id, context, storage_path, mime_type, size_bytes, original_name)
  values (p_evidence_id, t.id, p_actor, p_context, p_storage_path, p_mime_type, p_size_bytes, p_file_name);

  return jsonb_build_object('id', p_evidence_id, 'storage_path', p_storage_path);
end;
$$;

-- Looks up an evidence file for the API.
--  * p_purpose 'COMPLETE': only the uploader, while PENDING_UPLOAD.
--  * p_purpose 'VIEW': a party of the transaction, or an admin (recorded as EVIDENCE_VIEWED with
--    ADMIN visibility). Only AVAILABLE files. Everyone else gets NOT_FOUND.
create function public.fn_get_evidence_access(p_evidence uuid, p_actor uuid, p_purpose text)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  e public.evidence_files;
  t public.transactions;
  v_party boolean;
  v_admin boolean;
begin
  select * into e from public.evidence_files where id = p_evidence;
  if not found then raise exception 'ML:NOT_FOUND'; end if;
  select * into t from public.transactions where id = e.transaction_id;
  v_party := p_actor is not distinct from t.buyer_id or p_actor is not distinct from t.seller_id;
  v_admin := exists (select 1 from public.profiles p where p.id = p_actor and p.role = 'admin');

  if p_purpose = 'COMPLETE' then
    if not v_party then raise exception 'ML:NOT_FOUND'; end if;
    if e.uploader_id is distinct from p_actor then raise exception 'ML:FORBIDDEN'; end if;
    if e.status <> 'PENDING_UPLOAD' then raise exception 'ML:INVALID_TRANSITION'; end if;
  elsif p_purpose = 'VIEW' then
    if not v_party and not v_admin then raise exception 'ML:NOT_FOUND'; end if;
    if e.status <> 'AVAILABLE' then raise exception 'ML:NOT_FOUND'; end if;
    if not v_party then
      insert into public.audit_log
        (transaction_id, dispute_id, actor_type, actor_id, action, visibility, metadata)
      values (t.id, e.dispute_id, 'ADMIN', p_actor, 'EVIDENCE_VIEWED', 'ADMIN',
        jsonb_build_object('evidence_id', e.id));
    end if;
  else
    raise exception 'ML:BAD_REQUEST';
  end if;

  return jsonb_build_object(
    'id', e.id, 'transaction_id', e.transaction_id, 'storage_path', e.storage_path,
    'mime_type', e.mime_type, 'size_bytes', e.size_bytes, 'status', e.status);
end;
$$;

-- Called by the uploader after the API has checked the stored object. p_ok false rejects the file.
create function public.fn_mark_evidence_available(p_evidence uuid, p_actor uuid, p_ok boolean)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  e public.evidence_files;
  t public.transactions;
begin
  select * into e from public.evidence_files where id = p_evidence for update;
  if not found then raise exception 'ML:NOT_FOUND'; end if;
  select * into t from public.transactions where id = e.transaction_id;
  if p_actor is distinct from t.buyer_id and p_actor is distinct from t.seller_id then
    raise exception 'ML:NOT_FOUND';
  end if;
  if e.uploader_id is distinct from p_actor then raise exception 'ML:FORBIDDEN'; end if;
  if e.status <> 'PENDING_UPLOAD' then raise exception 'ML:INVALID_TRANSITION'; end if;

  if p_ok then
    update public.evidence_files set status = 'AVAILABLE', verified_at = now() where id = e.id;
    perform public.write_audit(t.id, p_actor, public.party_role_of(t, p_actor), 'EVIDENCE_ADDED',
      t.status, t.status, jsonb_build_object('evidence_id', e.id, 'context', e.context));
  else
    update public.evidence_files set status = 'REJECTED' where id = e.id;
    insert into public.audit_log
      (transaction_id, actor_type, actor_id, actor_party_role, action, visibility, metadata)
    values (t.id, 'USER', p_actor, public.party_role_of(t, p_actor), 'EVIDENCE_REJECTED', 'ADMIN',
      jsonb_build_object('evidence_id', e.id));
  end if;

  return jsonb_build_object(
    'id', e.id,
    'status', case when p_ok then 'AVAILABLE' else 'REJECTED' end,
    'context', e.context,
    'file_name', e.original_name,
    'mime_type', e.mime_type,
    'size_bytes', e.size_bytes,
    'uploader_role', public.party_role_of(t, e.uploader_id),
    'created_at', e.created_at);
end;
$$;

revoke all on function
  public.fn_record_inspection(uuid, uuid, public.inspection_result),
  public.fn_final_acceptance(uuid, uuid),
  public.fn_register_evidence(uuid, uuid, uuid, public.evidence_context, text, text, bigint, text),
  public.fn_get_evidence_access(uuid, uuid, text),
  public.fn_mark_evidence_available(uuid, uuid, boolean)
  from public;
grant execute on function
  public.fn_record_inspection(uuid, uuid, public.inspection_result),
  public.fn_final_acceptance(uuid, uuid),
  public.fn_register_evidence(uuid, uuid, uuid, public.evidence_context, text, text, bigint, text),
  public.fn_get_evidence_access(uuid, uuid, text),
  public.fn_mark_evidence_available(uuid, uuid, boolean)
  to service_role;
