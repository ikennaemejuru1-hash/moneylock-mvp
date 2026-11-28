-- Phase 7: admin dispute management. Only admins (profiles.role = 'admin') may call these, the
-- role is read from the database inside each function, and an admin can never act on a
-- transaction they are a party to. Resolving is the only way out of DISPUTED.

-- Helpers (not callable by API roles) -----------------------------------------------------------------

create function public.assert_admin(p_actor uuid)
returns void
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
begin
  if p_actor is null
     or not exists (select 1 from public.profiles p where p.id = p_actor and p.role = 'admin') then
    raise exception 'ML:FORBIDDEN';
  end if;
end;
$$;

-- Records an admin looking at private data. ADMIN visibility, so parties never see it.
create function public.fn_log_admin_access(
  p_actor uuid, p_txn uuid, p_dispute uuid, p_action text, p_metadata jsonb default '{}'
)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  perform public.assert_admin(p_actor);
  if p_action not in ('PARTY_INFO_VIEWED', 'EVIDENCE_VIEWED') then
    raise exception 'ML:BAD_REQUEST';
  end if;
  insert into public.audit_log
    (transaction_id, dispute_id, actor_type, actor_id, action, visibility, metadata)
  values (p_txn, p_dispute, 'ADMIN', p_actor, p_action, 'ADMIN', coalesce(p_metadata, '{}'));
end;
$$;

-- Queue ---------------------------------------------------------------------------------------------

-- Oldest first, so the longest-waiting dispute is at the top. Keyset on (created_at, id).
create function public.fn_admin_list_disputes(
  p_actor uuid,
  p_status public.dispute_status default null,
  p_category public.dispute_category default null,
  p_cursor_ts timestamptz default null,
  p_cursor_id uuid default null,
  p_limit int default 20
)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_limit int := least(greatest(coalesce(p_limit, 20), 1), 50);
  v_rows jsonb;
  v_count int;
begin
  perform public.assert_admin(p_actor);
  select coalesce(jsonb_agg(x.j order by x.created_at, x.id), '[]'::jsonb), count(*)
    into v_rows, v_count
  from (
    select d.created_at, d.id,
      jsonb_build_object(
        'id', d.id,
        'reference', d.reference,
        'transaction_id', t.id,
        'transaction_reference', t.reference,
        'title', t.title,
        'amount_kobo', t.amount_kobo,
        'category', d.category,
        'status', d.status,
        'raised_by_role', public.party_role_of(t, d.raised_by),
        'created_at', d.created_at,
        'updated_at', d.updated_at) as j
    from public.disputes d
    join public.transactions t on t.id = d.transaction_id
    where (p_status is null or d.status = p_status)
      and (p_category is null or d.category = p_category)
      and (p_cursor_ts is null or (d.created_at, d.id) > (p_cursor_ts, p_cursor_id))
    order by d.created_at, d.id
    limit v_limit + 1
  ) x;
  return jsonb_build_object(
    'items', (select coalesce(jsonb_agg(e), '[]'::jsonb)
                from (select e from jsonb_array_elements(v_rows) with ordinality a(e, n)
                       order by n limit v_limit) s),
    'has_more', v_count > v_limit);
end;
$$;

-- Case file ------------------------------------------------------------------------------------------

-- Everything a reviewer needs, including buyer and seller contact details. Opening it is logged.
create function public.fn_admin_case_file(p_dispute uuid, p_actor uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  d public.disputes;
  t public.transactions;
begin
  perform public.assert_admin(p_actor);
  select * into d from public.disputes where id = p_dispute;
  if not found then raise exception 'ML:NOT_FOUND'; end if;
  select * into t from public.transactions where id = d.transaction_id;

  perform public.fn_log_admin_access(p_actor, t.id, d.id, 'PARTY_INFO_VIEWED',
    jsonb_build_object('reference', d.reference));

  return jsonb_build_object(
    'dispute', public.dispute_view(d.id, p_actor),
    'transaction', jsonb_build_object(
      'id', t.id,
      'reference', t.reference,
      'title', t.title,
      'description', t.description,
      'amount_kobo', t.amount_kobo,
      'status', t.status,
      'pre_dispute_status', t.pre_dispute_status,
      'delivery_method', t.delivery_method,
      'carrier', t.carrier,
      'tracking_ref', t.tracking_ref,
      'inspection_result', t.inspection_result,
      'created_at', t.created_at,
      'payment', (
        select jsonb_build_object(
          'reference', sp.reference, 'status', sp.status,
          'amount_kobo', sp.amount_kobo, 'created_at', sp.created_at)
        from public.simulated_payments sp
        where sp.transaction_id = t.id
        order by (sp.status <> 'FAILED') desc, sp.created_at desc, sp.id desc
        limit 1)),
    'buyer', (select jsonb_build_object('name', p.full_name, 'email', p.email)
                from public.profiles p where p.id = t.buyer_id),
    'seller', (select jsonb_build_object('name', p.full_name, 'email', p.email)
                 from public.profiles p where p.id = t.seller_id),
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
    'admin_notes', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', n.id,
        'author_name', (select p.full_name from public.profiles p where p.id = n.author_id),
        'body', n.body,
        'created_at', n.created_at
      ) order by n.created_at, n.id)
      from public.dispute_notes n
      where n.dispute_id = d.id and n.kind = 'ADMIN_INTERNAL'
    ), '[]'::jsonb),
    'timeline', coalesce((
      select jsonb_agg(jsonb_build_object(
        'action', a.action,
        'from_status', a.from_status,
        'to_status', a.to_status,
        'actor_type', a.actor_type,
        'actor_party_role', a.actor_party_role,
        'visibility', a.visibility,
        'created_at', a.created_at
      ) order by a.id)
      from public.audit_log a
      where a.transaction_id = t.id
    ), '[]'::jsonb));
end;
$$;

-- Status ------------------------------------------------------------------------------------------------

-- OPEN to UNDER_REVIEW, and UNDER_REVIEW to and from AWAITING_INFORMATION. RESOLVED only through
-- fn_resolve_dispute, which needs an outcome and a summary.
create function public.fn_update_dispute_status(
  p_dispute uuid, p_actor uuid, p_status public.dispute_status
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  d public.disputes;
  t public.transactions;
begin
  perform public.assert_admin(p_actor);
  select * into d from public.disputes where id = p_dispute;
  if not found then raise exception 'ML:NOT_FOUND'; end if;
  select * into t from public.transactions where id = d.transaction_id for update;
  select * into d from public.disputes where id = p_dispute for update;
  if p_actor is not distinct from t.buyer_id or p_actor is not distinct from t.seller_id then
    raise exception 'ML:FORBIDDEN';
  end if;
  if p_status = 'RESOLVED' then raise exception 'ML:VALIDATION_FAILED'; end if;
  if not (
    (d.status = 'OPEN' and p_status = 'UNDER_REVIEW')
    or (d.status = 'UNDER_REVIEW' and p_status = 'AWAITING_INFORMATION')
    or (d.status = 'AWAITING_INFORMATION' and p_status = 'UNDER_REVIEW')
  ) then
    raise exception 'ML:INVALID_TRANSITION';
  end if;

  update public.disputes set status = p_status, updated_at = now() where id = d.id;
  perform public.write_dispute_audit(t.id, d.id, p_actor, 'ADMIN', null, 'DISPUTE_STATUS_CHANGED',
    t.status, t.status, 'PARTIES', jsonb_build_object('from', d.status, 'to', p_status));
  return public.dispute_view(d.id, p_actor);
end;
$$;

-- Internal notes ----------------------------------------------------------------------------------------

-- Never visible to the parties (not in dispute_view, ADMIN visibility in the audit log).
create function public.fn_add_admin_note(p_dispute uuid, p_actor uuid, p_body text)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  d public.disputes;
  t public.transactions;
  n public.dispute_notes;
begin
  perform public.assert_admin(p_actor);
  select * into d from public.disputes where id = p_dispute;
  if not found then raise exception 'ML:NOT_FOUND'; end if;
  select * into t from public.transactions where id = d.transaction_id for update;
  select * into d from public.disputes where id = p_dispute for update;
  if p_actor is not distinct from t.buyer_id or p_actor is not distinct from t.seller_id then
    raise exception 'ML:FORBIDDEN';
  end if;
  if p_body is null or char_length(p_body) not between 1 and 2000 then
    raise exception 'ML:VALIDATION_FAILED';
  end if;
  if d.status = 'RESOLVED' then raise exception 'ML:INVALID_TRANSITION'; end if;

  insert into public.dispute_notes (dispute_id, author_id, kind, body)
  values (d.id, p_actor, 'ADMIN_INTERNAL', p_body)
  returning * into n;
  perform public.write_dispute_audit(t.id, d.id, p_actor, 'ADMIN', null, 'ADMIN_NOTE_ADDED',
    t.status, t.status, 'ADMIN');
  return jsonb_build_object(
    'id', n.id,
    'author_name', (select p.full_name from public.profiles p where p.id = p_actor),
    'body', n.body,
    'created_at', n.created_at);
end;
$$;

-- Resolution --------------------------------------------------------------------------------------------

-- RELEASE_TO_SELLER: payment RELEASED, transaction COMPLETED.
-- REFUND_TO_BUYER:   payment REFUNDED, transaction REFUNDED.
-- RESUME_TRANSACTION: payment untouched, transaction back to the status it had when disputed.
-- The transaction row is locked first, so two admins resolving at once queue up and the second
-- finds the dispute already RESOLVED.
create function public.fn_resolve_dispute(
  p_dispute uuid, p_actor uuid, p_outcome public.dispute_outcome, p_summary text,
  p_internal_note text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  d public.disputes;
  t public.transactions;
  pay public.simulated_payments;
  v_next public.txn_status;
begin
  perform public.assert_admin(p_actor);
  select * into d from public.disputes where id = p_dispute;
  if not found then raise exception 'ML:NOT_FOUND'; end if;
  select * into t from public.transactions where id = d.transaction_id for update;
  select * into d from public.disputes where id = p_dispute for update;
  if p_actor is not distinct from t.buyer_id or p_actor is not distinct from t.seller_id then
    raise exception 'ML:FORBIDDEN';
  end if;
  if p_summary is null or char_length(p_summary) not between 1 and 2000
     or (p_internal_note is not null and char_length(p_internal_note) > 2000) then
    raise exception 'ML:VALIDATION_FAILED';
  end if;
  if d.status = 'RESOLVED' or t.status <> 'DISPUTED' or t.pre_dispute_status is null then
    raise exception 'ML:INVALID_TRANSITION';
  end if;

  select * into pay from public.simulated_payments
   where transaction_id = t.id and status = 'SECURED' for update;
  if not found then raise exception 'ML:INVALID_TRANSITION'; end if;

  if p_outcome = 'RELEASE_TO_SELLER' then
    v_next := 'COMPLETED';
    update public.simulated_payments set status = 'RELEASED', released_at = now() where id = pay.id;
    update public.transactions
       set status = v_next, completed_at = now(), pre_dispute_status = null, updated_at = now()
     where id = t.id;
  elsif p_outcome = 'REFUND_TO_BUYER' then
    v_next := 'REFUNDED';
    update public.simulated_payments set status = 'REFUNDED', refunded_at = now() where id = pay.id;
    update public.transactions
       set status = v_next, refunded_at = now(), pre_dispute_status = null, updated_at = now()
     where id = t.id;
  else
    v_next := t.pre_dispute_status;
    update public.transactions
       set status = v_next, pre_dispute_status = null, updated_at = now()
     where id = t.id;
  end if;

  update public.disputes
     set status = 'RESOLVED', outcome = p_outcome, resolution_summary = p_summary,
         resolved_by = p_actor, resolved_at = now(), updated_at = now()
   where id = d.id;

  if p_internal_note is not null and char_length(btrim(p_internal_note)) > 0 then
    insert into public.dispute_notes (dispute_id, author_id, kind, body)
    values (d.id, p_actor, 'ADMIN_INTERNAL', p_internal_note);
    perform public.write_dispute_audit(t.id, d.id, p_actor, 'ADMIN', null, 'ADMIN_NOTE_ADDED',
      'DISPUTED', 'DISPUTED', 'ADMIN');
  end if;

  perform public.write_dispute_audit(t.id, d.id, p_actor, 'ADMIN', null, 'DISPUTE_RESOLVED',
    'DISPUTED', v_next, 'PARTIES', jsonb_build_object('outcome', p_outcome, 'simulated', true));
  if p_outcome = 'RELEASE_TO_SELLER' then
    perform public.write_dispute_audit(t.id, d.id, p_actor, 'ADMIN', null, 'PAYMENT_RELEASED',
      'DISPUTED', v_next, 'PARTIES', jsonb_build_object('simulated', true));
  elsif p_outcome = 'REFUND_TO_BUYER' then
    perform public.write_dispute_audit(t.id, d.id, p_actor, 'ADMIN', null, 'PAYMENT_REFUNDED',
      'DISPUTED', v_next, 'PARTIES', jsonb_build_object('simulated', true));
  end if;
  return public.dispute_view(d.id, p_actor);
end;
$$;

revoke all on function
  public.assert_admin(uuid),
  public.fn_log_admin_access(uuid, uuid, uuid, text, jsonb),
  public.fn_admin_list_disputes(uuid, public.dispute_status, public.dispute_category, timestamptz, uuid, int),
  public.fn_admin_case_file(uuid, uuid),
  public.fn_update_dispute_status(uuid, uuid, public.dispute_status),
  public.fn_add_admin_note(uuid, uuid, text),
  public.fn_resolve_dispute(uuid, uuid, public.dispute_outcome, text, text)
  from public;
grant execute on function
  public.fn_log_admin_access(uuid, uuid, uuid, text, jsonb),
  public.fn_admin_list_disputes(uuid, public.dispute_status, public.dispute_category, timestamptz, uuid, int),
  public.fn_admin_case_file(uuid, uuid),
  public.fn_update_dispute_status(uuid, uuid, public.dispute_status),
  public.fn_add_admin_note(uuid, uuid, text),
  public.fn_resolve_dispute(uuid, uuid, public.dispute_outcome, text, text)
  to service_role;
