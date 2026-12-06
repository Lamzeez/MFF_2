-- Exclude unverified courier signups (email not yet confirmed) from System Admin
-- pending rider applications until they complete email OTP verification.

begin;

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
  rider_application_status text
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
      when coalesce(u.raw_user_meta_data ->> 'rider_application_status', '') in ('approved', 'rejected', 'suspended')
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
    end as rider_application_status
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
        or coalesce(u.raw_user_meta_data ->> 'rider_application_status', '') in ('approved', 'rejected', 'suspended')
      )
    )
  order by p.created_at desc;
end;
$$;

revoke all on function public.admin_list_rider_applications() from public, anon, authenticated;
grant execute on function public.admin_list_rider_applications() to authenticated;

commit;
