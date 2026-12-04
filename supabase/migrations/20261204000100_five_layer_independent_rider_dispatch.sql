-- ============================================================================
-- Migration: 20261204000100_five_layer_independent_rider_dispatch.sql
-- Purpose:
--   1. Create `public.rider_availability` with strict RLS + heartbeat RPCs
--      (`upsert_rider_heartbeat`, `get_online_riders_summary`) for pre-checkout
--      independent driver availability checks.
--   2. Upgrade `public.accept_delivery_job` for early dispatch (`accepted`,
--      `preparing`, `ready_for_pickup`): locks `rider_id` atomically while
--      preserving kitchen status until `ready_for_pickup`, plus add
--      `rider_confirm_pickup` RPC to move `ready_for_pickup` -> `out_for_delivery`.
--   3. Add `switch_order_to_pickup` (customer fallback) and
--      `start_store_self_delivery` (24-hour / store-staff fallback) RPCs.
--   4. Allow riders to read unassigned `accepted`/`preparing`/`ready_for_pickup`
--      delivery orders for early dispatch visibility.
-- ============================================================================

begin;

-- ----------------------------------------------------------------------------
-- 1. Online Rider Heartbeat Table (`public.rider_availability`)
-- ----------------------------------------------------------------------------
create table if not exists public.rider_availability (
  rider_id uuid primary key references public.profiles(id) on delete cascade,
  is_online boolean not null default false,
  last_seen_at timestamptz not null default now(),
  latitude double precision,
  longitude double precision,
  updated_at timestamptz not null default now()
);

create index if not exists idx_rider_availability_online_seen
  on public.rider_availability (is_online, last_seen_at desc);

alter table public.rider_availability enable row level security;

drop policy if exists "rider_availability_select_own_or_admin" on public.rider_availability;
create policy "rider_availability_select_own_or_admin"
  on public.rider_availability
  for select
  to authenticated
  using (
    rider_id = auth.uid()
    or private.has_platform_role('admin')
  );

drop policy if exists "rider_availability_insert_own" on public.rider_availability;
create policy "rider_availability_insert_own"
  on public.rider_availability
  for insert
  to authenticated
  with check (
    rider_id = auth.uid()
    and private.has_platform_role('rider')
  );

drop policy if exists "rider_availability_update_own" on public.rider_availability;
create policy "rider_availability_update_own"
  on public.rider_availability
  for update
  to authenticated
  using (
    rider_id = auth.uid()
    and private.has_platform_role('rider')
  )
  with check (
    rider_id = auth.uid()
    and private.has_platform_role('rider')
  );

grant select, insert, update on public.rider_availability to authenticated;

-- Rider heartbeat upsert RPC
create or replace function public.upsert_rider_heartbeat(
  p_is_online boolean,
  p_latitude double precision default null,
  p_longitude double precision default null
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_caller_id uuid;
begin
  v_caller_id := auth.uid();
  if v_caller_id is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;

  if not private.has_platform_role('rider') then
    raise exception 'Rider platform role required' using errcode = '42501';
  end if;

  insert into public.rider_availability (
    rider_id,
    is_online,
    last_seen_at,
    latitude,
    longitude,
    updated_at
  )
  values (
    v_caller_id,
    coalesce(p_is_online, false),
    now(),
    p_latitude,
    p_longitude,
    now()
  )
  on conflict (rider_id) do update
  set
    is_online = excluded.is_online,
    last_seen_at = now(),
    latitude = coalesce(excluded.latitude, public.rider_availability.latitude),
    longitude = coalesce(excluded.longitude, public.rider_availability.longitude),
    updated_at = now();
end;
$$;

revoke all on function public.upsert_rider_heartbeat(boolean, double precision, double precision) from public, anon;
grant execute on function public.upsert_rider_heartbeat(boolean, double precision, double precision) to authenticated;

-- Privacy-safe online rider summary RPC (returns aggregate counts only, zero rider PII)
create or replace function public.get_online_riders_summary(
  p_active_window_minutes integer default 15
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_window integer;
  v_online_count integer;
begin
  v_window := greatest(1, least(coalesce(p_active_window_minutes, 15), 120));

  select count(*)::integer
    into v_online_count
  from public.rider_availability ra
  where ra.is_online = true
    and ra.last_seen_at >= (now() - make_interval(mins => v_window));

  return jsonb_build_object(
    'online_count', coalesce(v_online_count, 0),
    'active_window_minutes', v_window,
    'checked_at', now()
  );
end;
$$;

revoke all on function public.get_online_riders_summary(integer) from public;
grant execute on function public.get_online_riders_summary(integer) to authenticated, anon;

-- ----------------------------------------------------------------------------
-- 2. Early-Dispatch Rider Visibility & Atomic Claim Upgrade
-- ----------------------------------------------------------------------------
-- Ensure riders can read unassigned accepted/preparing/ready_for_pickup delivery orders
drop policy if exists "orders_select_rider_early_dispatch_pool" on public.orders;
create policy "orders_select_rider_early_dispatch_pool"
  on public.orders
  for select
  to authenticated
  using (
    private.has_platform_role('rider')
    and fulfillment_type = 'delivery'
    and rider_id is null
    and status in ('accepted', 'preparing', 'ready_for_pickup')
  );

-- Upgrade accept_delivery_job:
-- - If order is `ready_for_pickup`, claim immediately and advance to `out_for_delivery`
-- - If order is `accepted` or `preparing`, pre-assign `rider_id` while preserving
--   the kitchen status so the store knows a rider is committed while food cooks.
create or replace function public.accept_delivery_job(p_order_id uuid)
returns public.orders
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_order public.orders;
  v_caller_id uuid;
  v_next_status public.order_status;
begin
  v_caller_id := auth.uid();
  if v_caller_id is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;

  if not private.has_platform_role('rider') then
    raise exception 'Rider platform role required to claim delivery jobs' using errcode = '42501';
  end if;

  select * into v_order
  from public.orders
  where id = p_order_id
  for update;

  if not found then
    raise exception 'Delivery order not found' using errcode = 'P0002';
  end if;

  if v_order.fulfillment_type <> 'delivery' then
    raise exception 'This order is scheduled for customer pickup, not courier delivery' using errcode = '22023';
  end if;

  if v_order.rider_id is not null and v_order.rider_id <> v_caller_id then
    raise exception 'Job has already been claimed by another courier' using errcode = '40001';
  end if;

  if v_order.status = 'cancelled' then
    raise exception 'This order has been cancelled and cannot be claimed' using errcode = '22023';
  end if;

  if v_order.status not in ('ready_for_pickup', 'accepted', 'preparing') then
    raise exception 'Order is not in an eligible dispatch state' using errcode = '22023';
  end if;

  v_next_status := case
    when v_order.status = 'ready_for_pickup' then 'out_for_delivery'::public.order_status
    else v_order.status
  end;

  update public.orders
  set rider_id = v_caller_id,
      status = v_next_status,
      updated_at = now()
  where id = p_order_id
  returning * into v_order;

  return v_order;
end;
$$;

revoke all on function public.accept_delivery_job(uuid) from public, anon;
grant execute on function public.accept_delivery_job(uuid) to authenticated;

-- Assigned rider confirms physical pickup once kitchen marks `ready_for_pickup`
create or replace function public.rider_confirm_pickup(p_order_id uuid)
returns public.orders
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_order public.orders;
  v_caller_id uuid;
begin
  v_caller_id := auth.uid();
  if v_caller_id is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;

  if not private.has_platform_role('rider') then
    raise exception 'Rider platform role required' using errcode = '42501';
  end if;

  select * into v_order
  from public.orders
  where id = p_order_id
  for update;

  if not found then
    raise exception 'Order not found' using errcode = 'P0002';
  end if;

  if v_order.rider_id <> v_caller_id then
    raise exception 'Only the assigned rider can confirm pickup' using errcode = '42501';
  end if;

  if v_order.status = 'out_for_delivery' then
    return v_order;
  end if;

  if v_order.status <> 'ready_for_pickup' then
    raise exception 'Wait for the store to mark this order ready for pickup' using errcode = '22023';
  end if;

  update public.orders
  set status = 'out_for_delivery',
      updated_at = now()
  where id = p_order_id
  returning * into v_order;

  return v_order;
end;
$$;

revoke all on function public.rider_confirm_pickup(uuid) from public, anon;
grant execute on function public.rider_confirm_pickup(uuid) to authenticated;

-- ----------------------------------------------------------------------------
-- 3. Fallback RPCs: Customer Self-Pickup Conversion & Store Self-Delivery
-- ----------------------------------------------------------------------------
create or replace function public.switch_order_to_pickup(p_order_id uuid)
returns public.orders
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_order public.orders;
  v_caller_id uuid;
  v_new_total integer;
  v_next_notes text;
begin
  v_caller_id := auth.uid();
  if v_caller_id is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;

  select * into v_order
  from public.orders
  where id = p_order_id
  for update;

  if not found then
    raise exception 'Order not found' using errcode = 'P0002';
  end if;

  if v_order.customer_id <> v_caller_id then
    raise exception 'Only the customer who placed this order can switch fulfillment' using errcode = '42501';
  end if;

  if v_order.fulfillment_type = 'pickup' then
    return v_order;
  end if;

  if v_order.rider_id is not null then
    raise exception 'A rider is already assigned to this delivery' using errcode = '22023';
  end if;

  if v_order.status not in ('placed', 'accepted', 'preparing', 'ready_for_pickup') then
    raise exception 'Order cannot be switched to pickup in its current status' using errcode = '22023';
  end if;

  v_new_total := greatest(0, coalesce(v_order.subtotal_centavos, 0) - coalesce(v_order.discount_centavos, 0));
  v_next_notes := trim(coalesce(v_order.notes, '') || ' [Customer switched to Self-Pickup]');

  update public.orders
  set fulfillment_type = 'pickup',
      delivery_fee_centavos = 0,
      total_centavos = v_new_total,
      delivery_address = 'Store Counter Pickup',
      notes = v_next_notes,
      updated_at = now()
  where id = p_order_id
  returning * into v_order;

  return v_order;
end;
$$;

revoke all on function public.switch_order_to_pickup(uuid) from public, anon;
grant execute on function public.switch_order_to_pickup(uuid) to authenticated;

create or replace function public.start_store_self_delivery(p_order_id uuid)
returns public.orders
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_order public.orders;
  v_caller_id uuid;
  v_is_member boolean;
  v_next_notes text;
begin
  v_caller_id := auth.uid();
  if v_caller_id is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;

  select * into v_order
  from public.orders
  where id = p_order_id
  for update;

  if not found then
    raise exception 'Order not found' using errcode = 'P0002';
  end if;

  select exists (
    select 1
    from public.store_memberships sm
    where sm.store_id = v_order.store_id
      and sm.user_id = v_caller_id
      and sm.is_active = true
  ) into v_is_member;

  if not v_is_member and not private.has_platform_role('admin') then
    raise exception 'Only active staff of this store can start store self-delivery' using errcode = '42501';
  end if;

  if v_order.fulfillment_type <> 'delivery' then
    raise exception 'Self-pickup orders do not require store self-delivery' using errcode = '22023';
  end if;

  if v_order.rider_id is not null then
    raise exception 'An independent rider is already assigned to this order' using errcode = '40001';
  end if;

  if v_order.status not in ('accepted', 'preparing', 'ready_for_pickup') then
    raise exception 'Order must be accepted, preparing, or ready before starting store delivery' using errcode = '22023';
  end if;

  v_next_notes := trim(coalesce(v_order.notes, '') || ' [Store Staff Self-Delivery]');

  update public.orders
  set status = 'out_for_delivery',
      notes = v_next_notes,
      updated_at = now()
  where id = p_order_id
  returning * into v_order;

  return v_order;
end;
$$;

revoke all on function public.start_store_self_delivery(uuid) from public, anon;
grant execute on function public.start_store_self_delivery(uuid) to authenticated;

commit;
