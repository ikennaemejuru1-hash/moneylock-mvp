-- Phase 1.1: enums, profiles, sign-up trigger, role-change guard.

create type public.user_role as enum ('user', 'admin');
create type public.party_role as enum ('BUYER', 'SELLER');
create type public.txn_status as enum (
  'PENDING_ACCEPTANCE', 'ACCEPTED', 'PAYMENT_SECURED', 'DISPATCHED',
  'DELIVERED', 'DISPUTED', 'COMPLETED', 'REFUNDED', 'CANCELLED'
);
create type public.delivery_method as enum ('COURIER', 'SELLER_DELIVERY', 'PICKUP');
create type public.payment_status as enum ('FAILED', 'SECURED', 'RELEASED', 'REFUNDED');
create type public.inspection_result as enum ('AS_EXPECTED', 'PROBLEM_REPORTED');
create type public.dispute_category as enum (
  'NOT_RECEIVED', 'NOT_AS_DESCRIBED', 'DAMAGED', 'WRONG_ITEM', 'INCOMPLETE', 'OTHER'
);
create type public.dispute_status as enum ('OPEN', 'UNDER_REVIEW', 'AWAITING_INFORMATION', 'RESOLVED');
create type public.dispute_outcome as enum ('RELEASE_TO_SELLER', 'REFUND_TO_BUYER', 'RESUME_TRANSACTION');
create type public.dispute_note_kind as enum ('PARTY_STATEMENT', 'ADMIN_INTERNAL');
create type public.evidence_context as enum ('INSPECTION', 'DISPUTE');
create type public.evidence_status as enum ('PENDING_UPLOAD', 'AVAILABLE', 'REJECTED');
create type public.actor_type as enum ('USER', 'ADMIN', 'COURIER_LINK', 'SYSTEM');

create table public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  full_name text not null check (char_length(full_name) between 2 and 80),
  email text not null,
  role public.user_role not null default 'user',
  created_at timestamptz not null default now()
);

-- Creates the profile for every new auth user. The role is always 'user'; it is never read
-- from client-supplied metadata.
create function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  insert into public.profiles (id, full_name, email, role)
  values (
    new.id,
    btrim(coalesce(new.raw_user_meta_data ->> 'full_name', '')),
    coalesce(new.email, ''),
    'user'
  );
  return new;
end;
$$;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- Only the database owner may change a role (see supabase/admin-grant.sql). API and client
-- roles cannot, even with the service-role key.
create function public.guard_profile_role()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
begin
  if new.role is distinct from old.role
     and current_user not in ('postgres', 'supabase_admin') then
    raise exception 'profiles.role cannot be changed by this role' using errcode = '42501';
  end if;
  return new;
end;
$$;

create trigger profiles_guard_role
  before update on public.profiles
  for each row execute function public.guard_profile_role();
