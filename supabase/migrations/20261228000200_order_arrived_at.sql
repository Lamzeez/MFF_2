-- ============================================================================
-- Migration: 20261228000200_order_arrived_at.sql
-- Purpose: Persist driver arrival timestamp (`arrived_at`) on `public.orders`
--          so both Customer and Driver Delivery Status Timelines show
--          "Order Arrived" in real time without altering canonical OrderStatus.
-- ============================================================================

alter table public.orders
  add column if not exists arrived_at timestamptz;

comment on column public.orders.arrived_at is
  'Timestamp when the assigned rider marked arrival at the customer drop-off.';

create or replace function public.rider_mark_arrived(p_order_id uuid)
returns timestamptz
language plpgsql
security definer
set search_path = public
as $$
declare
  v_rider_id uuid := auth.uid();
  v_arrived_at timestamptz;
begin
  if v_rider_id is null then
    raise exception 'Authentication required';
  end if;

  update public.orders
     set arrived_at = coalesce(arrived_at, now())
   where id = p_order_id
     and rider_id = v_rider_id
     and status = 'out_for_delivery'
  returning arrived_at into v_arrived_at;

  return v_arrived_at;
end;
$$;

revoke all on function public.rider_mark_arrived(uuid) from public;
grant execute on function public.rider_mark_arrived(uuid) to authenticated;
