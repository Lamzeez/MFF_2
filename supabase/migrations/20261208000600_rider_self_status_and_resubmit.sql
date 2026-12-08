-- Rider (courier) self-service application status + resubmission.
-- Mirrors public.merchant_get_own_store_application /
-- public.merchant_resubmit_store_application so a courier can see the same
-- status timeline and "Edit & Resubmit" experience as a store applicant.
--
-- Rider applications live in auth.users.raw_user_meta_data (documents,
-- license, vehicle) plus public.profiles (identity/account status). These
-- functions are SECURITY DEFINER but only ever act on auth.uid().

begin;

-- 1. Read the signed-in courier's own application
create or replace function public.rider_get_own_application()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_result jsonb;
begin
  if v_uid is null then
    raise exception 'Authentication required.' using errcode = '42501';
  end if;

  select jsonb_build_object(
    'id', p.id,
    'display_name', coalesce(nullif(p.display_name, ''), ''),
    'email', coalesce(u.email::text, ''),
    'phone_number', coalesce(p.contact_phone, ''),
    'account_status', p.account_status::text,
    'barangay', coalesce(
      nullif(u.raw_user_meta_data ->> 'barangay', ''),
      nullif(p.default_barangay, ''),
      'Central (City Proper/Poblacion)'
    ),
    'vehicle_info', coalesce(nullif(u.raw_user_meta_data ->> 'motorcycle_info', ''), ''),
    'license_number', coalesce(u.raw_user_meta_data ->> 'license_number', ''),
    'license_expiry', coalesce(u.raw_user_meta_data ->> 'license_expiry', ''),
    'license_document_url', coalesce(u.raw_user_meta_data ->> 'license_document_url', ''),
    'license_back_document_url', coalesce(u.raw_user_meta_data ->> 'license_back_document_url', ''),
    'vehicle_document_url', coalesce(u.raw_user_meta_data ->> 'vehicle_document_url', ''),
    'application_status',
      case
        when coalesce(u.raw_user_meta_data ->> 'rider_application_status', '') in ('approved', 'rejected', 'suspended', 'pending')
          then u.raw_user_meta_data ->> 'rider_application_status'
        when exists (
          select 1 from private.platform_roles pr
          where pr.user_id = p.id and pr.role = 'rider'
        ) and p.account_status = 'active' then 'approved'
        when p.account_status = 'suspended' then 'rejected'
        else 'pending'
      end,
    'revision_note', u.raw_user_meta_data ->> 'rider_revision_note',
    'revision_requested_at', u.raw_user_meta_data ->> 'rider_revision_requested_at'
  )
  into v_result
  from public.profiles p
  join auth.users u on u.id = p.id
  where p.id = v_uid
    and (
      exists (
        select 1 from private.platform_roles pr
        where pr.user_id = p.id and pr.role = 'rider'
      )
      or nullif(u.raw_user_meta_data ->> 'license_number', '') is not null
      or nullif(u.raw_user_meta_data ->> 'license_document_url', '') is not null
      or nullif(u.raw_user_meta_data ->> 'vehicle_document_url', '') is not null
      or coalesce(u.raw_user_meta_data ->> 'rider_application_status', '') in ('approved', 'rejected', 'suspended', 'pending')
    );

  return v_result;
end;
$$;

revoke all on function public.rider_get_own_application() from public, anon, authenticated;
grant execute on function public.rider_get_own_application() to authenticated;

-- 2. Resubmit the signed-in courier's own application
create or replace function public.rider_resubmit_application(
  p_display_name text,
  p_phone text,
  p_barangay text,
  p_motorcycle_info text,
  p_license_number text,
  p_license_expiry text,
  p_license_document_url text,
  p_license_back_document_url text,
  p_vehicle_document_url text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_meta jsonb;
  v_account_status public.account_status;
  v_clean_name text;
  v_clean_phone text;
  v_clean_barangay text;
  v_clean_vehicle text;
  v_clean_license text;
  v_clean_expiry text;
  v_front text;
  v_back text;
  v_vehicle_doc text;
  v_cur_ver integer;
begin
  if v_uid is null then
    raise exception 'Authentication required before resubmitting a courier application.' using errcode = '42501';
  end if;

  select
    coalesce(u.raw_user_meta_data, '{}'::jsonb),
    p.account_status
  into v_meta, v_account_status
  from auth.users u
  join public.profiles p on p.id = u.id
  where u.id = v_uid;

  if not found then
    raise exception 'Courier application not found.' using errcode = 'P0002';
  end if;

  if v_account_status <> 'active' then
    raise exception 'Only active courier accounts can resubmit an application.' using errcode = '42501';
  end if;

  if coalesce(v_meta ->> 'rider_application_status', '') not in ('', 'pending') then
    raise exception 'Only a pending courier application can be resubmitted.' using errcode = '42501';
  end if;

  v_clean_name := btrim(
    regexp_replace(
      regexp_replace(coalesce(p_display_name, ''), '[[:cntrl:]]+', ' ', 'g'),
      '\s+', ' ', 'g'
    )
  );
  if char_length(v_clean_name) < 3 or char_length(v_clean_name) > 120 or v_clean_name !~ '[A-Za-z]' then
    raise exception 'Full name must be between 3 and 120 characters and include letters.' using errcode = '22023';
  end if;

  v_clean_phone := nullif(regexp_replace(btrim(coalesce(p_phone, '')), '[\s()-]+', '', 'g'), '');
  if v_clean_phone is null or v_clean_phone !~ '^(\+639\d{9}|09\d{9})$' then
    raise exception 'Enter a valid Philippine mobile number.' using errcode = '22023';
  end if;

  v_clean_barangay := btrim(regexp_replace(coalesce(p_barangay, ''), '[[:cntrl:]]+', '', 'g'));
  if v_clean_barangay in ('Central (Poblacion)', 'Central') then
    v_clean_barangay := 'Central (City Proper/Poblacion)';
  end if;
  if v_clean_barangay not in (
    'Badas',
    'Bobon',
    'Buso',
    'Cabuaya',
    'Central (City Proper/Poblacion)',
    'Culian',
    'Dahican',
    'Danao',
    'Dawan',
    'Don Enrique Lopez',
    'Don Martin Marundan',
    'Don Salvador Lopez, Sr.',
    'Langka',
    'Lawigan',
    'Libudon',
    'Luban',
    'Macambol',
    'Mamali',
    'Matiao',
    'Mayo',
    'Sainz',
    'Sanghay',
    'Tagabakid',
    'Tagbinonga',
    'Taguibo',
    'Tamisan'
  ) then
    raise exception 'Select a valid Mati City barangay.' using errcode = '22023';
  end if;

  v_clean_vehicle := btrim(
    regexp_replace(
      regexp_replace(coalesce(p_motorcycle_info, ''), '[[:cntrl:]]+', ' ', 'g'),
      '\s+', ' ', 'g'
    )
  );
  if char_length(v_clean_vehicle) < 3 or char_length(v_clean_vehicle) > 120 or v_clean_vehicle !~ '[A-Za-z]' then
    raise exception 'Enter a valid motorcycle make, model, and plate number.' using errcode = '22023';
  end if;

  v_clean_license := upper(btrim(regexp_replace(coalesce(p_license_number, ''), '[[:cntrl:]]+', '', 'g')));
  if v_clean_license !~ '^[A-Z0-9]{1,3}-[0-9]{2}-[0-9]{6}$' then
    raise exception 'Use the Philippine LTO license format (e.g. L02-19-123456).' using errcode = '22023';
  end if;

  v_clean_expiry := btrim(coalesce(p_license_expiry, ''));
  if v_clean_expiry !~ '^\d{4}-\d{2}-\d{2}$' then
    raise exception 'Use the license expiry format YYYY-MM-DD.' using errcode = '22023';
  end if;
  if v_clean_expiry::date <= current_date then
    raise exception 'Driver''s license is expired. Expiry date must be in the future.' using errcode = '22023';
  end if;

  v_front := nullif(btrim(coalesce(p_license_document_url, '')), '');
  v_back := nullif(btrim(coalesce(p_license_back_document_url, '')), '');
  v_vehicle_doc := nullif(btrim(coalesce(p_vehicle_document_url, '')), '');
  if v_front is null or v_back is null or v_vehicle_doc is null then
    raise exception 'Upload the front and back of your Driver''s License and your Vehicle Registration (OR/CR).' using errcode = '22023';
  end if;
  if v_front !~ '^https://[^/\s]+/storage/v1/object/public/(store-branding|foodie-uploads)/[A-Za-z0-9_./-]+$' then
    raise exception 'Upload a valid Driver''s License (front) image.' using errcode = '22023';
  end if;
  if v_back !~ '^https://[^/\s]+/storage/v1/object/public/(store-branding|foodie-uploads)/[A-Za-z0-9_./-]+$' then
    raise exception 'Upload a valid Driver''s License (back) image.' using errcode = '22023';
  end if;
  if v_vehicle_doc !~ '^https://[^/\s]+/storage/v1/object/public/(store-branding|foodie-uploads)/[A-Za-z0-9_./-]+$' then
    raise exception 'Upload a valid Vehicle Registration (OR/CR) image.' using errcode = '22023';
  end if;

  update public.profiles
  set
    display_name = v_clean_name,
    contact_phone = v_clean_phone,
    default_barangay = v_clean_barangay
  where id = v_uid;

  update auth.users
  set raw_user_meta_data = coalesce(raw_user_meta_data, '{}'::jsonb)
    || jsonb_build_object(
      'display_name', v_clean_name,
      'contact_phone', v_clean_phone,
      'barangay', v_clean_barangay,
      'motorcycle_info', v_clean_vehicle,
      'license_number', v_clean_license,
      'license_expiry', v_clean_expiry,
      'license_document_url', v_front,
      'license_back_document_url', v_back,
      'vehicle_document_url', v_vehicle_doc,
      'rider_application_status', 'pending',
      'rider_revision_note', null,
      'rider_revision_requested_at', null,
      'rider_resubmitted_at', now()::text,
      'rider_reviewed_at', null
    )
  where id = v_uid;

  select coalesce(max(version_number), 0) + 1
  into v_cur_ver
  from public.rider_application_history
  where rider_id = v_uid;

  insert into public.rider_application_history (
    rider_id, version_number, event_type, actor_user_id, actor_role, note, snapshot
  ) values (
    v_uid,
    v_cur_ver,
    'resubmitted',
    v_uid,
    'rider',
    null,
    coalesce(public.build_rider_application_snapshot(v_uid), '{}'::jsonb)
  );

  return jsonb_build_object(
    'application_status', 'pending',
    'revision_note', null
  );
end;
$$;

revoke all on function public.rider_resubmit_application(
  text, text, text, text, text, text, text, text, text
) from public, anon, authenticated;
grant execute on function public.rider_resubmit_application(
  text, text, text, text, text, text, text, text, text
) to authenticated;

commit;
