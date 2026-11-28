-- Phase 6: disputes. A party raises a dispute, which freezes the transaction in DISPUTED until
-- an admin resolves it (phase 7). While DISPUTED every other workflow function fails its status
-- check (dispatch, OTP verification, reissue, courier link, payment, cancel), and inspection and
-- final acceptance fail earlier with ACTIVE_DISPUTE.

-- Transaction view now carries the dispute summary ---------------------------------------------------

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
    'dispute', (
      select jsonb_build_object(
        'id', d.id,
        'reference', d.reference,
        'status', d.status,
        'category', d.category,
        'outcome', d.outcome,
        'raised_by_role', public.party_role_of(t, d.raised_by),
        'created_at', d.created_at)
      from public.disputes d
      where d.transaction_id = t.id
      order by (d.status <> 'RESOLVED') desc, d.created_at desc, d.id desc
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

-- Helpers ----------------------------------------------------------------------------------------------

-- Audit rows that belong to a dispute. Not callable by API roles.
create function public.write_dispute_audit(
  p_txn uuid,
  p_dispute uuid,
  p_actor uuid,
  p_actor_type public.actor_type,
  p_party public.party_role,
  p_action text,
  p_from public.txn_status,
  p_to public.txn_status,
  p_visibility text default 'PARTIES',
  p_metadata jsonb default '{}'
)
returns void
language sql
security definer
set search_path = public, pg_temp
as $$
  insert into public.audit_log
    (transaction_id, dispute_id, actor_type, actor_id, actor_party_role, action,
     from_status, to_status, visibility, metadata)
  values (p_txn, p_dispute, p_actor_type, p_actor, p_party, p_action,
     p_from, p_to, p_visibility, p_metadata);
$$;

-- What parties and admins see of a dispute. Internal admin notes are never part of it.
create function public.dispute_view(p_dispute uuid, p_actor uuid)
returns jsonb
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select jsonb_build_object(
    'id', d.id,
    'reference', d.reference,
    'transaction_id', t.id,
    'transaction_reference', t.reference,
    'transaction_title', t.title,
    'amount_kobo', t.amount_kobo,
    'currency', t.currency,
    'transaction_status', t.status,
    'raised_by_role', public.party_role_of(t, d.raised_by),
    'my_role', public.party_role_of(t, p_actor),
    'category', d.category,
    'description', d.description,
    'status', d.status,
    'outcome', d.outcome,
    'resolution_summary', d.resolution_summary,
    'resolved_at', d.resolved_at,
    'created_at', d.created_at,
    'updated_at', d.updated_at,
    'statements', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', n.id,
        'author_role', public.party_role_of(t, n.author_id),
        'body', n.body,
        'created_at', n.created_at
      ) order by n.created_at, n.id)
      from public.dispute_notes n
      where n.dispute_id = d.id and n.kind = 'PARTY_STATEMENT'
    ), '[]'::jsonb),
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
      where e.dispute_id = d.id and e.status = 'AVAILABLE'
    ), '[]'::jsonb)
  )
  from public.disputes d
  join public.transactions t on t.id = d.transaction_id
  where d.id = p_dispute;
$$;

-- Raise a dispute --------------------------------------------------------------------------------------

-- Buyer: PAYMENT_SECURED, DISPATCHED, DELIVERED. Seller: DISPATCHED, DELIVERED. One active dispute
-- per transaction. The transaction moves to DISPUTED and remembers where it came from, so the
-- admin can resume it.
create function public.fn_raise_dispute(
  p_txn uuid, p_actor uuid, p_category public.dispute_category, p_description text,
  p_reference text
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  t public.transactions;
  v_role public.party_role;
  v_dispute public.disputes;
begin
  select * into t from public.transactions where id = p_txn for update;
  if not found or (p_actor is distinct from t.buyer_id and p_actor is distinct from t.seller_id) then
    raise exception 'ML:NOT_FOUND';
  end if;
  v_role := public.party_role_of(t, p_actor);

  if p_description is null or char_length(p_description) not between 20 and 2000 then
    raise exception 'ML:VALIDATION_FAILED';
  end if;
  if exists (select 1 from public.disputes d where d.transaction_id = t.id and d.status <> 'RESOLVED') then
    raise exception 'ML:ACTIVE_DISPUTE';
  end if;
  if not (
    (v_role = 'BUYER' and t.status in ('PAYMENT_SECURED', 'DISPATCHED', 'DELIVERED'))
    or (v_role = 'SELLER' and t.status in ('DISPATCHED', 'DELIVERED'))
  ) then
    raise exception 'ML:INVALID_TRANSITION';
  end if;

  insert into public.disputes (reference, transaction_id, raised_by, raised_by_role, category, description)
  values (p_reference, t.id, p_actor, v_role, p_category, p_description)
  returning * into v_dispute;

  update public.transactions
     set pre_dispute_status = t.status, status = 'DISPUTED', updated_at = now()
   where id = t.id;

  perform public.write_dispute_audit(t.id, v_dispute.id, p_actor, 'USER', v_role, 'DISPUTE_RAISED',
    t.status, 'DISPUTED', 'PARTIES', jsonb_build_object('category', p_category));
  return public.dispute_view(v_dispute.id, p_actor);
end;
$$;

-- Read a dispute: a party of its transaction, or an admin. Anyone else gets NULL (404).
create function public.fn_get_dispute(p_dispute uuid, p_actor uuid)
returns jsonb
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select public.dispute_view(d.id, p_actor)
  from public.disputes d
  join public.transactions t on t.id = d.transaction_id
  where d.id = p_dispute
    and (p_actor in (t.buyer_id, t.seller_id)
         or exists (select 1 from public.profiles p where p.id = p_actor and p.role = 'admin'));
$$;

-- A party adds a statement while the dispute is not resolved. Append-only.
create function public.fn_add_dispute_note(p_dispute uuid, p_actor uuid, p_body text)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  d public.disputes;
  t public.transactions;
begin
  select * into d from public.disputes where id = p_dispute;
  if not found then raise exception 'ML:NOT_FOUND'; end if;
  select * into t from public.transactions where id = d.transaction_id for update;
  if p_actor is distinct from t.buyer_id and p_actor is distinct from t.seller_id then
    raise exception 'ML:NOT_FOUND';
  end if;
  select * into d from public.disputes where id = p_dispute for update;
  if p_body is null or char_length(p_body) not between 1 and 2000 then
    raise exception 'ML:VALIDATION_FAILED';
  end if;
  if d.status = 'RESOLVED' then raise exception 'ML:INVALID_TRANSITION'; end if;

  insert into public.dispute_notes (dispute_id, author_id, kind, body)
  values (d.id, p_actor, 'PARTY_STATEMENT', p_body);
  update public.disputes set updated_at = now() where id = d.id;

  perform public.write_dispute_audit(t.id, d.id, p_actor, 'USER', public.party_role_of(t, p_actor),
    'DISPUTE_STATEMENT_ADDED', t.status, t.status);
  return public.dispute_view(d.id, p_actor);
end;
$$;

-- Evidence: dispute context ---------------------------------------------------------------------------

-- Replaces the phase 5 function. Inspection evidence is unchanged. Dispute evidence: either party,
-- while a dispute is active, at most 10 files per person per dispute.
create or replace function public.fn_register_evidence(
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
  v_dispute uuid;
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
  elsif p_context = 'DISPUTE' then
    select d.id into v_dispute from public.disputes d
     where d.transaction_id = t.id and d.status <> 'RESOLVED';
    if v_dispute is null then raise exception 'ML:INVALID_TRANSITION'; end if;
    select count(*) into v_count from public.evidence_files e
     where e.dispute_id = v_dispute and e.uploader_id = p_actor
       and (e.status = 'AVAILABLE'
            or (e.status = 'PENDING_UPLOAD' and e.created_at > now() - interval '24 hours'));
    if v_count >= 10 then raise exception 'ML:EVIDENCE_LIMIT'; end if;
  else
    raise exception 'ML:BAD_REQUEST';
  end if;

  insert into public.evidence_files
    (id, transaction_id, dispute_id, uploader_id, context, storage_path, mime_type, size_bytes,
     original_name)
  values (p_evidence_id, t.id, v_dispute, p_actor, p_context, p_storage_path, p_mime_type,
     p_size_bytes, p_file_name);

  return jsonb_build_object('id', p_evidence_id, 'storage_path', p_storage_path);
end;
$$;

revoke all on function
  public.write_dispute_audit(uuid, uuid, uuid, public.actor_type, public.party_role, text, public.txn_status, public.txn_status, text, jsonb),
  public.dispute_view(uuid, uuid),
  public.fn_raise_dispute(uuid, uuid, public.dispute_category, text, text),
  public.fn_get_dispute(uuid, uuid),
  public.fn_add_dispute_note(uuid, uuid, text)
  from public;
grant execute on function
  public.fn_raise_dispute(uuid, uuid, public.dispute_category, text, text),
  public.fn_get_dispute(uuid, uuid),
  public.fn_add_dispute_note(uuid, uuid, text)
  to service_role;
