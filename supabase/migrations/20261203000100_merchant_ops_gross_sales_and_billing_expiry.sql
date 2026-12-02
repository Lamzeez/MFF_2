-- Migration: 20261203000100_merchant_ops_gross_sales_and_billing_expiry.sql
-- Purpose:
--   1. Update public.merchant_get_store_metrics(uuid) so gross_sales_centavos counts
--      ONLY completed ('delivered') orders for today in Asia/Manila time (never pending/preparing/cancelled).
--   2. Update public.get_store_subscription_invoices(uuid) so any 'pending' PayMongo payment
--      older than 15 minutes is automatically cancelled in the database before returning history.

begin;

-- 1. Completed-only Today's Gross Sales in Asia/Manila local day
create or replace function public.merchant_get_store_metrics(p_store_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_orders_today int;
  v_gross_sales_centavos bigint;
  v_active_orders int;
  v_reservations_today int;
  v_pending_reservations int;
  v_today_start timestamptz := (date_trunc('day', now() at time zone 'Asia/Manila') at time zone 'Asia/Manila');
begin
  if not (
    private.has_store_role(
      p_store_id,
      array['owner'::public.store_role, 'manager'::public.store_role, 'staff'::public.store_role]
    )
    or private.has_platform_role('admin')
  ) then
    raise exception 'Permission denied for store' using errcode = '42501';
  end if;

  -- Today's order count (non-cancelled)
  select count(*)
  into v_orders_today
  from public.orders
  where store_id = p_store_id
    and status <> 'cancelled'
    and created_at >= v_today_start;

  -- Today's Gross Sales strictly counts COMPLETED ('delivered') orders only
  select coalesce(sum(total_centavos), 0)
  into v_gross_sales_centavos
  from public.orders
  where store_id = p_store_id
    and status = 'delivered'
    and coalesce(updated_at, created_at) >= v_today_start;

  select count(*)
  into v_active_orders
  from public.orders
  where store_id = p_store_id
    and status in ('placed', 'accepted', 'preparing', 'ready_for_pickup', 'out_for_delivery');

  select count(*), count(*) filter (where status = 'pending')
  into v_reservations_today, v_pending_reservations
  from public.table_reservations
  where store_id = p_store_id
    and created_at >= v_today_start;

  return jsonb_build_object(
    'orders_today', coalesce(v_orders_today, 0),
    'gross_sales_centavos', coalesce(v_gross_sales_centavos, 0),
    'active_orders', coalesce(v_active_orders, 0),
    'reservations_today', coalesce(v_reservations_today, 0),
    'pending_reservations', coalesce(v_pending_reservations, 0)
  );
end;
$$;

revoke all on function public.merchant_get_store_metrics(uuid) from public, anon, authenticated;
grant execute on function public.merchant_get_store_metrics(uuid) to authenticated;

-- 2. Auto-cancel pending subscription payments older than 15 minutes when reading invoice history
create or replace function public.get_store_subscription_invoices(p_store_id uuid)
returns setof public.store_subscription_payments
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not (
    auth.role() = 'service_role'
    or current_user = 'service_role'
    or private.can_manage_catalog(p_store_id)
    or private.has_platform_role('admin')
  ) then
    raise exception 'Permission denied for store invoices' using errcode = '42501';
  end if;

  update public.store_subscription_payments
  set
    status = 'cancelled',
    updated_at = now()
  where store_id = p_store_id
    and status = 'pending'
    and created_at < now() - interval '15 minutes';

  return query
  select *
  from public.store_subscription_payments
  where store_id = p_store_id
  order by created_at desc;
end;
$$;

revoke all on function public.get_store_subscription_invoices(uuid) from public, anon;
grant execute on function public.get_store_subscription_invoices(uuid) to authenticated, service_role;

-- One-time cleanup of any existing stale pending subscription payments older than 15 minutes
update public.store_subscription_payments
set
  status = 'cancelled',
  updated_at = now()
where status = 'pending'
  and created_at < now() - interval '15 minutes';

commit;
