-- Expand store categories (Halal, Non-Halal, Salad, Meat + custom "Others"),
-- allow all 26 official Mati City barangays, extend description limit to 1000 chars,
-- and accept optional storefront cover photo during merchant registration.

alter table public.stores
  drop constraint if exists stores_categories_valid_chk;

alter table public.stores
  add constraint stores_categories_valid_chk
  check (
    cardinality(categories) between 1 and 15
    and not ('' = any(categories))
  );

drop function if exists public.merchant_submit_store_application(
  text,
  text,
  text,
  text,
  text,
  text,
  boolean,
  double precision,
  double precision,
  text,
  text[]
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
  p_cover_image_url text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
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
  v_raw_cat text;
  v_norm_cat text;
  v_clean_categories text[] := array[]::text[];
  v_seen_lower text[] := array[]::text[];
  v_base_slug text;
  v_slug text;
  v_suffix integer := 0;
  v_store public.stores%rowtype;
begin
  if v_uid is null then
    raise exception 'Authentication required before submitting a store application.';
  end if;

  v_clean_name := regexp_replace(btrim(coalesce(p_name, '')), '\s+', ' ', 'g');
  if char_length(v_clean_name) < 2 or char_length(v_clean_name) > 80 then
    raise exception 'Store name must be between 2 and 80 characters.';
  end if;

  v_clean_address := regexp_replace(btrim(coalesce(p_address_text, '')), '\s+', ' ', 'g');
  if char_length(v_clean_address) < 5 or char_length(v_clean_address) > 200 then
    raise exception 'Street address must be between 5 and 200 characters.';
  end if;

  v_clean_barangay := btrim(coalesce(p_barangay, ''));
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
    raise exception 'Select a valid Mati City barangay.';
  end if;

  v_clean_phone := nullif(btrim(coalesce(p_public_phone, '')), '');
  v_clean_desc := btrim(coalesce(p_description, ''));
  if char_length(v_clean_desc) > 1000 then
    raise exception 'Store description must not exceed 1000 characters.';
  end if;

  v_clean_hours := coalesce(nullif(btrim(coalesce(p_operating_hours, '')), ''), '07:00 AM - 08:00 PM Daily');

  if p_latitude is null or p_longitude is null or
     p_latitude < 6.75 or p_latitude > 7.10 or
     p_longitude < 126.05 or p_longitude > 126.40 then
    raise exception 'Store coordinates must be pinned inside Mati City.';
  end if;

  v_clean_doc := btrim(coalesce(p_verification_document_url, ''));
  if v_clean_doc !~ '^https://[^/\s]+/storage/v1/object/public/(store-branding|foodie-uploads)/[A-Za-z0-9_./-]+$' then
    raise exception 'A valid Business Permit image URL is required.';
  end if;

  v_clean_cover := nullif(btrim(coalesce(p_cover_image_url, '')), '');
  if v_clean_cover is not null and
     v_clean_cover !~ '^https://[^/\s]+/storage/v1/object/public/(store-branding|foodie-uploads)/[A-Za-z0-9_./-]+$' then
    raise exception 'Invalid storefront cover photo URL.';
  end if;

  foreach v_raw_cat in array coalesce(p_categories, array['Meals']::text[]) loop
    v_norm_cat := regexp_replace(btrim(coalesce(v_raw_cat, '')), '\s+', ' ', 'g');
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

  v_base_slug := trim(both '-' from regexp_replace(lower(v_clean_name), '[^a-z0-9]+', '-', 'g'));
  if v_base_slug = '' then
    v_base_slug := 'store';
  end if;

  v_slug := v_base_slug;
  while exists (select 1 from public.stores s where s.slug = v_slug) loop
    v_suffix := v_suffix + 1;
    v_slug := v_base_slug || '-' || v_suffix::text;
  end loop;

  insert into public.stores (
    name,
    slug,
    categories,
    address_text,
    barangay,
    public_phone,
    description,
    operating_hours,
    delivery_enabled,
    latitude,
    longitude,
    location,
    verification_document_url,
    cover_image_url,
    approval_status,
    is_open
  )
  values (
    v_clean_name,
    v_slug,
    v_clean_categories,
    v_clean_address,
    v_clean_barangay,
    v_clean_phone,
    v_clean_desc,
    v_clean_hours,
    coalesce(p_delivery_enabled, true),
    p_latitude,
    p_longitude,
    st_setsrid(st_makepoint(p_longitude, p_latitude), 4326)::geography,
    v_clean_doc,
    v_clean_cover,
    'pending',
    false
  )
  returning * into v_store;

  insert into public.store_memberships (store_id, user_id, role, is_active)
  values (v_store.id, v_uid, 'owner', true)
  on conflict (store_id, user_id) do update
    set role = 'owner',
        is_active = true;

  insert into public.platform_roles (user_id, role)
  values (v_uid, 'merchant')
  on conflict do nothing;

  return jsonb_build_object(
    'id', v_store.id,
    'name', v_store.name,
    'slug', v_store.slug,
    'categories', v_store.categories,
    'approval_status', v_store.approval_status
  );
end;
$$;

grant execute on function public.merchant_submit_store_application(
  text,
  text,
  text,
  text,
  text,
  text,
  boolean,
  double precision,
  double precision,
  text,
  text[],
  text
) to authenticated;
