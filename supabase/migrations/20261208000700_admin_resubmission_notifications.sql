-- Admin notifications for application resubmissions.
-- Surfaces `last_resubmitted_at` through both System Admin application
-- listings so the admin notification bell can flag a resubmitted store or
-- rider application as a distinct unread "resubmitted" item.
--
-- Riders already record `rider_resubmitted_at` in auth.users metadata when
-- they resubmit (20261208000600); this migration only exposes it.
-- Stores have no resubmission timestamp, so this adds the column plus a
-- trigger that stamps it when a pending store's revision note is cleared
-- by merchant_resubmit_store_application (revision_note: value -> null).

begin;

-- 1. Store resubmission timestamp + trigger
alter table public.stores
  add column if not exists last_resubmitted_at timestamptz;

create or replace function public.set_store_last_resubmitted_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if old.revision_note is not null
     and new.revision_note is null
     and old.approval_status = 'pending'::public.store_approval_status
     and new.approval_status = 'pending'::public.store_approval_status then
    new.last_resubmitted_at := now();
  end if;
  return new;
end;
$$;

drop trigger if exists trg_stores_last_resubmitted_at on public.stores;

create trigger trg_stores_last_resubmitted_at
  before update of revision_note on public.stores
  for each row
  execute function public.set_store_last_resubmitted_at();

grant execute on function public.set_store_last_resubmitted_at() to authenticated;

-- 2. Store listing RPC: latest definition (20261112000500) + last_resubmitted_at
drop function if exists public.admin_list_store_applications();

create or replace function public.admin_list_store_applications()
returns table (
  id uuid,
  name text,
  slug text,
  categories text[],
  description text,
  public_phone text,
  operating_hours text,
  address_text text,
  barangay text,
  latitude double precision,
  longitude double precision,
  verification_document_url text,
  cover_image_url text,
  approval_status text,
  archived_at timestamptz,
  created_at timestamptz,
  owner_name text,
  owner_email text,
  owner_phone text,
  last_resubmitted_at timestamptz
)
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.require_admin();

  return query
  select
    s.id,
    s.name,
    s.slug,
    coalesce(s.categories, array['Karenderias']::text[]) as categories,
    coalesce(s.description, '') as description,
    s.public_phone,
    coalesce(s.operating_hours, '07:00 AM - 08:00 PM Daily') as operating_hours,
    coalesce(s.address_text, '') as address_text,
    coalesce(s.barangay, '') as barangay,
    case
      when s.location is not null then extensions.st_y(s.location::extensions.geometry)
      else null
    end as latitude,
    case
      when s.location is not null then extensions.st_x(s.location::extensions.geometry)
      else null
    end as longitude,
    s.verification_document_url,
    s.cover_image_url,
    s.approval_status::text as approval_status,
    s.archived_at,
    s.created_at,
    owner_info.owner_name,
    owner_info.owner_email,
    owner_info.owner_phone,
    s.last_resubmitted_at
  from public.stores s
  left join lateral (
    select
      coalesce(nullif(btrim(p.display_name), ''), 'Store Owner') as owner_name,
      coalesce(u.email::text, '') as owner_email,
      coalesce(p.contact_phone, '') as owner_phone
    from public.store_memberships sm
    join public.profiles p on p.id = sm.user_id
    left join auth.users u on u.id = sm.user_id
    where sm.store_id = s.id
      and sm.is_active
    order by (sm.role = 'owner') desc, sm.created_at asc
    limit 1
  ) owner_info on true
  order by s.created_at desc;
end;
$$;

revoke all on function public.admin_list_store_applications() from public, anon, authenticated;
grant execute on function public.admin_list_store_applications() to authenticated;

-- 3. Rider listing RPC: latest definition (20261208000500) + last_resubmitted_at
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
  revision_requested_at text,
  last_resubmitted_at timestamptz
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
    u.raw_user_meta_data ->> 'rider_revision_requested_at' as revision_requested_at,
    (nullif(u.raw_user_meta_data ->> 'rider_resubmitted_at', ''))::timestamptz as last_resubmitted_at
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
