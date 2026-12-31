-- Migration: 20261230000100_admin_store_tax_and_rider_qr_sync.sql
-- Purpose:
--   1. Persist tax_classification, tax_tin, and bir_cor_url directly inside
--      merchant_submit_store_application() and merchant_resubmit_store_application()
--      so store owners do not rely on direct client-side stores UPDATE grants.
--   2. Expose tax_classification, tax_tin, bir_cor_url, and tax_verified from
--      admin_list_store_applications().
--   3. Provide admin_set_store_tax_verified(uuid, boolean) for System Admin VAT verification.
--   4. Expose driver_instapay_qr_url from admin_list_rider_applications().

begin;

-- 1. Update merchant_submit_store_application with optional tax fields
drop function if exists public.merchant_submit_store_application(
  text, text, text, text, text, text, boolean, double precision, double precision, text, text[], text
);

create or replace function public.merchant_submit_store_application(
  p_name text,
  p_address_text text,
  p_barangay text,
  p_public_phone text,
  p_description text,
  p_operating_hours text,
  p_delivery_enabled boolean,
  p_latitude double precision,
  p_longitude double precision,
  p_verification_document_url text,
  p_categories text[] default array['Meals']::text[],
  p_cover_image_url text default null,
  p_tax_classification text default 'non_vat',
  p_tax_tin text default null,
  p_bir_cor_url text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_uid uuid := auth.uid();
  v_clean_name text;
  v_clean_address text;
  v_clean_barangay text;
  v_clean_phone text;
  v_clean_desc text;
  v_clean_hours text;
  v_clean_doc text;
  v_clean_cover text;
  v_clean_tax_class text;
  v_clean_tin text;
  v_clean_bir_cor text;
  v_hours_parts text[];
  v_location extensions.geography;
  v_raw_cat text;
  v_norm_cat text;
  v_clean_categories text[] := array[]::text[];
  v_seen_lower text[] := array[]::text[];
  v_base_slug text;
  v_slug text;
  v_store_id uuid;
  v_status public.store_approval_status;
begin
  if v_uid is null then
    raise exception 'Authentication required before submitting a store application.' using errcode = '42501';
  end if;

  v_clean_name := btrim(regexp_replace(regexp_replace(coalesce(p_name, ''), '[[:cntrl:]]+', ' ', 'g'), '\s+', ' ', 'g'));
  if char_length(v_clean_name) < 2 or char_length(v_clean_name) > 120 or v_clean_name !~ '[A-Za-z]' then
    raise exception 'Store name must be between 2 and 120 characters and include letters.' using errcode = '22023';
  end if;

  foreach v_raw_cat in array coalesce(p_categories, array['Meals']::text[]) loop
    v_norm_cat := btrim(regexp_replace(regexp_replace(coalesce(v_raw_cat, ''), '[[:cntrl:]]+', ' ', 'g'), '\s+', ' ', 'g'));
    if char_length(v_norm_cat) between 2 and 40 then
      v_norm_cat := upper(left(v_norm_cat, 1)) || substr(v_norm_cat, 2);
      if not (lower(v_norm_cat) = any(v_seen_lower)) and cardinality(v_clean_categories) < 15 then
        v_clean_categories := array_append(v_clean_categories, v_norm_cat);
        v_seen_lower := array_append(v_seen_lower, lower(v_norm_cat));
      end if;
    end if;
  end loop;

  if cardinality(v_clean_categories) = 0 then
    v_clean_categories := array['Meals']::text[];
  end if;

  v_clean_barangay := btrim(regexp_replace(coalesce(p_barangay, ''), '[[:cntrl:]]+', '', 'g'));
  if v_clean_barangay = 'Central (Poblacion)' or v_clean_barangay = 'Central' then
    v_clean_barangay := 'Central (City Proper/Poblacion)';
  end if;
  if v_clean_barangay not in (
    'Badas','Bobon','Buso','Cabuaya','Central (City Proper/Poblacion)','Culian',
    'Dahican','Danao','Dawan','Don Enrique Lopez','Don Martin Marundan',
    'Don Salvador Lopez, Sr.','Langka','Lawigan','Libudon','Luban','Macambol',
    'Mamali','Matiao','Mayo','Sainz','Sanghay','Tagabakid','Tagbinonga','Taguibo','Tamisan'
  ) then
    raise exception 'Select a valid Mati City barangay.' using errcode = '22023';
  end if;

  v_clean_address := btrim(regexp_replace(regexp_replace(coalesce(p_address_text, ''), '[[:cntrl:]]+', ' ', 'g'), '\s+', ' ', 'g'));
  if char_length(v_clean_address) < 8 or char_length(v_clean_address) > 500 or v_clean_address !~ '[A-Za-z]' then
    raise exception 'Complete street address must be at least 8 characters and include street or landmark details.' using errcode = '22023';
  end if;

  v_clean_phone := nullif(regexp_replace(btrim(coalesce(p_public_phone, '')), '[\s()-]+', '', 'g'), '');
  if v_clean_phone is null or v_clean_phone !~ '^(\+639\d{9}|09\d{9}|\+6387\d{7}|087\d{7})$' then
    raise exception 'Enter a valid Philippine mobile or (087) landline phone number.' using errcode = '22023';
  end if;

  v_clean_desc := left(
    btrim(
      regexp_replace(
        replace(replace(coalesce(p_description, ''), E'\r\n', E'\n'), E'\r', E'\n'),
        '[\x00-\x09\x0B-\x1F\x7F]+',
        '',
        'g'
      )
    ),
    4000
  );

  v_clean_hours := btrim(regexp_replace(coalesce(p_operating_hours, ''), '[[:cntrl:]]+', ' ', 'g'));
  if v_clean_hours <> 'Open 24 Hours' then
    if v_clean_hours !~ '^(0?[1-9]|1[0-2]):[0-5]\d (AM|PM) - (0?[1-9]|1[0-2]):[0-5]\d (AM|PM) Daily$' then
      raise exception 'Select valid opening and closing hours or choose Open 24 Hours.' using errcode = '22023';
    end if;
    v_hours_parts := regexp_match(v_clean_hours, '^((?:0?[1-9]|1[0-2]):[0-5]\d (?:AM|PM)) - ((?:0?[1-9]|1[0-2]):[0-5]\d (?:AM|PM)) Daily$');
    if v_hours_parts is null or v_hours_parts[1] = v_hours_parts[2] then
      raise exception 'Closing time must differ from opening time.' using errcode = '22023';
    end if;
  end if;

  if p_latitude is null or p_longitude is null then
    raise exception 'Pin your store location on the map.' using errcode = '22023';
  end if;
  if p_latitude < 6.75 or p_latitude > 7.10 or p_longitude < 126.05 or p_longitude > 126.40 then
    raise exception 'Store map pin must be located within Mati City service boundaries.' using errcode = '22023';
  end if;
  v_location := extensions.st_setsrid(extensions.st_makepoint(p_longitude, p_latitude), 4326)::extensions.geography;

  v_clean_doc := nullif(btrim(regexp_replace(coalesce(p_verification_document_url, ''), '[[:cntrl:]]+', '', 'g')), '');
  if v_clean_doc is null
     or char_length(v_clean_doc) > 1000
     or v_clean_doc !~ '^https://[^/\s]+/storage/v1/object/public/(store-branding|foodie-uploads)/[A-Za-z0-9_./-]+$' then
    raise exception 'Upload a valid Business Permit image.' using errcode = '22023';
  end if;

  v_clean_cover := nullif(btrim(regexp_replace(coalesce(p_cover_image_url, ''), '[[:cntrl:]]+', '', 'g')), '');
  if v_clean_cover is not null and (
     char_length(v_clean_cover) > 1000
     or v_clean_cover !~ '^https://[^/\s]+/storage/v1/object/public/(store-branding|foodie-uploads)/[A-Za-z0-9_./-]+$'
  ) then
    raise exception 'Invalid storefront cover photo URL.' using errcode = '22023';
  end if;

  v_clean_tax_class := case
    when lower(btrim(coalesce(p_tax_classification, ''))) = 'vat_registered' then 'vat_registered'
    else 'non_vat'
  end;
  v_clean_tin := nullif(left(btrim(regexp_replace(coalesce(p_tax_tin, ''), '[[:cntrl:]]+', '', 'g')), 40), '');
  v_clean_bir_cor := nullif(btrim(regexp_replace(coalesce(p_bir_cor_url, ''), '[[:cntrl:]]+', '', 'g')), '');
  if v_clean_bir_cor is not null and (
     char_length(v_clean_bir_cor) > 1000
     or v_clean_bir_cor !~ '^https://[^/\s]+/storage/v1/object/public/(store-branding|foodie-uploads)/[A-Za-z0-9_./-]+$'
  ) then
    raise exception 'Invalid BIR Form 2303 image URL.' using errcode = '22023';
  end if;
  if v_clean_tax_class = 'vat_registered' and v_clean_bir_cor is null then
    raise exception 'Upload your BIR Form 2303 (COR) to register as VAT-Registered.' using errcode = '22023';
  end if;

  v_base_slug := regexp_replace(lower(v_clean_name), '[^a-z0-9]+', '-', 'g');
  v_base_slug := regexp_replace(v_base_slug, '(^-+|-+$)', '', 'g');
  if v_base_slug = '' then
    v_base_slug := 'store';
  end if;
  v_base_slug := left(v_base_slug, 160);
  v_slug := v_base_slug;

  if exists (select 1 from public.stores where slug = v_slug) then
    v_slug := left(v_base_slug, 170) || '-' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 6);
  end if;

  insert into public.stores (
    name, slug, categories, description, public_phone, address_text, barangay,
    location, approval_status, delivery_enabled, operating_hours,
    verification_document_url, cover_image_url,
    tax_classification, tax_tin, bir_cor_url, tax_verified
  ) values (
    v_clean_name, v_slug, v_clean_categories, v_clean_desc, v_clean_phone,
    v_clean_address, v_clean_barangay, v_location, 'pending'::public.store_approval_status,
    coalesce(p_delivery_enabled, false), v_clean_hours, v_clean_doc, v_clean_cover,
    v_clean_tax_class, v_clean_tin, v_clean_bir_cor, false
  )
  returning id, slug, approval_status
  into v_store_id, v_slug, v_status;

  insert into public.store_memberships (store_id, user_id, role, is_active)
  values (v_store_id, v_uid, 'owner'::public.store_role, true);

  insert into public.store_application_history (
    store_id, version_number, event_type, actor_user_id, actor_role, note, snapshot
  ) values (
    v_store_id, 1, 'submitted', v_uid, 'merchant', null,
    public.build_store_application_snapshot(v_store_id)
  );

  return jsonb_build_object(
    'id', v_store_id,
    'name', v_clean_name,
    'slug', v_slug,
    'categories', to_jsonb(v_clean_categories),
    'approval_status', v_status::text
  );
end;
$$;

revoke all on function public.merchant_submit_store_application(
  text, text, text, text, text, text, boolean, double precision, double precision, text, text[], text, text, text, text
) from public, anon, authenticated;
grant execute on function public.merchant_submit_store_application(
  text, text, text, text, text, text, boolean, double precision, double precision, text, text[], text, text, text, text
) to authenticated;

-- 2. Update merchant_resubmit_store_application with optional tax fields
drop function if exists public.merchant_resubmit_store_application(
  uuid, text, text, text, text, text, text, boolean, double precision, double precision, text, text[], text
);

create or replace function public.merchant_resubmit_store_application(
  p_store_id uuid,
  p_name text,
  p_address_text text,
  p_barangay text,
  p_public_phone text,
  p_description text,
  p_operating_hours text,
  p_delivery_enabled boolean,
  p_latitude double precision,
  p_longitude double precision,
  p_verification_document_url text,
  p_categories text[] default array['Meals']::text[],
  p_cover_image_url text default null,
  p_tax_classification text default null,
  p_tax_tin text default null,
  p_bir_cor_url text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_uid uuid := auth.uid();
  v_store public.stores%rowtype;
  v_clean_name text;
  v_clean_address text;
  v_clean_barangay text;
  v_clean_phone text;
  v_clean_desc text;
  v_clean_hours text;
  v_clean_doc text;
  v_clean_cover text;
  v_clean_tax_class text;
  v_clean_tin text;
  v_clean_bir_cor text;
  v_hours_parts text[];
  v_location extensions.geography;
  v_raw_cat text;
  v_norm_cat text;
  v_clean_categories text[] := array[]::text[];
  v_seen_lower text[] := array[]::text[];
  v_slug text;
  v_status public.store_approval_status;
  v_next_ver integer;
begin
  if v_uid is null then
    raise exception 'Authentication required.' using errcode = '42501';
  end if;

  select * into v_store from public.stores where id = p_store_id;
  if not found then
    raise exception 'Store application not found.' using errcode = 'P0002';
  end if;

  if not exists (
    select 1 from public.store_memberships sm
    where sm.store_id = p_store_id
      and sm.user_id = v_uid
      and sm.role = 'owner'
      and sm.is_active = true
  ) then
    raise exception 'Only the store owner can resubmit this application.' using errcode = '42501';
  end if;

  if v_store.approval_status <> 'pending' then
    raise exception 'Only pending store applications can be revised and resubmitted.' using errcode = '22023';
  end if;

  v_clean_name := btrim(regexp_replace(regexp_replace(coalesce(p_name, ''), '[[:cntrl:]]+', ' ', 'g'), '\s+', ' ', 'g'));
  if char_length(v_clean_name) < 2 or char_length(v_clean_name) > 120 or v_clean_name !~ '[A-Za-z]' then
    raise exception 'Store name must be between 2 and 120 characters and include letters.' using errcode = '22023';
  end if;

  foreach v_raw_cat in array coalesce(p_categories, array['Meals']::text[]) loop
    v_norm_cat := btrim(regexp_replace(regexp_replace(coalesce(v_raw_cat, ''), '[[:cntrl:]]+', ' ', 'g'), '\s+', ' ', 'g'));
    if char_length(v_norm_cat) between 2 and 40 then
      v_norm_cat := upper(left(v_norm_cat, 1)) || substr(v_norm_cat, 2);
      if not (lower(v_norm_cat) = any(v_seen_lower)) and cardinality(v_clean_categories) < 15 then
        v_clean_categories := array_append(v_clean_categories, v_norm_cat);
        v_seen_lower := array_append(v_seen_lower, lower(v_norm_cat));
      end if;
    end if;
  end loop;

  if cardinality(v_clean_categories) = 0 then
    v_clean_categories := array['Meals']::text[];
  end if;

  v_clean_barangay := btrim(regexp_replace(coalesce(p_barangay, ''), '[[:cntrl:]]+', '', 'g'));
  if v_clean_barangay = 'Central (Poblacion)' or v_clean_barangay = 'Central' then
    v_clean_barangay := 'Central (City Proper/Poblacion)';
  end if;
  if v_clean_barangay not in (
    'Badas','Bobon','Buso','Cabuaya','Central (City Proper/Poblacion)','Culian',
    'Dahican','Danao','Dawan','Don Enrique Lopez','Don Martin Marundan',
    'Don Salvador Lopez, Sr.','Langka','Lawigan','Libudon','Luban','Macambol',
    'Mamali','Matiao','Mayo','Sainz','Sanghay','Tagabakid','Tagbinonga','Taguibo','Tamisan'
  ) then
    raise exception 'Select a valid Mati City barangay.' using errcode = '22023';
  end if;

  v_clean_address := btrim(regexp_replace(regexp_replace(coalesce(p_address_text, ''), '[[:cntrl:]]+', ' ', 'g'), '\s+', ' ', 'g'));
  if char_length(v_clean_address) < 8 or char_length(v_clean_address) > 500 or v_clean_address !~ '[A-Za-z]' then
    raise exception 'Complete street address must be at least 8 characters and include street or landmark details.' using errcode = '22023';
  end if;

  v_clean_phone := nullif(regexp_replace(btrim(coalesce(p_public_phone, '')), '[\s()-]+', '', 'g'), '');
  if v_clean_phone is null or v_clean_phone !~ '^(\+639\d{9}|09\d{9}|\+6387\d{7}|087\d{7})$' then
    raise exception 'Enter a valid Philippine mobile or (087) landline phone number.' using errcode = '22023';
  end if;

  v_clean_desc := left(
    btrim(
      regexp_replace(
        replace(replace(coalesce(p_description, ''), E'\r\n', E'\n'), E'\r', E'\n'),
        '[\x00-\x09\x0B-\x1F\x7F]+',
        '',
        'g'
      )
    ),
    4000
  );

  v_clean_hours := btrim(regexp_replace(coalesce(p_operating_hours, ''), '[[:cntrl:]]+', ' ', 'g'));
  if v_clean_hours <> 'Open 24 Hours' then
    if v_clean_hours !~ '^(0?[1-9]|1[0-2]):[0-5]\d (AM|PM) - (0?[1-9]|1[0-2]):[0-5]\d (AM|PM) Daily$' then
      raise exception 'Select valid opening and closing hours or choose Open 24 Hours.' using errcode = '22023';
    end if;
    v_hours_parts := regexp_match(v_clean_hours, '^((?:0?[1-9]|1[0-2]):[0-5]\d (?:AM|PM)) - ((?:0?[1-9]|1[0-2]):[0-5]\d (?:AM|PM)) Daily$');
    if v_hours_parts is null or v_hours_parts[1] = v_hours_parts[2] then
      raise exception 'Closing time must differ from opening time.' using errcode = '22023';
    end if;
  end if;

  if p_latitude is null or p_longitude is null then
    raise exception 'Pin your store location on the map.' using errcode = '22023';
  end if;
  if p_latitude < 6.75 or p_latitude > 7.10 or p_longitude < 126.05 or p_longitude > 126.40 then
    raise exception 'Store map pin must be located within Mati City service boundaries.' using errcode = '22023';
  end if;
  v_location := extensions.st_setsrid(extensions.st_makepoint(p_longitude, p_latitude), 4326)::extensions.geography;

  v_clean_doc := nullif(btrim(regexp_replace(coalesce(p_verification_document_url, ''), '[[:cntrl:]]+', '', 'g')), '');
  if v_clean_doc is null
     or char_length(v_clean_doc) > 1000
     or v_clean_doc !~ '^https://[^/\s]+/storage/v1/object/public/(store-branding|foodie-uploads)/[A-Za-z0-9_./-]+$' then
    raise exception 'Upload a valid Business Permit image.' using errcode = '22023';
  end if;

  v_clean_cover := nullif(btrim(regexp_replace(coalesce(p_cover_image_url, ''), '[[:cntrl:]]+', '', 'g')), '');
  if v_clean_cover is not null and (
     char_length(v_clean_cover) > 1000
     or v_clean_cover !~ '^https://[^/\s]+/storage/v1/object/public/(store-branding|foodie-uploads)/[A-Za-z0-9_./-]+$'
  ) then
    raise exception 'Invalid storefront cover photo URL.' using errcode = '22023';
  end if;

  v_clean_tax_class := case
    when p_tax_classification is null then coalesce(v_store.tax_classification, 'non_vat')
    when lower(btrim(p_tax_classification)) = 'vat_registered' then 'vat_registered'
    else 'non_vat'
  end;
  v_clean_tin := case
    when p_tax_tin is null then v_store.tax_tin
    else nullif(left(btrim(regexp_replace(p_tax_tin, '[[:cntrl:]]+', '', 'g')), 40), '')
  end;
  v_clean_bir_cor := case
    when p_bir_cor_url is null then v_store.bir_cor_url
    else nullif(btrim(regexp_replace(p_bir_cor_url, '[[:cntrl:]]+', '', 'g')), '')
  end;
  if v_clean_bir_cor is not null and (
     char_length(v_clean_bir_cor) > 1000
     or v_clean_bir_cor !~ '^https://[^/\s]+/storage/v1/object/public/(store-branding|foodie-uploads)/[A-Za-z0-9_./-]+$'
  ) then
    raise exception 'Invalid BIR Form 2303 image URL.' using errcode = '22023';
  end if;
  if v_clean_tax_class = 'vat_registered' and v_clean_bir_cor is null then
    raise exception 'Upload your BIR Form 2303 (COR) to register as VAT-Registered.' using errcode = '22023';
  end if;

  update public.stores
  set
    name = v_clean_name,
    categories = v_clean_categories,
    description = v_clean_desc,
    public_phone = v_clean_phone,
    address_text = v_clean_address,
    barangay = v_clean_barangay,
    location = v_location,
    delivery_enabled = coalesce(p_delivery_enabled, false),
    operating_hours = v_clean_hours,
    verification_document_url = v_clean_doc,
    cover_image_url = v_clean_cover,
    tax_classification = v_clean_tax_class,
    tax_tin = v_clean_tin,
    bir_cor_url = v_clean_bir_cor,
    tax_verified = case
      when v_clean_tax_class <> coalesce(v_store.tax_classification, 'non_vat')
        or coalesce(v_clean_bir_cor, '') <> coalesce(v_store.bir_cor_url, '')
      then false
      else v_store.tax_verified
    end,
    revision_note = null,
    revision_requested_at = null
  where id = p_store_id
  returning slug, approval_status
  into v_slug, v_status;

  select coalesce(max(version_number), 0) + 1
  into v_next_ver
  from public.store_application_history
  where store_id = p_store_id;

  insert into public.store_application_history (
    store_id, version_number, event_type, actor_user_id, actor_role, note, snapshot
  ) values (
    p_store_id, v_next_ver, 'resubmitted', v_uid, 'merchant', null,
    public.build_store_application_snapshot(p_store_id)
  );

  return jsonb_build_object(
    'id', p_store_id,
    'name', v_clean_name,
    'slug', v_slug,
    'categories', to_jsonb(v_clean_categories),
    'approval_status', v_status::text
  );
end;
$$;

revoke all on function public.merchant_resubmit_store_application(
  uuid, text, text, text, text, text, text, boolean, double precision, double precision, text, text[], text, text, text, text
) from public, anon, authenticated;
grant execute on function public.merchant_resubmit_store_application(
  uuid, text, text, text, text, text, text, boolean, double precision, double precision, text, text[], text, text, text, text
) to authenticated;

-- 3. Admin RPC to verify/unverify a store's VAT status securely
create or replace function public.admin_set_store_tax_verified(
  p_store_id uuid,
  p_verified boolean
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_next boolean := coalesce(p_verified, false);
begin
  perform private.require_admin();

  update public.stores
  set tax_verified = v_next
  where id = p_store_id;

  if not found then
    raise exception 'Store not found.' using errcode = 'P0002';
  end if;

  return v_next;
end;
$$;

revoke all on function public.admin_set_store_tax_verified(uuid, boolean) from public, anon, authenticated;
grant execute on function public.admin_set_store_tax_verified(uuid, boolean) to authenticated;

-- 4. Update admin_list_store_applications() to include BIR tax classification, TIN, Form 2303 URL, and tax_verified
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
  last_resubmitted_at timestamptz,
  tax_classification text,
  tax_tin text,
  bir_cor_url text,
  tax_verified boolean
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
    s.last_resubmitted_at,
    coalesce(s.tax_classification, 'non_vat') as tax_classification,
    s.tax_tin,
    s.bir_cor_url,
    coalesce(s.tax_verified, false) as tax_verified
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

-- 5. Update admin_list_rider_applications() to include driver_instapay_qr_url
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
  last_resubmitted_at timestamptz,
  driver_instapay_qr_url text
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
    (nullif(u.raw_user_meta_data ->> 'rider_resubmitted_at', ''))::timestamptz as last_resubmitted_at,
    coalesce(
      nullif(p.driver_instapay_qr_url, ''),
      u.raw_user_meta_data ->> 'driver_instapay_qr_url',
      ''
    ) as driver_instapay_qr_url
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
