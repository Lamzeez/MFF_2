-- Migration: 20261130000100_orders_dropoff_coords_and_cancel_rls.sql
-- Purpose:
--   1. Persist exact customer checkout drop-off GPS coordinates on public.orders
--      so live rider proximity (<500m) and ETA target the customer's actual doorstep.
--   2. Fix & expand orders_update RLS policy with explicit WITH CHECK so customers
--      can cancel their own pre-prep order (status in ('placed', 'accepted') -> 'cancelled').
--   3. Fix table_reservations_update RLS policy with explicit WITH CHECK so customers
--      and auto-reconciliation can cancel pending/confirmed bookings cleanly.
--   4. Provide an idempotent server-side cleanup helper for expired pending bookings
--      and abandoned unaccepted orders, and run an initial cleanup sweep.

begin;

-- 1. Customer drop-off GPS columns on public.orders
alter table public.orders
  add column if not exists customer_latitude double precision,
  add column if not exists customer_longitude double precision;

comment on column public.orders.customer_latitude is
  'Exact customer doorstep latitude captured at checkout for live rider routing & proximity alerts';
comment on column public.orders.customer_longitude is
  'Exact customer doorstep longitude captured at checkout for live rider routing & proximity alerts';

-- 2. Update orders_update RLS policy with explicit WITH CHECK so customer cancellation
--    from ('placed', 'accepted') -> 'cancelled' passes PostgreSQL RLS checks cleanly
drop policy if exists orders_update on public.orders;
create policy orders_update on public.orders for update to authenticated
using (
  -- Store staff managing orders
  exists (
    select 1 from public.store_memberships sm
    where sm.store_id = orders.store_id
      and sm.user_id = (select auth.uid())
      and sm.is_active = true
  )
  -- Assigned rider or rider claiming job
  or (
    (select private.has_platform_role('rider'))
    and (
      rider_id = (select auth.uid())
      or (rider_id is null and status = 'ready_for_pickup')
    )
  )
  -- Customer cancelling own pre-prep order (before kitchen starts preparing)
  or (
    customer_id = (select auth.uid())
    and status in ('placed', 'accepted')
  )
  -- Platform admin
  or (select private.has_platform_role('admin'))
)
with check (
  -- Store staff managing orders
  exists (
    select 1 from public.store_memberships sm
    where sm.store_id = orders.store_id
      and sm.user_id = (select auth.uid())
      and sm.is_active = true
  )
  -- Assigned rider (claiming, progressing, or releasing back to ready_for_pickup pool)
  or (
    (select private.has_platform_role('rider'))
    and (
      rider_id = (select auth.uid())
      or (rider_id is null and status = 'ready_for_pickup')
    )
  )
  -- Customer may ONLY transition their own pre-prep order to cancelled
  or (
    customer_id = (select auth.uid())
    and status = 'cancelled'
  )
  -- Platform admin
  or (select private.has_platform_role('admin'))
);

-- 3. Fix table_reservations_update RLS policy with explicit WITH CHECK so customer
--    cancellation and past-due auto-expiration ('pending'/'confirmed' -> 'cancelled') succeed
drop policy if exists table_reservations_update on public.table_reservations;
create policy table_reservations_update on public.table_reservations for update to authenticated
using (
  -- Store staff managing reservations
  exists (
    select 1 from public.store_memberships sm
    where sm.store_id = table_reservations.store_id
      and sm.user_id = (select auth.uid())
      and sm.is_active = true
  )
  -- Customer cancelling own pending/confirmed reservation
  or (
    customer_id = (select auth.uid())
    and status in ('pending', 'confirmed')
  )
  -- Platform admin
  or (select private.has_platform_role('admin'))
)
with check (
  -- Store staff managing reservations
  exists (
    select 1 from public.store_memberships sm
    where sm.store_id = table_reservations.store_id
      and sm.user_id = (select auth.uid())
      and sm.is_active = true
  )
  -- Customer may ONLY transition their own reservation to cancelled
  or (
    customer_id = (select auth.uid())
    and status = 'cancelled'
  )
  -- Platform admin
  or (select private.has_platform_role('admin'))
);

-- 4. Server-side sweep helper for pg_cron / scheduled cleanup
create or replace function public.expire_stale_orders_and_reservations()
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_expired_orders integer := 0;
  v_expired_reservations integer := 0;
  v_today_mati date := (now() at time zone 'Asia/Manila')::date;
begin
  -- Auto-cancel placed orders abandoned for > 12 hours without kitchen acceptance
  update public.orders
  set
    status = 'cancelled',
    notes = coalesce(nullif(btrim(notes), '') || ' ', '') ||
      'Expired: Order was not accepted by the restaurant within 12 hours.'
  where status = 'placed'
    and created_at < now() - interval '12 hours';
  get diagnostics v_expired_orders = row_count;

  -- Auto-cancel pending reservations whose scheduled date is strictly before today in Asia/Manila
  -- (covers both canonical YYYY-MM-DD dates and legacy 'Today'/'Tomorrow' rows)
  update public.table_reservations
  set
    status = 'cancelled',
    store_notes = 'Expired: Scheduled reservation time elapsed without store confirmation.'
  where status = 'pending'
    and (
      (reservation_date ~ '^\d{4}-\d{2}-\d{2}$' and reservation_date::date < v_today_mati)
      or (lower(btrim(reservation_date)) = 'today' and (created_at at time zone 'Asia/Manila')::date < v_today_mati)
      or (lower(btrim(reservation_date)) = 'tomorrow' and ((created_at at time zone 'Asia/Manila')::date + 1) < v_today_mati)
    );
  get diagnostics v_expired_reservations = row_count;

  return jsonb_build_object(
    'expired_orders', v_expired_orders,
    'expired_reservations', v_expired_reservations
  );
end;
$$;

revoke all on function public.expire_stale_orders_and_reservations() from public, anon, authenticated;

-- 5. Run one-time cleanup sweep immediately for existing stale pending bookings & abandoned orders
select public.expire_stale_orders_and_reservations();

commit;
