-- Migration: 20261130000100_orders_dropoff_coords_and_cancel_rls.sql
-- Purpose:
--   1. Persist exact customer checkout drop-off GPS coordinates on public.orders
--      so live rider proximity (<500m) and ETA target the customer's actual doorstep.
--   2. Allow customers to cancel their own order pre-prep (status in ('placed', 'accepted'))
--      before the kitchen moves the order into 'preparing'.
--   3. Provide an idempotent server-side cleanup helper for expired pending bookings
--      and abandoned unaccepted orders (callable via pg_cron or scheduled jobs).

begin;

-- 1. Customer drop-off GPS columns on public.orders
alter table public.orders
  add column if not exists customer_latitude double precision,
  add column if not exists customer_longitude double precision;

-- 2. Update orders_update RLS policy to allow customer pre-prep cancellation ('placed', 'accepted')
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
);

-- 3. Optional server-side sweep helper for pg_cron / scheduled cleanup
create or replace function public.expire_stale_orders_and_reservations()
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_expired_orders integer := 0;
  v_expired_reservations integer := 0;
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

  -- Auto-cancel pending reservations whose ISO date is strictly before today in Asia/Manila
  update public.table_reservations
  set
    status = 'cancelled',
    store_notes = 'Expired: Scheduled reservation time elapsed without store confirmation.'
  where status = 'pending'
    and reservation_date ~ '^\d{4}-\d{2}-\d{2}$'
    and reservation_date::date < (now() at time zone 'Asia/Manila')::date;
  get diagnostics v_expired_reservations = row_count;

  return jsonb_build_object(
    'expired_orders', v_expired_orders,
    'expired_reservations', v_expired_reservations
  );
end;
$$;

revoke all on function public.expire_stale_orders_and_reservations() from public, anon, authenticated;

commit;
