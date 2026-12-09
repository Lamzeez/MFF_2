-- Migration: 20261210000100_cod_strike_recovery_policy.sql
-- Purpose: Make the customer COD/no-show restriction recoverable.
--
-- Policy implemented here:
--   1. Strike 1  -> warning only. COD delivery stays active.
--   2. Strike 2+ -> COD delivery paused for 30 days (cod_suspended_until).
--   3. At/after cod_suspended_until, get_my_cod_status() restores access
--      automatically and leaves 1 strike on the record (probation).
--   4. A suspended customer can send one review request at a time.
--      An admin can approve (immediate restore) or reject (pause continues).
--   5. An admin manual reset clears strikes and the pause window.

begin;

-- ---------------------------------------------------------------------------
-- 1. Pause window on profiles
-- ---------------------------------------------------------------------------
alter table public.profiles
  add column if not exists cod_suspended_until timestamptz;

comment on column public.profiles.cod_suspended_until is
  'End of the temporary COD delivery pause. NULL means no active pause.';

-- Backfill: customers already blocked before this migration get a recovery date.
update public.profiles
set cod_suspended_until = now() + interval '30 days'
where cod_eligible = false
  and cod_suspended_until is null;

-- ---------------------------------------------------------------------------
-- 2. Customer review requests
-- ---------------------------------------------------------------------------
create table if not exists public.cod_reinstatement_requests (
  id uuid primary key default gen_random_uuid(),
  customer_id uuid not null references public.profiles(id) on delete cascade,
  message text not null check (char_length(btrim(message)) between 10 and 500),
  status text not null default 'pending'
    check (status in ('pending', 'approved', 'rejected')),
  admin_note text check (admin_note is null or char_length(admin_note) <= 500),
  resolved_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  resolved_at timestamptz
);

create index if not exists idx_cod_reinstatement_requests_customer
  on public.cod_reinstatement_requests(customer_id, created_at desc);

create unique index if not exists idx_cod_reinstatement_requests_one_pending
  on public.cod_reinstatement_requests(customer_id)
  where status = 'pending';

alter table public.cod_reinstatement_requests enable row level security;

drop policy if exists cod_reinstatement_requests_own_select
  on public.cod_reinstatement_requests;
create policy cod_reinstatement_requests_own_select
  on public.cod_reinstatement_requests
  for select to authenticated
  using (customer_id = (select auth.uid()));

drop policy if exists cod_reinstatement_requests_admin_all
  on public.cod_reinstatement_requests;
create policy cod_reinstatement_requests_admin_all
  on public.cod_reinstatement_requests
  for all to authenticated
  using ((select private.has_platform_role('admin')))
  with check ((select private.has_platform_role('admin')));

grant select on public.cod_reinstatement_requests to authenticated;

-- ---------------------------------------------------------------------------
-- 2b. COD standing is system-managed
-- Customers must not be able to clear their own strikes through a direct
-- profiles update. Only trusted roles and the security-definer RPCs above may
-- change these columns.
-- ---------------------------------------------------------------------------
create or replace function private.protect_cod_standing_columns()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if current_user in ('authenticated', 'anon')
    and private.has_platform_role('admin') is not true then
    raise exception 'COD standing is system-managed and cannot be changed directly.'
      using errcode = '42501';
  end if;
  return new;
end;
$$;

drop trigger if exists protect_cod_standing_columns on public.profiles;
create trigger protect_cod_standing_columns
  before update of cod_strikes, cod_eligible, cod_suspended_until on public.profiles
  for each row
  execute function private.protect_cod_standing_columns();

grant execute on function private.protect_cod_standing_columns() to authenticated;

-- ---------------------------------------------------------------------------
-- 3. Strike recorder: adds the pause window and notifies the customer
-- ---------------------------------------------------------------------------
create or replace function public.record_customer_no_show_strike(p_customer_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_strikes integer;
  v_eligible boolean;
  v_suspended_until timestamptz;
  v_display_name text;
begin
  update public.profiles
  set
    cod_strikes = cod_strikes + 1,
    cod_eligible = ((cod_strikes + 1) < 2),
    cod_suspended_until = case
      when (cod_strikes + 1) >= 2 then now() + interval '30 days'
      else null
    end,
    updated_at = now()
  where id = p_customer_id
  returning cod_strikes, cod_eligible, cod_suspended_until, display_name
  into v_strikes, v_eligible, v_suspended_until, v_display_name;

  if v_strikes is null then
    return jsonb_build_object(
      'customer_id', p_customer_id,
      'cod_strikes', 0,
      'cod_eligible', true,
      'cod_suspended_until', null
    );
  end if;

  if not v_eligible then
    insert into public.notifications (user_id, title, message, type)
    values (
      p_customer_id,
      'COD delivery paused',
      format(
        'Two delivery no-shows were recorded. COD delivery is paused until %s. You can still order Self-Pickup. After that date, delivery returns automatically with 1 strike remaining. To ask for an earlier review, open checkout and tap Request Review.',
        to_char(timezone('Asia/Manila', v_suspended_until), 'Mon DD, YYYY')
      ),
      'system'
    );
  end if;

  return jsonb_build_object(
    'customer_id', p_customer_id,
    'cod_strikes', v_strikes,
    'cod_eligible', v_eligible,
    'cod_suspended_until', v_suspended_until
  );
end;
$$;

revoke all on function public.record_customer_no_show_strike(uuid) from public, anon;
grant execute on function public.record_customer_no_show_strike(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- 4. Self-service status: restores access when the pause window ends
-- ---------------------------------------------------------------------------
create or replace function public.get_my_cod_status()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_strikes integer;
  v_eligible boolean;
  v_until timestamptz;
  v_request_status text;
  v_request_at timestamptz;
  v_reinstated boolean := false;
begin
  if v_uid is null then
    raise exception 'Sign in required' using errcode = '42501';
  end if;

  select cod_strikes, cod_eligible, cod_suspended_until
  into v_strikes, v_eligible, v_until
  from public.profiles
  where id = v_uid;

  if v_strikes is null then
    return jsonb_build_object(
      'cod_strikes', 0,
      'cod_eligible', true,
      'cod_suspended_until', null,
      'reinstated', false,
      'latest_request_status', null,
      'latest_request_created_at', null
    );
  end if;

  if not v_eligible and v_until is not null and v_until <= now() then
    update public.profiles
    set
      cod_eligible = true,
      cod_strikes = 1,
      cod_suspended_until = null,
      updated_at = now()
    where id = v_uid
    returning cod_strikes, cod_eligible, cod_suspended_until
    into v_strikes, v_eligible, v_until;

    v_reinstated := true;

    update public.cod_reinstatement_requests
    set
      status = 'approved',
      admin_note = coalesce(admin_note, 'Auto-approved when the pause ended'),
      resolved_at = now()
    where customer_id = v_uid
      and status = 'pending';

    insert into public.notifications (user_id, title, message, type)
    values (
      v_uid,
      'COD delivery restored',
      'Your COD delivery access is active again. You have 1 strike remaining. Another no-show pauses delivery for 30 days.',
      'system'
    );
  end if;

  select r.status, r.created_at
  into v_request_status, v_request_at
  from public.cod_reinstatement_requests r
  where r.customer_id = v_uid
  order by r.created_at desc
  limit 1;

  return jsonb_build_object(
    'cod_strikes', v_strikes,
    'cod_eligible', v_eligible,
    'cod_suspended_until', v_until,
    'reinstated', v_reinstated,
    'latest_request_status', v_request_status,
    'latest_request_created_at', v_request_at
  );
end;
$$;

revoke all on function public.get_my_cod_status() from public, anon;
grant execute on function public.get_my_cod_status() to authenticated;

-- ---------------------------------------------------------------------------
-- 5. Customer sends a review request
-- ---------------------------------------------------------------------------
create or replace function public.request_cod_reinstatement(p_message text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_eligible boolean;
  v_message text := btrim(coalesce(p_message, ''));
  v_last_rejected timestamptz;
  v_request_id uuid;
begin
  if v_uid is null then
    raise exception 'Sign in required' using errcode = '42501';
  end if;

  if char_length(v_message) < 10 then
    raise exception 'Please describe your side in at least 10 characters.'
      using errcode = '22023';
  end if;

  if char_length(v_message) > 500 then
    raise exception 'Please keep your message under 500 characters.'
      using errcode = '22023';
  end if;

  select cod_eligible into v_eligible
  from public.profiles
  where id = v_uid;

  if coalesce(v_eligible, true) then
    raise exception 'Your COD delivery access is already active.'
      using errcode = '22023';
  end if;

  if exists (
    select 1 from public.cod_reinstatement_requests
    where customer_id = v_uid and status = 'pending'
  ) then
    raise exception 'You already have a review request waiting for an admin decision.'
      using errcode = '23505';
  end if;

  select max(resolved_at) into v_last_rejected
  from public.cod_reinstatement_requests
  where customer_id = v_uid and status = 'rejected';

  if v_last_rejected is not null and v_last_rejected > now() - interval '7 days' then
    raise exception 'A new review request can be sent 7 days after the last decision.'
      using errcode = '22023';
  end if;

  insert into public.cod_reinstatement_requests (customer_id, message)
  values (v_uid, v_message)
  returning id into v_request_id;

  insert into public.notifications (user_id, title, message, type)
  select
    pr.user_id,
    'COD reinstatement request',
    format(
      '%s asked for a COD delivery review.',
      coalesce(nullif(btrim(p.display_name), ''), 'A customer')
    ),
    'system'
  from private.platform_roles pr
  join public.profiles p on p.id = v_uid
  where pr.role = 'admin';

  return jsonb_build_object(
    'success', true,
    'request_id', v_request_id,
    'status', 'pending'
  );
end;
$$;

revoke all on function public.request_cod_reinstatement(text) from public, anon;
grant execute on function public.request_cod_reinstatement(text) to authenticated;

-- ---------------------------------------------------------------------------
-- 6. Admin list + resolve
-- ---------------------------------------------------------------------------
create or replace function public.admin_list_cod_reinstatement_requests()
returns table (
  id uuid,
  customer_id uuid,
  display_name text,
  contact_phone text,
  cod_strikes integer,
  cod_suspended_until timestamptz,
  message text,
  status text,
  admin_note text,
  created_at timestamptz,
  resolved_at timestamptz
)
language plpgsql
security definer
set search_path = ''
as $$
#variable_conflict use_column
begin
  if private.has_platform_role('admin') is not true then
    raise exception 'Only system admins can list COD reinstatement requests'
      using errcode = '42501';
  end if;

  return query
  select
    r.id,
    r.customer_id,
    p.display_name,
    p.contact_phone,
    p.cod_strikes,
    p.cod_suspended_until,
    r.message,
    r.status,
    r.admin_note,
    r.created_at,
    r.resolved_at
  from public.cod_reinstatement_requests r
  join public.profiles p on p.id = r.customer_id
  order by (r.status = 'pending') desc, r.created_at desc
  limit 100;
end;
$$;

revoke all on function public.admin_list_cod_reinstatement_requests()
  from public, anon, authenticated;
grant execute on function public.admin_list_cod_reinstatement_requests()
  to authenticated;

create or replace function public.admin_resolve_cod_reinstatement_request(
  p_request_id uuid,
  p_approve boolean,
  p_note text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_customer_id uuid;
  v_status text;
  v_suspended_until timestamptz;
  v_next_status text;
begin
  if private.has_platform_role('admin') is not true then
    raise exception 'Only system admins can resolve COD reinstatement requests'
      using errcode = '42501';
  end if;

  select r.customer_id, r.status, p.cod_suspended_until
  into v_customer_id, v_status, v_suspended_until
  from public.cod_reinstatement_requests r
  join public.profiles p on p.id = r.customer_id
  where r.id = p_request_id
  for update of r;

  if v_status is null then
    raise exception 'Review request not found.' using errcode = 'P0002';
  end if;

  if v_status <> 'pending' then
    raise exception 'This review request was already resolved.' using errcode = '22023';
  end if;

  v_next_status := case when p_approve then 'approved' else 'rejected' end;

  if p_approve then
    update public.profiles
    set
      cod_strikes = 0,
      cod_eligible = true,
      cod_suspended_until = null,
      updated_at = now()
    where id = v_customer_id;
  end if;

  update public.cod_reinstatement_requests
  set
    status = v_next_status,
    admin_note = nullif(btrim(coalesce(p_note, '')), ''),
    resolved_by = v_uid,
    resolved_at = now()
  where id = p_request_id;

  insert into public.notifications (user_id, title, message, type)
  values (
    v_customer_id,
    case when p_approve then 'COD delivery restored' else 'COD review declined' end,
    case
      when p_approve then
        'An admin approved your review. COD delivery is active again and your strike record is clear.'
      else
        format(
          'An admin reviewed your request and kept the current pause. You can still order Self-Pickup. COD delivery returns automatically on %s.',
          coalesce(
            to_char(timezone('Asia/Manila', v_suspended_until), 'Mon DD, YYYY'),
            'its end date'
          )
        )
    end,
    'system'
  );

  return jsonb_build_object(
    'success', true,
    'request_id', p_request_id,
    'status', v_next_status
  );
end;
$$;

revoke all on function public.admin_resolve_cod_reinstatement_request(uuid, boolean, text)
  from public, anon, authenticated;
grant execute on function public.admin_resolve_cod_reinstatement_request(uuid, boolean, text)
  to authenticated;

-- ---------------------------------------------------------------------------
-- 7. Admin manual reset also clears the pause window and open requests
-- ---------------------------------------------------------------------------
create or replace function public.admin_reset_customer_cod_strikes(
  target_user uuid
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  if private.has_platform_role('admin') is not true then
    raise exception 'Only system admins can reset COD strikes' using errcode = '42501';
  end if;

  update public.profiles
  set
    cod_strikes = 0,
    cod_eligible = true,
    cod_suspended_until = null,
    updated_at = now()
  where id = target_user;

  update public.cod_reinstatement_requests
  set
    status = 'approved',
    admin_note = coalesce(admin_note, 'Cleared by admin COD reset'),
    resolved_by = auth.uid(),
    resolved_at = now()
  where customer_id = target_user
    and status = 'pending';

  if found then
    insert into public.notifications (user_id, title, message, type)
    values (
      target_user,
      'COD delivery restored',
      'An admin restored your COD delivery access. Your strike record is clear.',
      'system'
    );
  end if;

  return jsonb_build_object(
    'success', true,
    'user_id', target_user,
    'cod_strikes', 0,
    'cod_eligible', true,
    'cod_suspended_until', null
  );
end;
$$;

revoke all on function public.admin_reset_customer_cod_strikes(uuid) from public, anon;
grant execute on function public.admin_reset_customer_cod_strikes(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- 8. Realtime for the admin review queue
-- ---------------------------------------------------------------------------
do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'cod_reinstatement_requests'
  ) then
    alter publication supabase_realtime add table public.cod_reinstatement_requests;
  end if;
end $$;

commit;
