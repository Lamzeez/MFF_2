-- Fix merchant_submit_store_application to insert into actual public.stores columns
-- (location geography point instead of nonexistent latitude/longitude columns)
-- while preserving 26 Mati barangays, 1..15 categories (with first-letter capitalization),
-- 1000-char description, and optional p_cover_image_url.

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
  p_cover_image_url text default null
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

  -- Store name: strip control characters, collapse spaces, require 2..120 chars & at least one letter
  v_clean_name := btrim(regexp_replace(regexp_replace(coalesce(p_name, ''), '[[:cntrl:]]+', ' ', 'g'), '\s+', ' ', 'g'));
  if char_length(v_clean_name) < 2 or char_length(v_clean_name) > 120 or v_clean_name !~ '[A-Za-z]' then
    raise exception 'Store name must be between 2 and 120 characters and include letters.' using errcode = '22023';
  end if;

  -- Categories: 1..15 trimmed non-empty categories, first letter auto-capitalized, deduplicated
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

  -- Barangay allowlist (all 26 official Mati City barangays + legacy Central alias)
  v_clean_barangay := btrim(regexp_replace(coalesce(p_barangay, ''), '[[:cntrl:]]+', '', 'g'));
  if v_clean_barangay = 'Central (Poblacion)' or v_clean_barangay = 'Central' then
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

  -- Street address: strip control characters, collapse spaces, require 8..500 chars & at least one letter
  v_clean_address := btrim(regexp_replace(regexp_replace(coalesce(p_address_text, ''), '[[:cntrl:]]+', ' ', 'g'), '\s+', ' ', 'g'));
  if char_length(v_clean_address) < 8 or char_length(v_clean_address) > 500 or v_clean_address !~ '[A-Za-z]' then
    raise exception 'Complete street address must be at least 8 characters and include street or landmark details.' using errcode = '22023';
  end if;

  -- Store contact phone: PH mobile (09XXXXXXXXX / +639XXXXXXXXX) or Davao Oriental landline (087XXXXXXX / +6387XXXXXXX)
  v_clean_phone := nullif(regexp_replace(btrim(coalesce(p_public_phone, '')), '[\s()-]+', '', 'g'), '');
  if v_clean_phone is null or v_clean_phone !~ '^(\+639\d{9}|09\d{9}|\+6387\d{7}|087\d{7})$' then
    raise exception 'Enter a valid Philippine mobile or (087) landline phone number.' using errcode = '22023';
  end if;

  -- Description: bounded to 4000 chars (includes category prefix + up to 1000 user chars)
  v_clean_desc := left(btrim(regexp_replace(coalesce(p_description, ''), '[[:cntrl:]]+', ' ', 'g')), 4000);

  -- Operating hours: strict 'Open 24 Hours' or 'HH:MM AM - HH:MM PM Daily'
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

  -- Map coordinates: strictly required and within Mati City / Davao Oriental bounds
  if p_latitude is null or p_longitude is null then
    raise exception 'Pin your store location on the map.' using errcode = '22023';
  end if;
  if p_latitude < 6.75 or p_latitude > 7.10 or p_longitude < 126.05 or p_longitude > 126.40 then
    raise exception 'Store map pin must be located within Mati City service boundaries.' using errcode = '22023';
  end if;
  v_location := extensions.st_setsrid(extensions.st_makepoint(p_longitude, p_latitude), 4326)::extensions.geography;

  -- Business permit URL: strictly required Supabase public storage HTTPS URL
  v_clean_doc := nullif(btrim(regexp_replace(coalesce(p_verification_document_url, ''), '[[:cntrl:]]+', '', 'g')), '');
  if v_clean_doc is null
     or char_length(v_clean_doc) > 1000
     or v_clean_doc !~ '^https://[^/\s]+/storage/v1/object/public/(store-branding|foodie-uploads)/[A-Za-z0-9_./-]+$' then
    raise exception 'Upload a valid Business Permit image.' using errcode = '22023';
  end if;

  -- Optional storefront cover photo URL
  v_clean_cover := nullif(btrim(regexp_replace(coalesce(p_cover_image_url, ''), '[[:cntrl:]]+', '', 'g')), '');
  if v_clean_cover is not null and (
     char_length(v_clean_cover) > 1000
     or v_clean_cover !~ '^https://[^/\s]+/storage/v1/object/public/(store-branding|foodie-uploads)/[A-Za-z0-9_./-]+$'
  ) then
    raise exception 'Invalid storefront cover photo URL.' using errcode = '22023';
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
    name,
    slug,
    categories,
    description,
    public_phone,
    address_text,
    barangay,
    location,
    approval_status,
    delivery_enabled,
    operating_hours,
    verification_document_url,
    cover_image_url
  ) values (
    v_clean_name,
    v_slug,
    v_clean_categories,
    v_clean_desc,
    v_clean_phone,
    v_clean_address,
    v_clean_barangay,
    v_location,
    'pending'::public.store_approval_status,
    coalesce(p_delivery_enabled, false),
    v_clean_hours,
    v_clean_doc,
    v_clean_cover
  )
  returning id, slug, approval_status
  into v_store_id, v_slug, v_status;

  insert into public.store_memberships (store_id, user_id, role, is_active)
  values (v_store_id, v_uid, 'owner'::public.store_role, true);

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
  text, text, text, text, text, text, boolean, double precision, double precision, text, text[], text
) from public, anon;
grant execute on function public.merchant_submit_store_application(
  text, text, text, text, text, text, boolean, double precision, double precision, text, text[], text
) to authenticated;
