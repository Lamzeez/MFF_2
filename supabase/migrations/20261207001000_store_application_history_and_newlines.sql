-- 1. Create immutable store_application_history table for audit trail & version comparison
-- 2. Preserve newlines in store descriptions across submit & resubmit RPCs
-- 3. Record history snapshots on submit, revision_requested, resubmit, and status decisions

create table if not exists public.store_application_history (
  id uuid primary key default gen_random_uuid(),
  store_id uuid not null references public.stores(id) on delete cascade,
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
  actor_role text not null check (actor_role in ('merchant', 'admin', 'system')),
  note text,
  snapshot jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists store_application_history_store_created_idx
  on public.store_application_history (store_id, created_at desc);

alter table public.store_application_history enable row level security;

drop policy if exists "Admins can view all store application history" on public.store_application_history;
create policy "Admins can view all store application history"
  on public.store_application_history
  for select
  to authenticated
  using (
    (select private.has_platform_role('admin'::public.platform_role))
  );

drop policy if exists "Store owners can view own store application history" on public.store_application_history;
create policy "Store owners can view own store application history"
  on public.store_application_history
  for select
  to authenticated
  using (
    exists (
      select 1 from public.store_memberships sm
      where sm.store_id = store_application_history.store_id
        and sm.user_id = auth.uid()
        and sm.is_active = true
    )
  );

-- Helper to build a consistent store snapshot JSONB
create or replace function public.build_store_application_snapshot(p_store_id uuid)
returns jsonb
language sql
security definer
set search_path = public, extensions
as $$
  select jsonb_build_object(
    'name', s.name,
    'slug', s.slug,
    'categories', to_jsonb(s.categories),
    'description', s.description,
    'public_phone', s.public_phone,
    'address_text', s.address_text,
    'barangay', s.barangay,
    'operating_hours', s.operating_hours,
    'delivery_enabled', s.delivery_enabled,
    'latitude', case when s.location is not null then extensions.st_y(s.location::extensions.geometry) else null end,
    'longitude', case when s.location is not null then extensions.st_x(s.location::extensions.geometry) else null end,
    'verification_document_url', s.verification_document_url,
    'cover_image_url', s.cover_image_url,
    'approval_status', s.approval_status::text,
    'archived_at', s.archived_at
  )
  from public.stores s
  where s.id = p_store_id;
$$;

-- Trigger to log approval / rejection / suspension / reinstatement decisions automatically
create or replace function public.log_store_decision_history()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_event text;
  v_next_ver integer;
begin
  if (new.approval_status is distinct from old.approval_status)
     and new.approval_status in ('approved'::public.store_approval_status, 'rejected'::public.store_approval_status) then
    v_event := new.approval_status::text;
  elsif (new.archived_at is not null and old.archived_at is null) then
    v_event := 'suspended';
  elsif (new.archived_at is null and old.archived_at is not null) then
    v_event := 'reinstated';
  else
    return new;
  end if;

  select coalesce(max(version_number), 1)
  into v_next_ver
  from public.store_application_history
  where store_id = new.id;

  insert into public.store_application_history (
    store_id,
    version_number,
    event_type,
    actor_user_id,
    actor_role,
    note,
    snapshot
  )
  values (
    new.id,
    v_next_ver,
    v_event,
    auth.uid(),
    'admin',
    null,
    public.build_store_application_snapshot(new.id)
  );

  return new;
end;
$$;

drop trigger if exists trg_log_store_decision_history on public.stores;
create trigger trg_log_store_decision_history
  after update on public.stores
  for each row
  execute function public.log_store_decision_history();

-- Update admin_request_store_revision to record history snapshot
create or replace function public.admin_request_store_revision(
  target_store uuid,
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

  v_clean_note := btrim(regexp_replace(replace(replace(coalesce(p_note, ''), E'\r\n', E'\n'), E'\r', E'\n'), '[\x00-\x09\x0B-\x1F\x7F]+', '', 'g'));
  if char_length(v_clean_note) < 5 or char_length(v_clean_note) > 1000 then
    raise exception 'Revision note must be between 5 and 1000 characters.' using errcode = '22023';
  end if;

  update public.stores
  set
    approval_status = 'pending'::public.store_approval_status,
    revision_note = v_clean_note,
    revision_requested_at = now()
  where id = target_store;

  if not found then
    raise exception 'Store application not found.' using errcode = 'P0002';
  end if;

  select coalesce(max(version_number), 1)
  into v_cur_ver
  from public.store_application_history
  where store_id = target_store;

  insert into public.store_application_history (
    store_id,
    version_number,
    event_type,
    actor_user_id,
    actor_role,
    note,
    snapshot
  )
  values (
    target_store,
    v_cur_ver,
    'revision_requested',
    auth.uid(),
    'admin',
    v_clean_note,
    public.build_store_application_snapshot(target_store)
  );
end;
$$;

-- Update merchant_submit_store_application to preserve newlines and log initial v1 snapshot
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

  -- Preserve newlines in description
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
    verification_document_url, cover_image_url
  ) values (
    v_clean_name, v_slug, v_clean_categories, v_clean_desc, v_clean_phone,
    v_clean_address, v_clean_barangay, v_location, 'pending'::public.store_approval_status,
    coalesce(p_delivery_enabled, false), v_clean_hours, v_clean_doc, v_clean_cover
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

-- Update merchant_resubmit_store_application to preserve newlines and log incremented version snapshot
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
  v_slug text;
  v_status public.store_approval_status;
  v_next_ver integer;
begin
  if v_uid is null then
    raise exception 'Authentication required before resubmitting a store application.' using errcode = '42501';
  end if;

  if not exists (
    select 1
    from public.store_memberships sm
    join public.stores s on s.id = sm.store_id
    where sm.store_id = p_store_id
      and sm.user_id = v_uid
      and sm.is_active = true
      and sm.role in ('owner'::public.store_role, 'manager'::public.store_role)
      and s.approval_status = 'pending'::public.store_approval_status
  ) then
    raise exception 'Only pending applications owned by your account can be resubmitted.' using errcode = '42501';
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

  -- Preserve newlines in description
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
