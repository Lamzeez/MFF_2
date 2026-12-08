-- Rider (courier) application revision requests + immutable audit history.
-- Mirrors public.store_application_history / admin_request_store_revision so
-- the System Admin courier review page has the same Request Revision button
-- and Application History timeline as the store review page.
--
-- Rider applications live in auth.users.raw_user_meta_data (documents,
-- license, vehicle) plus public.profiles (identity/account status), so the
-- revision note is stored in the user metadata and surfaced through the
-- admin listing RPC.

begin;

-- 1. Immutable audit trail for courier applications
create table if not exists public.rider_application_history (
  id uuid primary key default gen_random_uuid(),
  rider_id uuid not null references public.profiles(id) on delete cascade,
  version_number integer not null default 1,
  event_type text not null check (
    event_type in (
      'submitted',
      'revision_requested',
      'resubmitted',
      'approved',
      'rejected',
      'suspended',
      'reinstated'
    )
  ),
  actor_user_id uuid,
  actor_role text not null check (actor_role in ('rider', 'admin', 'system')),
  note text,
  snapshot jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists rider_application_history_rider_created_idx
  on public.rider_application_history (rider_id, created_at desc);

alter table public.rider_application_history enable row level security;

grant select on public.rider_application_history to authenticated;

drop policy if exists "Admins can view all rider application history" on public.rider_application_history;
create policy "Admins can view all rider application history"
  on public.rider_application_history
  for select
  to authenticated
  using (
    (select private.has_platform_role('admin'::public.platform_role))
  );

drop policy if exists "Riders can view own rider application history" on public.rider_application_history;
create policy "Riders can view own rider application history"
  on public.rider_application_history
  for select
  to authenticated
  using (rider_application_history.rider_id = auth.uid());

-- 2. Consistent snapshot builder for courier application versions
create or replace function public.build_rider_application_snapshot(p_user_id uuid)
returns jsonb
language sql
security definer
set search_path = public
as $$
  select jsonb_build_object(
    'display_name', p.display_name,
    'email', u.email::text,
    'phone_number', coalesce(p.contact_phone, ''),
    'account_status', p.account_status::text,
    'default_barangay', p.default_barangay,
    'vehicle_info', coalesce(nullif(u.raw_user_meta_data ->> 'motorcycle_info', ''), 'Motorcycle'),
    'barangay', coalesce(
      nullif(u.raw_user_meta_data ->> 'barangay', ''),
      nullif(p.default_barangay, ''),
      'Mati City'
    ),
    'license_number', coalesce(u.raw_user_meta_data ->> 'license_number', ''),
    'license_expiry', coalesce(u.raw_user_meta_data ->> 'license_expiry', ''),
    'license_document_url', coalesce(u.raw_user_meta_data ->> 'license_document_url', ''),
    'license_back_document_url', coalesce(u.raw_user_meta_data ->> 'license_back_document_url', ''),
    'vehicle_document_url', coalesce(u.raw_user_meta_data ->> 'vehicle_document_url', ''),
    'rider_application_status', coalesce(
      nullif(u.raw_user_meta_data ->> 'rider_application_status', ''),
      'pending'
    ),
    'revision_note', u.raw_user_meta_data ->> 'rider_revision_note',
    'revision_requested_at', u.raw_user_meta_data ->> 'rider_revision_requested_at'
  )
  from public.profiles p
  join auth.users u on u.id = p.id
  where p.id = p_user_id;
$$;

revoke all on function public.build_rider_application_snapshot(uuid) from public, anon, authenticated;

-- 3. Record a "submitted" snapshot when a courier creates their application.
--    Rider documents are written to raw_user_meta_data during sign-up, so the
--    profile insert is the moment the initial application becomes complete.
create or replace function public.log_rider_submission_history()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_meta jsonb;
begin
  select u.raw_user_meta_data
    into v_meta
  from auth.users u
  where u.id = new.id;

  if v_meta is not null then
    if nullif(v_meta ->> 'license_number', '') is not null
       or nullif(v_meta ->> 'license_document_url', '') is not null
       or nullif(v_meta ->> 'vehicle_document_url', '') is not null then
      if not exists (
        select 1 from public.rider_application_history h where h.rider_id = new.id
      ) then
        insert into public.rider_application_history (
          rider_id, version_number, event_type, actor_user_id, actor_role, note, snapshot
        ) values (
          new.id,
          1,
          'submitted',
          new.id,
          'rider',
          null,
          coalesce(public.build_rider_application_snapshot(new.id), '{}'::jsonb)
        );
      end if;
    end if;
  end if;

  return new;
end;
$$;

drop trigger if exists trg_log_rider_submission_history on public.profiles;
create trigger trg_log_rider_submission_history
  after insert on public.profiles
  for each row
  execute function public.log_rider_submission_history();

-- 4. Admin revision request for a courier application
create or replace function public.admin_request_rider_revision(
  target_user uuid,
  p_note text
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_clean_note text;
  v_cur_ver integer;
begin
  perform private.require_admin();

  v_clean_note := btrim(
    regexp_replace(
      replace(replace(coalesce(p_note, ''), E'\r\n', E'\n'), E'\r', E'\n'),
      '[\x00-\x09\x0B-\x1F\x7F]+',
      '',
      'g'
    )
  );
  if char_length(v_clean_note) < 5 or char_length(v_clean_note) > 1000 then
    raise exception 'Revision note must be between 5 and 1000 characters.' using errcode = '22023';
  end if;

  if not exists (select 1 from auth.users u where u.id = target_user) then
    raise exception 'Courier application not found.' using errcode = 'P0002';
  end if;

  update auth.users
  set raw_user_meta_data = coalesce(raw_user_meta_data, '{}'::jsonb)
    || jsonb_build_object(
      'rider_application_status', 'pending',
      'rider_revision_note', v_clean_note,
      'rider_revision_requested_at', now()::text,
      'rider_reviewed_at', now()::text
    )
  where id = target_user;

  -- An approved courier whose credentials are under revision must not keep
  -- claiming delivery jobs until the application is approved again.
  delete from private.platform_roles
  where user_id = target_user and role = 'rider';

  select coalesce(max(version_number), 1)
  into v_cur_ver
  from public.rider_application_history
  where rider_id = target_user;

  insert into public.rider_application_history (
    rider_id, version_number, event_type, actor_user_id, actor_role, note, snapshot
  ) values (
    target_user,
    v_cur_ver,
    'revision_requested',
    auth.uid(),
    'admin',
    v_clean_note,
    coalesce(public.build_rider_application_snapshot(target_user), '{}'::jsonb)
  );
end;
$$;

revoke all on function public.admin_request_rider_revision(uuid, text) from public, anon;
grant execute on function public.admin_request_rider_revision(uuid, text) to authenticated;

-- 5. Log review decisions (approved / rejected / suspended / reinstated)
create or replace function public.admin_review_rider_application(
  target_user uuid,
  decision text
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  normalized text := lower(trim(coalesce(decision, '')));
  current_meta jsonb;
  v_previous_status text;
  v_event text;
  v_cur_ver integer;
begin
  perform private.require_admin();

  if normalized not in ('approved', 'rejected', 'suspended') then
    raise exception 'Invalid rider review decision' using errcode = '22023';
  end if;

  select coalesce(u.raw_user_meta_data, '{}'::jsonb)
    into current_meta
  from auth.users u
  where u.id = target_user;

  if not found then
    raise exception 'Account not found' using errcode = '22023';
  end if;

  v_previous_status := coalesce(current_meta ->> 'rider_application_status', '');

  if normalized = 'approved' then
    -- Admin is explicitly (re)activating this courier; allow approving from
    -- pending, rejected, or suspended states (suspended profiles would fail
    -- private.require_active_target).
    update public.profiles
    set account_status = 'active'
    where id = target_user;

    if not found then
      raise exception 'Account not found' using errcode = '22023';
    end if;

    insert into private.platform_roles(user_id, role)
    values (target_user, 'rider')
    on conflict (user_id, role) do nothing;

    if not found then
      raise exception 'Account not found' using errcode = '22023';
    end if;

    update auth.users
    set raw_user_meta_data = coalesce(raw_user_meta_data, '{}'::jsonb)
      || jsonb_build_object(
        'rider_application_status', 'approved',
        'rider_reviewed_at', now()::text
      )
    where id = target_user;
  else
    -- rejected / suspended: revoke rider role and block sign-in.
    delete from private.platform_roles
    where user_id = target_user and role = 'rider';

    update public.profiles
    set account_status = 'suspended'
    where id = target_user;

    if not found then
      raise exception 'Account not found' using errcode = '22023';
    end if;

    update auth.users
    set raw_user_meta_data = coalesce(raw_user_meta_data, '{}'::jsonb)
      || jsonb_build_object(
        'rider_application_status', normalized,
        'rider_reviewed_at', now()::text
      )
    where id = target_user;
  end if;

  v_event := case
    when normalized = 'approved' and v_previous_status = 'suspended' then 'reinstated'
    else normalized
  end;

  select coalesce(max(version_number), 1)
  into v_cur_ver
  from public.rider_application_history
  where rider_id = target_user;

  insert into public.rider_application_history (
    rider_id, version_number, event_type, actor_user_id, actor_role, note, snapshot
  ) values (
    target_user,
    v_cur_ver,
    v_event,
    auth.uid(),
    'admin',
    null,
    coalesce(public.build_rider_application_snapshot(target_user), '{}'::jsonb)
  );
end;
$$;

revoke all on function public.admin_review_rider_application(uuid, text) from public, anon, authenticated;
grant execute on function public.admin_review_rider_application(uuid, text) to authenticated;

-- 6. Surface revision metadata and explicit pending status through the listing
drop function if exists public.admin_list_rider_applications();

create or replace function public.admin_list_rider_applications()
returns table (
  id uuid,
  display_name text,
  email text,
  phone_number text,
  account_status public.account_status,
  created_at timestamptz,
  is_approved_rider boolean,
  vehicle_info text,
  barangay text,
  license_number text,
  license_expiry text,
  license_document_url text,
  license_back_document_url text,
  vehicle_document_url text,
  rider_application_status text,
  revision_note text,
  revision_requested_at text
)
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.require_admin();

  return query
  select
    p.id,
    coalesce(nullif(p.display_name, ''), 'Mati Courier') as display_name,
    coalesce(u.email::text, '') as email,
    coalesce(p.contact_phone, '') as phone_number,
    p.account_status,
    p.created_at,
    (
      exists (
        select 1
        from private.platform_roles pr
        where pr.user_id = p.id and pr.role = 'rider'
      )
      and p.account_status = 'active'
    ) as is_approved_rider,
    coalesce(
      nullif(u.raw_user_meta_data ->> 'motorcycle_info', ''),
      'Motorcycle'
    ) as vehicle_info,
    coalesce(
      nullif(u.raw_user_meta_data ->> 'barangay', ''),
      nullif(p.default_barangay, ''),
      'Mati City'
    ) as barangay,
    coalesce(u.raw_user_meta_data ->> 'license_number', '') as license_number,
    coalesce(u.raw_user_meta_data ->> 'license_expiry', '') as license_expiry,
    coalesce(u.raw_user_meta_data ->> 'license_document_url', '') as license_document_url,
    coalesce(u.raw_user_meta_data ->> 'license_back_document_url', '') as license_back_document_url,
    coalesce(u.raw_user_meta_data ->> 'vehicle_document_url', '') as vehicle_document_url,
    case
      when coalesce(u.raw_user_meta_data ->> 'rider_application_status', '') in ('approved', 'rejected', 'suspended', 'pending')
        then u.raw_user_meta_data ->> 'rider_application_status'
      when exists (
        select 1 from private.platform_roles pr
        where pr.user_id = p.id and pr.role = 'rider'
      ) and p.account_status = 'active' then 'approved'
      when exists (
        select 1 from private.platform_roles pr
        where pr.user_id = p.id and pr.role = 'rider'
      ) and p.account_status = 'suspended' then 'suspended'
      when p.account_status = 'suspended' then 'rejected'
      else 'pending'
    end as rider_application_status,
    u.raw_user_meta_data ->> 'rider_revision_note' as revision_note,
    u.raw_user_meta_data ->> 'rider_revision_requested_at' as revision_requested_at
  from public.profiles p
  join auth.users u on u.id = p.id
  where
    exists (
      select 1
      from private.platform_roles pr
      where pr.user_id = p.id and pr.role = 'rider'
    )
    or (
      u.email_confirmed_at is not null
      and (
        nullif(u.raw_user_meta_data ->> 'license_number', '') is not null
        or nullif(u.raw_user_meta_data ->> 'license_document_url', '') is not null
        or nullif(u.raw_user_meta_data ->> 'vehicle_document_url', '') is not null
        or coalesce(u.raw_user_meta_data ->> 'rider_application_status', '') in ('approved', 'rejected', 'suspended', 'pending')
      )
    )
  order by p.created_at desc;
end;
$$;

revoke all on function public.admin_list_rider_applications() from public, anon, authenticated;
grant execute on function public.admin_list_rider_applications() to authenticated;

commit;
