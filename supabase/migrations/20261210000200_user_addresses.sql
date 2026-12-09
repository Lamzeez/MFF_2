-- Per-user saved delivery addresses.
-- Additive only: creates one new table, backfills each user's existing
-- default delivery address from public.profiles, and does not alter or
-- drop any existing table/column. The client keeps a local-storage
-- fallback, so checkout works even before this migration is applied.

create table public.user_addresses (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  label text not null check (char_length(btrim(label)) between 1 and 60),
  barangay text not null check (char_length(btrim(barangay)) between 1 and 100),
  landmark_description text not null check (char_length(btrim(landmark_description)) between 1 and 500),
  icon text not null default 'location'
    check (icon in ('home', 'briefcase', 'water', 'location')),
  is_default boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- At most one default address per user.
create unique index user_addresses_one_default_per_user
  on public.user_addresses (user_id)
  where is_default;

create index user_addresses_user_created_idx
  on public.user_addresses (user_id, created_at);

create trigger user_addresses_updated_at
  before update on public.user_addresses
  for each row execute function private.touch_updated_at();

-- Backfill: one "Home" default row per user who already has a default
-- delivery address stored on their profile.
insert into public.user_addresses (user_id, label, barangay, landmark_description, icon, is_default)
select
  p.id,
  'Home',
  coalesce(nullif(btrim(p.default_barangay), ''), 'Central (City Proper/Poblacion)'),
  btrim(p.delivery_address),
  'home',
  true
from public.profiles p
where p.delivery_address is not null
  and btrim(p.delivery_address) <> '';

alter table public.user_addresses enable row level security;

create policy user_addresses_own_select
  on public.user_addresses for select
  to authenticated
  using ((select auth.uid()) = user_id);

create policy user_addresses_own_insert
  on public.user_addresses for insert
  to authenticated
  with check ((select auth.uid()) = user_id);

create policy user_addresses_own_update
  on public.user_addresses for update
  to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

create policy user_addresses_own_delete
  on public.user_addresses for delete
  to authenticated
  using ((select auth.uid()) = user_id);

create policy user_addresses_admin_all
  on public.user_addresses for all
  to authenticated
  using ((select private.has_platform_role('admin')))
  with check ((select private.has_platform_role('admin')));

revoke all on public.user_addresses from anon;
grant select, insert, update, delete on public.user_addresses to authenticated;
