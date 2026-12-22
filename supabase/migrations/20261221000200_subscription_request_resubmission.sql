-- ============================================================================
-- Migration: 20261221000200_subscription_request_resubmission.sql
-- Purpose:
--   Allow System Admin to request resubmission (e.g., typo in Reference Number
--   or wrong/unclear Receipt Screenshot) on manual InstaPay QR subscription
--   payments, and allow Store Admin to resubmit.
-- ============================================================================

begin;

alter table public.store_subscription_payments
  drop constraint if exists store_subscription_payments_status_check;

alter table public.store_subscription_payments
  add constraint store_subscription_payments_status_check
  check (
    status in (
      'pending',
      'paid',
      'failed',
      'cancelled',
      'expired',
      'rejected',
      'resubmission_requested'
    )
  );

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
    raise exception 'Enter a valid Reference Number with at least 6 characters.' using errcode = '22023';
  end if;

  if v_clean_proof = '' then
    raise exception 'Upload your Receipt Screenshot.' using errcode = '22023';
  end if;

  if exists (
    select 1
    from public.store_subscription_payments
    where status = 'paid'
      and payment_reference_number is not null
      and lower(btrim(payment_reference_number)) = lower(v_clean_ref)
  ) then
    raise exception 'This Reference Number is already approved for another payment.' using errcode = '23505';
  end if;

  select id into v_existing_pending_id
  from public.store_subscription_payments
  where store_id = p_store_id
    and status = 'pending'
    and payment_reference_number is not null
  limit 1;

  if v_existing_pending_id is not null then
    raise exception 'You already have a pending InstaPay QR payment awaiting System Admin review.' using errcode = '22023';
  end if;

  -- Close out prior resubmission_requested rows for this store when a corrected proof is submitted
  update public.store_subscription_payments
  set
    status = 'cancelled',
    updated_at = now()
  where store_id = p_store_id
    and status = 'resubmission_requested';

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

  if v_decision not in ('approve', 'reject', 'request_resubmission') then
    raise exception 'Invalid decision. Must be approve, reject, or request_resubmission.' using errcode = '22023';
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

  if length(v_reason) < 5 then
    raise exception 'Enter at least 5 characters explaining what to fix or reupload.' using errcode = '22023';
  end if;

  update public.store_subscription_payments
  set
    status = case
      when v_decision = 'request_resubmission' then 'resubmission_requested'
      else 'rejected'
    end,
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

alter table public.store_subscription_payments replica identity full;

do $$
begin
  if not exists (
    select 1
    from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'store_subscription_payments'
  ) then
    alter publication supabase_realtime add table public.store_subscription_payments;
  end if;
end $$;

commit;
