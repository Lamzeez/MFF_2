-- Migration: 20261130000200_five_minute_cancel_grace_rls.sql
-- Purpose:
--   Enforce the 5-minute post-acceptance / post-approval customer cancellation grace window
--   server-side via PostgreSQL RLS on both public.orders and public.table_reservations:
--   - Orders: customers can cancel 'placed' orders anytime, and 'accepted' orders ONLY within
--     5 minutes of merchant acceptance (updated_at >= now() - interval '5 minutes').
--   - Table Reservations: customers can cancel 'pending' bookings anytime, and 'confirmed'
--     bookings ONLY within 5 minutes of merchant approval (updated_at >= now() - interval '5 minutes').

begin;

-- 1. Enforce 5-minute post-acceptance cancellation grace window on public.orders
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
  -- Customer cancelling own order: placed anytime, or accepted within 5-minute grace window
  or (
    customer_id = (select auth.uid())
    and (
      status = 'placed'
      or (
        status = 'accepted'
        and updated_at >= now() - interval '5 minutes'
      )
    )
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
  -- Customer may ONLY transition their own order to cancelled
  or (
    customer_id = (select auth.uid())
    and status = 'cancelled'
  )
  -- Platform admin
  or (select private.has_platform_role('admin'))
);

-- 2. Enforce 5-minute post-approval cancellation grace window on public.table_reservations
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
  -- Customer cancelling own booking: pending anytime, or confirmed within 5-minute grace window
  or (
    customer_id = (select auth.uid())
    and (
      status = 'pending'
      or (
        status = 'confirmed'
        and updated_at >= now() - interval '5 minutes'
      )
    )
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

commit;
