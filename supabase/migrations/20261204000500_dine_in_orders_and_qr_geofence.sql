-- Migration: 20261204000500_dine_in_orders_and_qr_geofence.sql
-- Purpose: Support 'dine_in' fulfillment_type on orders and active/completed GPS geofence
--          check-in lifecycle on store_visits for verified dine-in rating prompts.

begin;

-- 1. Allow 'dine_in' fulfillment_type on public.orders
do $$
declare
  v_constraint text;
begin
  select conname
  into v_constraint
  from pg_constraint
  where conrelid = 'public.orders'::regclass
    and contype = 'c'
    and pg_get_constraintdef(oid) ilike '%fulfillment_type%';

  if v_constraint is not null then
    execute format('alter table public.orders drop constraint %I', v_constraint);
  end if;
end $$;

alter table public.orders
  add constraint orders_fulfillment_type_check
  check (fulfillment_type in ('delivery', 'pickup', 'dine_in'));

-- 2. Extend public.store_visits for active dine-in check-in & exit geofence prompt tracking
alter table public.store_visits
  add column if not exists status text not null default 'active'
    check (status in ('active', 'completed', 'expired')),
  add column if not exists checked_out_at timestamptz,
  add column if not exists rating_prompted_at timestamptz,
  add column if not exists checkin_latitude double precision,
  add column if not exists checkin_longitude double precision;

create index if not exists store_visits_active_user_idx
  on public.store_visits(user_id, visited_at desc)
  where status = 'active';

grant update (status, checked_out_at, rating_prompted_at) on public.store_visits to authenticated;

drop policy if exists store_visits_update on public.store_visits;
create policy store_visits_update on public.store_visits
  for update
  to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

commit;
