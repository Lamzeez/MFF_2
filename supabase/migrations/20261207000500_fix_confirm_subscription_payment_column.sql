-- ============================================================================
-- Migration: 20261207000500_fix_confirm_subscription_payment_column.sql
-- Purpose:
--   1. Fix typo in confirm_subscription_payment where paymongo_session_id was
--      referenced instead of paymongo_checkout_session_id.
--   2. Allow 'qrph' in store_subscription_payments.payment_method check constraint.
-- ============================================================================

-- 1. Ensure 'qrph' is permitted in payment_method
alter table public.store_subscription_payments
  drop constraint if exists store_subscription_payments_payment_method_check;

alter table public.store_subscription_payments
  add constraint store_subscription_payments_payment_method_check
  check (
    payment_method is null
    or payment_method in ('gcash', 'paymaya', 'card', 'qrph', 'grab_pay', 'dob', 'online_banking')
  );

-- 2. Fix confirm_subscription_payment column reference
create or replace function public.confirm_subscription_payment(
  p_session_id text,
  p_payment_id text default null,
  p_payment_method text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_record public.store_subscription_payments%rowtype;
  v_store public.stores%rowtype;
  v_is_service boolean := false;
begin
  v_is_service := ((select auth.role()) = 'service_role' or current_user = 'service_role');

  select * into v_record
  from public.store_subscription_payments
  where paymongo_checkout_session_id = p_session_id
  for update;

  if not found then
    raise exception 'Subscription payment record not found for session %', p_session_id using errcode = '22023';
  end if;

  if not v_is_service and not (private.can_manage_catalog(v_record.store_id) or private.has_platform_role('admin')) then
    raise exception 'Permission denied.' using errcode = '42501';
  end if;

  -- Update payment record to paid
  update public.store_subscription_payments
  set
    status = 'paid',
    paymongo_payment_id = coalesce(p_payment_id, paymongo_payment_id),
    payment_method = coalesce(p_payment_method, payment_method, 'gcash'),
    billing_cycle_start = now(),
    billing_cycle_end = now() + interval '30 days',
    updated_at = now()
  where id = v_record.id
  returning * into v_record;

  -- Update store subscription tier atomically and enable delivery for paid tiers
  update public.stores
  set
    subscription_tier = v_record.tier,
    subscription_status = 'active',
    subscribed_at = now(),
    delivery_enabled = case
      when v_record.tier in ('standard', 'commercial') then true
      else delivery_enabled
    end,
    updated_at = now()
  where id = v_record.store_id
  returning * into v_store;

  return jsonb_build_object(
    'payment_id', v_record.id,
    'store_id', v_record.store_id,
    'tier', v_record.tier,
    'status', v_record.status,
    'amount', v_record.amount,
    'payment_method', v_record.payment_method,
    'billing_cycle_start', v_record.billing_cycle_start,
    'billing_cycle_end', v_record.billing_cycle_end,
    'store_subscription_tier', v_store.subscription_tier,
    'store_subscription_status', v_store.subscription_status,
    'store_delivery_enabled', v_store.delivery_enabled
  );
end;
$$;

revoke all on function public.confirm_subscription_payment(text, text, text) from public, anon;
grant execute on function public.confirm_subscription_payment(text, text, text) to authenticated, service_role;
