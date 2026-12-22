-- ============================================================================
-- Migration: 20261221000100_instapay_qr_subscription_terms.sql
-- Purpose:
--   Standardize Store Admin manual subscription payments from GCash-only
--   terminology to GCash or InstaPay QR (supports GCash, Maya, MariBank, etc.).
-- ============================================================================

begin;

-- 1. Allow 'instapay' in payment_method
alter table public.store_subscription_payments
  drop constraint if exists store_subscription_payments_payment_method_check;

alter table public.store_subscription_payments
  add constraint store_subscription_payments_payment_method_check
  check (
    payment_method is null
    or payment_method in ('instapay', 'gcash', 'paymaya', 'card', 'qrph', 'grab_pay', 'dob', 'online_banking')
  );

-- 2. Rename gcash_reference_number -> payment_reference_number (idempotent)
do $$
begin
  if exists (
    select 1
    from information_schema.columns
    where table_schema = 'public'
      and table_name = 'store_subscription_payments'
      and column_name = 'gcash_reference_number'
  ) and not exists (
    select 1
    from information_schema.columns
    where table_schema = 'public'
      and table_name = 'store_subscription_payments'
      and column_name = 'payment_reference_number'
  ) then
    alter table public.store_subscription_payments
      rename column gcash_reference_number to payment_reference_number;
  end if;
end $$;

alter table public.store_subscription_payments
  add column if not exists payment_reference_number text;

drop index if exists public.idx_store_sub_payments_paid_gcash_ref;

create unique index if not exists idx_store_sub_payments_paid_payment_ref
  on public.store_subscription_payments (lower(btrim(payment_reference_number)))
  where status = 'paid' and payment_reference_number is not null;

-- 3. Remove legacy GCash-named RPCs and recreate with InstaPay QR naming/messages
drop function if exists public.submit_manual_gcash_subscription(uuid, text, text, text);
drop function if exists public.review_manual_gcash_subscription(uuid, text, text);
drop function if exists public.get_admin_subscription_payments();

create or replace function public.submit_manual_subscription_payment(
  p_store_id uuid,
  p_tier text,
  p_reference_number text,
  p_proof_url text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_clean_tier text := lower(btrim(coalesce(p_tier, '')));
  v_clean_ref text := regexp_replace(btrim(coalesce(p_reference_number, '')), '\s+', '', 'g');
  v_clean_proof text := btrim(coalesce(p_proof_url, ''));
  v_amount numeric(10, 2);
  v_existing_pending_id uuid;
  v_record public.store_subscription_payments%rowtype;
begin
  if not private.can_manage_catalog(p_store_id) then
    raise exception 'Permission denied for store %', p_store_id using errcode = '42501';
  end if;

  if v_clean_tier = 'basic' then
    v_amount := 99.00;
  elsif v_clean_tier = 'standard' then
    v_amount := 299.00;
  elsif v_clean_tier = 'commercial' then
    v_amount := 699.00;
  else
    raise exception 'Invalid subscription tier: %', p_tier using errcode = '22023';
  end if;

  if length(v_clean_ref) < 6 then
    raise exception 'Please enter a valid Reference Number (at least 6 characters).' using errcode = '22023';
  end if;

  if v_clean_proof = '' then
    raise exception 'Please upload your Receipt Screenshot.' using errcode = '22023';
  end if;

  if exists (
    select 1
    from public.store_subscription_payments
    where status = 'paid'
      and payment_reference_number is not null
      and lower(btrim(payment_reference_number)) = lower(v_clean_ref)
  ) then
    raise exception 'This Reference Number has already been approved for another payment.' using errcode = '23505';
  end if;

  select id into v_existing_pending_id
  from public.store_subscription_payments
  where store_id = p_store_id
    and status = 'pending'
    and payment_reference_number is not null
  limit 1;

  if v_existing_pending_id is not null then
    raise exception 'You already have a pending InstaPay QR payment awaiting System Admin verification.' using errcode = '22023';
  end if;

  insert into public.store_subscription_payments (
    store_id,
    tier,
    amount,
    currency,
    payment_method,
    status,
    payment_reference_number,
    proof_image_url,
    billing_cycle_start,
    billing_cycle_end
  ) values (
    p_store_id,
    v_clean_tier,
    v_amount,
    'PHP',
    'instapay',
    'pending',
    v_clean_ref,
    v_clean_proof,
    now(),
    now() + interval '30 days'
  )
  returning * into v_record;

  return to_jsonb(v_record);
end;
$$;

revoke all on function public.submit_manual_subscription_payment(uuid, text, text, text) from public, anon;
grant execute on function public.submit_manual_subscription_payment(uuid, text, text, text) to authenticated;

create or replace function public.review_manual_subscription_payment(
  p_payment_id uuid,
  p_decision text,
  p_rejection_reason text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_decision text := lower(btrim(coalesce(p_decision, '')));
  v_reason text := btrim(coalesce(p_rejection_reason, ''));
  v_record public.store_subscription_payments%rowtype;
  v_store public.stores%rowtype;
  v_admin_id uuid := (select auth.uid());
begin
  if not private.has_platform_role('admin') then
    raise exception 'System Admin role required.' using errcode = '42501';
  end if;

  if v_decision not in ('approve', 'reject') then
    raise exception 'Invalid decision. Must be approve or reject.' using errcode = '22023';
  end if;

  select * into v_record
  from public.store_subscription_payments
  where id = p_payment_id
  for update;

  if not found then
    raise exception 'Subscription payment not found.' using errcode = '22023';
  end if;

  if v_record.status <> 'pending' then
    raise exception 'This payment has already been processed (%).', v_record.status using errcode = '22023';
  end if;

  if v_decision = 'approve' then
    if v_record.payment_reference_number is not null and exists (
      select 1
      from public.store_subscription_payments
      where id <> v_record.id
        and status = 'paid'
        and payment_reference_number is not null
        and lower(btrim(payment_reference_number)) = lower(btrim(v_record.payment_reference_number))
    ) then
      raise exception 'This Reference Number was already approved on another payment.' using errcode = '23505';
    end if;

    update public.store_subscription_payments
    set
      status = 'paid',
      payment_method = coalesce(payment_method, 'instapay'),
      reviewed_by = v_admin_id,
      reviewed_at = now(),
      rejection_reason = null,
      billing_cycle_start = now(),
      billing_cycle_end = now() + interval '30 days',
      updated_at = now()
    where id = v_record.id
    returning * into v_record;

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
      'payment_reference_number', v_record.payment_reference_number,
      'billing_cycle_start', v_record.billing_cycle_start,
      'billing_cycle_end', v_record.billing_cycle_end,
      'store_subscription_tier', v_store.subscription_tier,
      'store_subscription_status', v_store.subscription_status
    );
  end if;

  if v_reason = '' then
    raise exception 'Please provide a rejection reason.' using errcode = '22023';
  end if;

  update public.store_subscription_payments
  set
    status = 'rejected',
    reviewed_by = v_admin_id,
    reviewed_at = now(),
    rejection_reason = v_reason,
    updated_at = now()
  where id = v_record.id
  returning * into v_record;

  return jsonb_build_object(
    'payment_id', v_record.id,
    'store_id', v_record.store_id,
    'tier', v_record.tier,
    'status', v_record.status,
    'rejection_reason', v_record.rejection_reason
  );
end;
$$;

revoke all on function public.review_manual_subscription_payment(uuid, text, text) from public, anon;
grant execute on function public.review_manual_subscription_payment(uuid, text, text) to authenticated;

create or replace function public.get_admin_subscription_payments()
returns table (
  id uuid,
  store_id uuid,
  store_name text,
  store_barangay text,
  tier text,
  amount numeric,
  currency text,
  payment_method text,
  status text,
  payment_reference_number text,
  proof_image_url text,
  reviewed_by uuid,
  reviewed_at timestamptz,
  rejection_reason text,
  billing_cycle_start timestamptz,
  billing_cycle_end timestamptz,
  created_at timestamptz,
  updated_at timestamptz
)
language sql
security definer
set search_path = ''
as $$
  select
    p.id,
    p.store_id,
    s.name as store_name,
    s.barangay as store_barangay,
    p.tier,
    p.amount,
    p.currency,
    p.payment_method,
    p.status,
    p.payment_reference_number,
    p.proof_image_url,
    p.reviewed_by,
    p.reviewed_at,
    p.rejection_reason,
    p.billing_cycle_start,
    p.billing_cycle_end,
    p.created_at,
    p.updated_at
  from public.store_subscription_payments p
  join public.stores s on s.id = p.store_id
  where private.has_platform_role('admin')
  order by
    case when p.status = 'pending' then 0 else 1 end,
    p.created_at desc;
$$;

revoke all on function public.get_admin_subscription_payments() from public, anon;
grant execute on function public.get_admin_subscription_payments() to authenticated;

commit;
