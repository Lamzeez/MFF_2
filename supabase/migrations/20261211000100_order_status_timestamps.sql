-- Per-status timestamps for orders so every status-timeline step can show
-- when it actually happened. Additive only: six nullable columns on
-- public.orders plus a BEFORE UPDATE trigger that stamps the column for the
-- NEW status whenever the status changes (direct updates and RPCs alike,
-- since RPCs update this table). The client reads them with graceful
-- fallback, so the app works before this migration applies.
--
-- Backfill is deliberately limited to provable times: the CURRENT status of
-- each existing order (updated_at, or pod_timestamp for delivered orders).
-- Intermediate transition times for historical orders were never recorded
-- and are left null rather than fabricated; the trigger captures them from
-- now on.

alter table public.orders
  add column if not exists accepted_at timestamptz,
  add column if not exists preparing_at timestamptz,
  add column if not exists ready_for_pickup_at timestamptz,
  add column if not exists out_for_delivery_at timestamptz,
  add column if not exists delivered_at timestamptz,
  add column if not exists cancelled_at timestamptz;

create or replace function private.stamp_order_status_timestamps()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.status is distinct from old.status then
    case new.status
      when 'accepted' then new.accepted_at = now();
      when 'preparing' then new.preparing_at = now();
      when 'ready_for_pickup' then new.ready_for_pickup_at = now();
      when 'out_for_delivery' then new.out_for_delivery_at = now();
      when 'delivered' then new.delivered_at = coalesce(new.pod_timestamp, now());
      when 'cancelled' then new.cancelled_at = now();
      else null;
    end case;
  end if;
  return new;
end;
$$;

drop trigger if exists orders_status_timestamps on public.orders;
create trigger orders_status_timestamps
  before update of status on public.orders
  for each row execute function private.stamp_order_status_timestamps();

update public.orders set
  accepted_at = case when status = 'accepted' then updated_at end,
  preparing_at = case when status = 'preparing' then updated_at end,
  ready_for_pickup_at = case when status = 'ready_for_pickup' then updated_at end,
  out_for_delivery_at = case when status = 'out_for_delivery' then updated_at end,
  delivered_at = case when status = 'delivered' then coalesce(pod_timestamp, updated_at) end,
  cancelled_at = case when status = 'cancelled' then updated_at end;

-- Second pass: recover intermediate transition times for historical orders
-- from the per-transition customer notifications that notifyCustomerOrder-
-- Lifecycle already recorded (one row per status change). A column is only
-- filled when EXACTLY ONE notification for that customer/status/store falls
-- inside the order's lifetime window — ambiguous matches stay null rather
-- than guessing a time that belongs to a different order.
update public.orders o set
  accepted_at = coalesce(o.accepted_at, (
    select case when count(*) = 1 then min(n.created_at) end
    from public.notifications n
    where n.user_id = o.customer_id and n.type = 'order'
      and n.title like 'Order Confirmed!%'
      and position(s.name in n.message) > 0
      and n.created_at between o.created_at - interval '2 minutes' and o.updated_at + interval '2 minutes')),
  preparing_at = coalesce(o.preparing_at, (
    select case when count(*) = 1 then min(n.created_at) end
    from public.notifications n
    where n.user_id = o.customer_id and n.type = 'order'
      and n.title like 'Cooking in Progress!%'
      and position(s.name in n.message) > 0
      and n.created_at between o.created_at - interval '2 minutes' and o.updated_at + interval '2 minutes')),
  ready_for_pickup_at = coalesce(o.ready_for_pickup_at, (
    select case when count(*) = 1 then min(n.created_at) end
    from public.notifications n
    where n.user_id = o.customer_id and n.type = 'order'
      and n.title like '%Order Ready!%'
      and position(s.name in n.message) > 0
      and n.created_at between o.created_at - interval '2 minutes' and o.updated_at + interval '2 minutes')),
  out_for_delivery_at = coalesce(o.out_for_delivery_at, (
    select case when count(*) = 1 then min(n.created_at) end
    from public.notifications n
    where n.user_id = o.customer_id and n.type = 'order'
      and n.title like 'Out for Delivery!%'
      and n.created_at between o.created_at - interval '2 minutes' and o.updated_at + interval '2 minutes')),
  delivered_at = coalesce(o.delivered_at, (
    select case when count(*) = 1 then min(n.created_at) end
    from public.notifications n
    where n.user_id = o.customer_id and n.type = 'order'
      and (n.title like '%Delivered!%' or n.title like 'Picked Up!%' or n.title like 'Dine-In Completed!%')
      and n.created_at between o.created_at - interval '2 minutes' and o.updated_at + interval '2 minutes')),
  cancelled_at = coalesce(o.cancelled_at, (
    select case when count(*) = 1 then min(n.created_at) end
    from public.notifications n
    where n.user_id = o.customer_id and n.type = 'order'
      and n.title like 'Order Cancelled%'
      and position(o.order_number in n.message) > 0
      and n.created_at between o.created_at - interval '2 minutes' and o.updated_at + interval '2 minutes'))
from public.stores s
where s.id = o.store_id;
