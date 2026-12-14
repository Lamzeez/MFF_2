-- Migration: 20261213000200_support_case_rpcs.sql
-- Purpose: Compensation lifecycle + support-case creation RPCs (Phase 1).
-- All functions: SECURITY DEFINER, search_path='', internal role/store
-- rechecks, EXECUTE revoked from public/anon (Phase 120 hardening pattern).

begin;

-- ---------------------------------------------------------------------------
-- Internal helpers (not executable by clients directly)
-- ---------------------------------------------------------------------------
create or replace function private.support_notify_store_members(
  p_store_id uuid,
  p_title text,
  p_message text
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.notifications (user_id, title, message, type)
  select m.user_id, p_title, p_message, 'system'
  from public.store_memberships m
  where m.store_id = p_store_id and m.is_active;
end;
$$;
revoke all on function private.support_notify_store_members(uuid, text, text)
  from public, anon, authenticated;

create or replace function private.support_notify_admins(
  p_title text,
  p_message text
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.notifications (user_id, title, message, type)
  select pr.user_id, p_title, p_message, 'system'
  from private.platform_roles pr
  where pr.role = 'admin';
end;
$$;
revoke all on function private.support_notify_admins(text, text)
  from public, anon, authenticated;

create or replace function private.store_within_radius(
  p_store_id uuid,
  p_lat double precision,
  p_lng double precision,
  p_radius_m double precision
)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.stores s
    where s.id = p_store_id
      and s.location is not null
      and extensions.st_dwithin(
        s.location,
        extensions.st_setsrid(extensions.st_makepoint(p_lng, p_lat), 4326)::extensions.geography,
        p_radius_m
      )
  );
$$;
revoke all on function private.store_within_radius(uuid, double precision, double precision, double precision)
  from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Create compensation for a verified customer no-show (idempotent)
-- ---------------------------------------------------------------------------
create or replace function public.create_no_show_compensation(p_order_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_order public.orders%rowtype;
  v_store_policy text;
  v_comp public.rider_no_show_compensations%rowtype;
begin
  if v_uid is null then
    raise exception 'Sign in required' using errcode = '42501';
  end if;

  select * into v_order
  from public.orders
  where id = p_order_id
  for update;

  if not found then
    raise exception 'Order not found.' using errcode = 'P0002';
  end if;

  if v_order.rider_id is null or v_order.rider_id <> v_uid then
    raise exception 'Only the assigned rider can create a no-show compensation.'
      using errcode = '42501';
  end if;

  if v_order.status <> 'cancelled' then
    raise exception 'Compensation requires a cancelled (no-show) order.'
      using errcode = '22023';
  end if;

  if coalesce(v_order.notes, '') not like '%Customer No-Show verified%' then
    raise exception 'This order was not cancelled as a verified customer no-show.'
      using errcode = '22023';
  end if;

  if coalesce(v_order.delivery_fee_centavos, 0) <= 0 then
    raise exception 'This order has no delivery fee to compensate.'
      using errcode = '22023';
  end if;

  select * into v_comp
  from public.rider_no_show_compensations
  where order_id = p_order_id;

  if found then
    return to_jsonb(v_comp);
  end if;

  select no_show_food_policy into v_store_policy
  from public.stores
  where id = v_order.store_id;

  insert into public.rider_no_show_compensations (
    order_id, store_id, rider_id, customer_id,
    amount_centavos, food_total_centavos, store_policy_snapshot
  )
  values (
    v_order.id, v_order.store_id, v_order.rider_id, v_order.customer_id,
    v_order.delivery_fee_centavos, coalesce(v_order.subtotal_centavos, 0),
    coalesce(v_store_policy, 'dispose_after_photo')
  )
  returning * into v_comp;

  perform private.support_notify_store_members(
    v_order.store_id,
    'Returned no-show order',
    format(
      'Order %s was reported as a customer no-show. The rider can return the food to the store for a %s trip fee.',
      v_order.order_number,
      to_char(v_comp.amount_centavos / 100.0, 'FM999990.00')
    )
  );

  return to_jsonb(v_comp);
end;
$$;
revoke all on function public.create_no_show_compensation(uuid) from public, anon;
grant execute on function public.create_no_show_compensation(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- Rider records return to store: server-verified GPS <=100m of the store
-- PostGIS point + sealed-bag photo reference/hash.
-- ---------------------------------------------------------------------------
create or replace function public.record_no_show_return(
  p_comp_id uuid,
  p_lat double precision,
  p_lng double precision,
  p_photo_url text,
  p_photo_sha256 text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_comp public.rider_no_show_compensations%rowtype;
begin
  if v_uid is null then
    raise exception 'Sign in required' using errcode = '42501';
  end if;

  if p_lat is null or p_lng is null or p_lat not between -90 and 90 or p_lng not between -180 and 180 then
    raise exception 'Valid GPS coordinates are required.' using errcode = '22023';
  end if;

  if char_length(btrim(coalesce(p_photo_url, ''))) = 0 then
    raise exception 'A sealed-bag photo is required for the return.' using errcode = '22023';
  end if;

  select * into v_comp
  from public.rider_no_show_compensations
  where id = p_comp_id
  for update;

  if not found then
    raise exception 'Compensation record not found.' using errcode = 'P0002';
  end if;

  if v_comp.rider_id <> v_uid then
    raise exception 'Only the assigned rider can record this return.' using errcode = '42501';
  end if;

  if v_comp.status <> 'pending_return' then
    raise exception 'This compensation is not awaiting a return.' using errcode = '22023';
  end if;

  if not private.store_within_radius(v_comp.store_id, p_lat, p_lng, 100) then
    raise exception 'You must be within 100 m of the store to record the return.'
      using errcode = '22023';
  end if;

  update public.rider_no_show_compensations
  set
    status = 'pending_merchant_confirmation',
    return_checkin_at = now(),
    return_lat = p_lat,
    return_lng = p_lng,
    return_photo_url = btrim(p_photo_url),
    return_photo_sha256 = nullif(btrim(coalesce(p_photo_sha256, '')), '')
  where id = p_comp_id
  returning * into v_comp;

  perform private.support_notify_store_members(
    v_comp.store_id,
    'No-show return at store',
    format(
      'The rider returned order %s food (sealed-bag photo recorded). Please confirm the trip fee or dispute the return.',
      (select order_number from public.orders where id = v_comp.order_id)
    )
  );

  return to_jsonb(v_comp);
end;
$$;
revoke all on function public.record_no_show_return(uuid, double precision, double precision, text, text)
  from public, anon;
grant execute on function public.record_no_show_return(uuid, double precision, double precision, text, text)
  to authenticated;

-- ---------------------------------------------------------------------------
-- Merchant confirms the return (live, or next-day for closed-store policy)
-- ---------------------------------------------------------------------------
create or replace function public.merchant_confirm_no_show_return(
  p_comp_id uuid,
  p_action text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_comp public.rider_no_show_compensations%rowtype;
  v_is_admin boolean := private.has_platform_role('admin');
begin
  if v_uid is null then
    raise exception 'Sign in required' using errcode = '42501';
  end if;

  if p_action not in ('received_disposed', 'disposed_after_photo', 'driver_kept_settlement', 'driver_kept_gift') then
    raise exception 'Invalid confirmation action.' using errcode = '22023';
  end if;

  select * into v_comp
  from public.rider_no_show_compensations
  where id = p_comp_id
  for update;

  if not found then
    raise exception 'Compensation record not found.' using errcode = 'P0002';
  end if;

  if not v_is_admin
     and not private.has_store_role(v_comp.store_id, array['owner', 'manager']::public.store_role[]) then
    raise exception 'Only store owners/managers can confirm a return.' using errcode = '42501';
  end if;

  if v_comp.status <> 'pending_merchant_confirmation' then
    raise exception 'This return is not awaiting merchant confirmation.' using errcode = '22023';
  end if;

  if p_action in ('driver_kept_settlement', 'driver_kept_gift')
     and v_comp.food_total_centavos > v_comp.amount_centavos then
    raise exception 'Driver-keeps-food is only available when the food total is not more than the trip fee.'
      using errcode = '22023';
  end if;

  update public.rider_no_show_compensations
  set
    status = case when p_action in ('driver_kept_settlement', 'driver_kept_gift')
      then 'settled_food' else 'payable' end,
    disposition_action = p_action,
    disposition_source = 'merchant_live',
    settlement_method = case
      when p_action = 'driver_kept_settlement' then 'food_election'
      when p_action = 'driver_kept_gift' then 'food_election'
      else 'payable'
    end,
    merchant_confirmed_by = v_uid,
    merchant_confirmed_at = now(),
    payable_created_at = case when p_action in ('driver_kept_settlement', 'driver_kept_gift')
      then null else now() end,
    expires_at = case when p_action in ('driver_kept_settlement', 'driver_kept_gift')
      then null else now() + interval '30 days' end
  where id = p_comp_id
  returning * into v_comp;

  insert into public.notifications (user_id, title, message, type)
  values (
    v_comp.rider_id,
    case when v_comp.status = 'settled_food' then 'No-show trip settled with food' else 'No-show trip fee payable' end,
    case when v_comp.status = 'settled_food'
      then 'The store confirmed your no-show return and settled it with the food (food election).'
      else 'The store confirmed your no-show return. Visit the store to collect your trip fee; collection is confirmed at the counter.'
    end,
    'system'
  );

  return to_jsonb(v_comp);
end;
$$;
revoke all on function public.merchant_confirm_no_show_return(uuid, text) from public, anon;
grant execute on function public.merchant_confirm_no_show_return(uuid, text) to authenticated;

-- ---------------------------------------------------------------------------
-- Merchant disputes the return/disposal (fee held)
-- ---------------------------------------------------------------------------
create or replace function public.merchant_dispute_no_show_return(
  p_comp_id uuid,
  p_reason text,
  p_details text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_comp public.rider_no_show_compensations%rowtype;
  v_is_admin boolean := private.has_platform_role('admin');
  v_case_id uuid;
begin
  if v_uid is null then
    raise exception 'Sign in required' using errcode = '42501';
  end if;

  if char_length(btrim(coalesce(p_reason, ''))) = 0 or char_length(btrim(coalesce(p_details, ''))) < 10 then
    raise exception 'Please choose a reason category and describe the dispute in at least 10 characters.'
      using errcode = '22023';
  end if;

  select * into v_comp
  from public.rider_no_show_compensations
  where id = p_comp_id
  for update;

  if not found then
    raise exception 'Compensation record not found.' using errcode = 'P0002';
  end if;

  if not v_is_admin
     and not private.has_store_role(v_comp.store_id, array['owner', 'manager']::public.store_role[]) then
    raise exception 'Only store owners/managers can dispute a return.' using errcode = '42501';
  end if;

  if v_comp.status not in ('pending_merchant_confirmation', 'payable') then
    raise exception 'This compensation cannot be disputed in its current state.' using errcode = '22023';
  end if;

  update public.rider_no_show_compensations
  set
    status = 'disputed',
    dispute_reason = btrim(p_reason),
    dispute_details = btrim(p_details),
    disputed_by = v_uid,
    disputed_at = now()
  where id = p_comp_id
  returning * into v_comp;

  insert into public.support_dispute_cases (
    case_type, order_id, compensation_id, store_id,
    opened_by, against_user_id, reason_category, details
  )
  values (
    'no_show_compensation', v_comp.order_id, v_comp.id, v_comp.store_id,
    v_uid, v_comp.rider_id, btrim(p_reason), btrim(p_details)
  )
  on conflict do nothing
  returning id into v_case_id;

  insert into public.notifications (user_id, title, message, type)
  values (
    v_comp.rider_id,
    'No-show trip fee disputed',
    'The store disputed your no-show return. The Support Team will review the evidence and decide. The fee is on hold meanwhile.',
    'system'
  );

  perform private.support_notify_admins(
    'No-show compensation dispute',
    format('A store disputed a no-show return for order %s. Support review required.',
      (select order_number from public.orders where id = v_comp.order_id))
  );

  return to_jsonb(v_comp);
end;
$$;
revoke all on function public.merchant_dispute_no_show_return(uuid, text, text) from public, anon;
grant execute on function public.merchant_dispute_no_show_return(uuid, text, text) to authenticated;

-- ---------------------------------------------------------------------------
-- Rider fresh GPS check-in at the store to collect a payable fee
-- ---------------------------------------------------------------------------
create or replace function public.record_payout_checkin(
  p_comp_id uuid,
  p_lat double precision,
  p_lng double precision
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_comp public.rider_no_show_compensations%rowtype;
begin
  if v_uid is null then
    raise exception 'Sign in required' using errcode = '42501';
  end if;

  if p_lat is null or p_lng is null or p_lat not between -90 and 90 or p_lng not between -180 and 180 then
    raise exception 'Valid GPS coordinates are required.' using errcode = '22023';
  end if;

  select * into v_comp
  from public.rider_no_show_compensations
  where id = p_comp_id
  for update;

  if not found then
    raise exception 'Compensation record not found.' using errcode = 'P0002';
  end if;

  if v_comp.rider_id <> v_uid then
    raise exception 'Only the assigned rider can check in to collect.' using errcode = '42501';
  end if;

  if v_comp.status <> 'payable' then
    raise exception 'This fee is not payable right now.' using errcode = '22023';
  end if;

  if not private.store_within_radius(v_comp.store_id, p_lat, p_lng, 100) then
    raise exception 'You must be within 100 m of the store to collect the fee.' using errcode = '22023';
  end if;

  update public.rider_no_show_compensations
  set payout_checkin_at = now(), payout_lat = p_lat, payout_lng = p_lng
  where id = p_comp_id
  returning * into v_comp;

  perform private.support_notify_store_members(
    v_comp.store_id,
    'Rider at store for no-show fee',
    'The rider checked in at your store to collect the confirmed no-show trip fee. Please hand over the cash and tap Paid.'
  );

  return to_jsonb(v_comp);
end;
$$;
revoke all on function public.record_payout_checkin(uuid, double precision, double precision)
  from public, anon;
grant execute on function public.record_payout_checkin(uuid, double precision, double precision)
  to authenticated;

-- ---------------------------------------------------------------------------
-- Merchant marks the cash fee paid (requires a fresh rider check-in)
-- ---------------------------------------------------------------------------
create or replace function public.merchant_mark_paid(p_comp_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_comp public.rider_no_show_compensations%rowtype;
  v_is_admin boolean := private.has_platform_role('admin');
begin
  if v_uid is null then
    raise exception 'Sign in required' using errcode = '42501';
  end if;

  select * into v_comp
  from public.rider_no_show_compensations
  where id = p_comp_id
  for update;

  if not found then
    raise exception 'Compensation record not found.' using errcode = 'P0002';
  end if;

  if not v_is_admin
     and not private.has_store_role(v_comp.store_id, array['owner', 'manager', 'staff']::public.store_role[]) then
    raise exception 'Only store staff can mark a trip fee paid.' using errcode = '42501';
  end if;

  if v_comp.status <> 'payable' then
    raise exception 'This fee is not payable right now.' using errcode = '22023';
  end if;

  if v_comp.payout_checkin_at is null or v_comp.payout_checkin_at < now() - interval '15 minutes' then
    raise exception 'The rider must check in at the store within the last 15 minutes before payment can be confirmed.'
      using errcode = '22023';
  end if;

  update public.rider_no_show_compensations
  set
    status = 'settled_cash',
    settlement_method = 'cash',
    rider_paid_at = now(),
    paid_confirmed_by = v_uid
  where id = p_comp_id
  returning * into v_comp;

  insert into public.notifications (user_id, title, message, type)
  values (
    v_comp.rider_id,
    'No-show trip fee paid',
    'The store confirmed payment of your no-show trip fee.',
    'system'
  );

  return to_jsonb(v_comp);
end;
$$;
revoke all on function public.merchant_mark_paid(uuid) from public, anon;
grant execute on function public.merchant_mark_paid(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- Rider reports merchant refusal/non-payment after a confirmed payable
-- ---------------------------------------------------------------------------
create or replace function public.rider_report_nonpayment(
  p_comp_id uuid,
  p_details text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_comp public.rider_no_show_compensations%rowtype;
begin
  if v_uid is null then
    raise exception 'Sign in required' using errcode = '42501';
  end if;

  if char_length(btrim(coalesce(p_details, ''))) < 10 then
    raise exception 'Please describe what happened in at least 10 characters.' using errcode = '22023';
  end if;

  select * into v_comp
  from public.rider_no_show_compensations
  where id = p_comp_id
  for update;

  if not found then
    raise exception 'Compensation record not found.' using errcode = 'P0002';
  end if;

  if v_comp.rider_id <> v_uid then
    raise exception 'Only the assigned rider can report non-payment.' using errcode = '42501';
  end if;

  if v_comp.status <> 'payable' then
    raise exception 'Only a confirmed payable fee can be reported as unpaid.' using errcode = '22023';
  end if;

  update public.rider_no_show_compensations
  set
    status = 'disputed',
    dispute_reason = 'non_payment',
    dispute_details = btrim(p_details),
    disputed_by = v_uid,
    disputed_at = now()
  where id = p_comp_id
  returning * into v_comp;

  insert into public.support_dispute_cases (
    case_type, order_id, compensation_id, store_id,
    opened_by, against_user_id, reason_category, details
  )
  values (
    'no_show_compensation', v_comp.order_id, v_comp.id, v_comp.store_id,
    v_uid, v_comp.merchant_confirmed_by, 'non_payment', btrim(p_details)
  )
  on conflict do nothing;

  perform private.support_notify_store_members(
    v_comp.store_id,
    'No-show fee non-payment reported',
    'The rider reported non-payment of a confirmed no-show trip fee. The Support Team will review it.'
  );

  perform private.support_notify_admins(
    'No-show fee non-payment report',
    format('A rider reported non-payment of a confirmed no-show trip fee for order %s. Support review required.',
      (select order_number from public.orders where id = v_comp.order_id))
  );

  return to_jsonb(v_comp);
end;
$$;
revoke all on function public.rider_report_nonpayment(uuid, text) from public, anon;
grant execute on function public.rider_report_nonpayment(uuid, text) to authenticated;

-- ---------------------------------------------------------------------------
-- Lazy evaluation: 24h merchant silence auto-confirm, day-23 warning,
-- day-30 expiry. Scoped to the caller (rider own / store members / admin).
-- NOTE (Phase 1 approximation): auto-confirm uses 24h after the rider
-- return check-in; the plan's "24h past the store's next opening" needs
-- operating-hours math and is refined in the client/lazy-eval phase.
-- ---------------------------------------------------------------------------
create or replace function public.evaluate_payables()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_is_admin boolean := private.has_platform_role('admin');
  v_auto integer := 0;
  v_warned integer := 0;
  v_expired integer := 0;
  v_row record;
begin
  if v_uid is null then
    raise exception 'Sign in required' using errcode = '42501';
  end if;

  -- Scope predicate as a row guard in each UPDATE below.
  with updated as (
    update public.rider_no_show_compensations c
    set
      status = 'payable',
      disposition_source = 'auto_settle',
      settlement_method = 'payable',
      payable_created_at = now(),
      expires_at = now() + interval '30 days'
    where c.status = 'pending_merchant_confirmation'
      and c.return_checkin_at is not null
      and c.return_checkin_at < now() - interval '24 hours'
      and (
        v_is_admin
        or c.rider_id = v_uid
        or private.has_store_role(c.store_id, array['owner', 'manager', 'staff']::public.store_role[])
      )
    returning c.id
  )
  select count(*) into v_auto from updated;

  for v_row in
    update public.rider_no_show_compensations c
    set expiry_warned_at = now()
    where c.status = 'payable'
      and c.expiry_warned_at is null
      and c.payable_created_at is not null
      and c.payable_created_at <= now() - interval '23 days'
      and (
        v_is_admin
        or c.rider_id = v_uid
        or private.has_store_role(c.store_id, array['owner', 'manager', 'staff']::public.store_role[])
      )
    returning c.rider_id, c.amount_centavos, c.expires_at
  loop
    v_warned := v_warned + 1;
    insert into public.notifications (user_id, title, message, type)
    values (
      v_row.rider_id,
      'No-show trip fee expiring soon',
      format(
        'Your no-show trip fee of %s expires on %s. Visit the store to collect it before then.',
        to_char(v_row.amount_centavos / 100.0, 'FM999990.00'),
        coalesce(to_char(timezone('Asia/Manila', v_row.expires_at), 'Mon DD, YYYY'), 'soon')
      ),
      'system'
    );
  end loop;

  for v_row in
    update public.rider_no_show_compensations c
    set status = 'expired_uncollected'
    where c.status = 'payable'
      and c.expires_at is not null
      and c.expires_at <= now()
      and (
        v_is_admin
        or c.rider_id = v_uid
        or private.has_store_role(c.store_id, array['owner', 'manager', 'staff']::public.store_role[])
      )
    returning c.rider_id, c.amount_centavos
  loop
    v_expired := v_expired + 1;
    insert into public.notifications (user_id, title, message, type)
    values (
      v_row.rider_id,
      'No-show trip fee claim expired',
      format(
        'The uncollected no-show trip fee of %s has expired. The record is retained; contact the Support Team if you believe this is wrong.',
        to_char(v_row.amount_centavos / 100.0, 'FM999990.00')
      ),
      'system'
    );
  end loop;

  return jsonb_build_object(
    'auto_confirmed', v_auto,
    'warned', v_warned,
    'expired', v_expired
  );
end;
$$;
revoke all on function public.evaluate_payables() from public, anon;
grant execute on function public.evaluate_payables() to authenticated;

-- ---------------------------------------------------------------------------
-- Customer contests a no-show report ("Dispute this report" entry point).
-- SEPARATE from COD reinstatement: this asks "was the no-show true?"
-- ---------------------------------------------------------------------------
create or replace function public.create_customer_no_show_dispute(
  p_order_id uuid,
  p_reason text,
  p_details text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_order public.orders%rowtype;
  v_case public.support_dispute_cases%rowtype;
  v_comp_id uuid;
begin
  if v_uid is null then
    raise exception 'Sign in required' using errcode = '42501';
  end if;

  if p_reason not in ('i_was_present', 'wrong_address', 'contacted_rider', 'other') then
    raise exception 'Please choose a dispute reason.' using errcode = '22023';
  end if;

  if char_length(btrim(coalesce(p_details, ''))) < 10 then
    raise exception 'Please describe what happened in at least 10 characters.' using errcode = '22023';
  end if;

  select * into v_order from public.orders where id = p_order_id;

  if not found then
    raise exception 'Order not found.' using errcode = 'P0002';
  end if;

  if v_order.customer_id <> v_uid then
    raise exception 'This is not your order.' using errcode = '42501';
  end if;

  if v_order.status <> 'cancelled'
     or coalesce(v_order.notes, '') not like '%Customer No-Show verified%' then
    raise exception 'Only cancelled no-show orders can be disputed this way.' using errcode = '22023';
  end if;

  select id into v_comp_id
  from public.rider_no_show_compensations
  where order_id = p_order_id;

  insert into public.support_dispute_cases (
    case_type, order_id, compensation_id, store_id,
    opened_by, against_user_id, reason_category, details
  )
  values (
    'no_show_report', v_order.id, v_comp_id, v_order.store_id,
    v_uid, v_order.rider_id, p_reason, btrim(p_details)
  )
  returning * into v_case;

  perform private.support_notify_admins(
    'Customer disputes a no-show report',
    format('Customer %s disputes the no-show report on order %s. Support review required.',
      coalesce((select display_name from public.profiles where id = v_uid), 'A customer'),
      v_order.order_number)
  );

  return to_jsonb(v_case);
end;
$$;
revoke all on function public.create_customer_no_show_dispute(uuid, text, text) from public, anon;
grant execute on function public.create_customer_no_show_dispute(uuid, text, text)
  to authenticated;

-- ---------------------------------------------------------------------------
-- Generic Support report: driver conduct / store conduct / delivery issue.
-- Reporter must be a party to the order (customer, assigned rider, or a
-- member of the order's store).
-- ---------------------------------------------------------------------------
create or replace function public.create_support_case(
  p_case_type text,
  p_order_id uuid,
  p_against_user_id uuid default null,
  p_store_id uuid default null,
  p_reason_category text default '',
  p_details text default '',
  p_evidence_url text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_order public.orders%rowtype;
  v_store_id uuid := p_store_id;
  v_case public.support_dispute_cases%rowtype;
begin
  if v_uid is null then
    raise exception 'Sign in required' using errcode = '42501';
  end if;

  if p_case_type not in ('rider_conduct', 'store_conduct', 'delivery_issue', 'other') then
    raise exception 'Invalid Support case type.' using errcode = '22023';
  end if;

  if char_length(btrim(coalesce(p_reason_category, ''))) = 0
     or char_length(btrim(coalesce(p_details, ''))) < 10 then
    raise exception 'Please choose a category and describe the issue in at least 10 characters.'
      using errcode = '22023';
  end if;

  if p_order_id is not null then
    select * into v_order from public.orders where id = p_order_id;

    if not found then
      raise exception 'Order not found.' using errcode = 'P0002';
    end if;

    if v_order.customer_id <> v_uid
       and coalesce(v_order.rider_id, '00000000-0000-0000-0000-000000000000'::uuid) <> v_uid
       and not private.has_store_role(v_order.store_id, array['owner', 'manager', 'staff']::public.store_role[]) then
      raise exception 'You can only report on an order you are part of.' using errcode = '42501';
    end if;

    v_store_id := coalesce(v_store_id, v_order.store_id);

    if p_against_user_id is not null
       and p_against_user_id not in (v_order.customer_id, v_order.rider_id)
       and not private.has_store_role(v_order.store_id, array['owner', 'manager', 'staff']::public.store_role[]) then
      raise exception 'The reported user is not part of this order.' using errcode = '22023';
    end if;
  end if;

  if p_case_type = 'store_conduct' and v_store_id is null then
    raise exception 'A store report needs the store (submit it from the order).' using errcode = '22023';
  end if;

  insert into public.support_dispute_cases (
    case_type, order_id, store_id,
    opened_by, against_user_id, reason_category, details, evidence_url
  )
  values (
    p_case_type, p_order_id, v_store_id,
    v_uid, p_against_user_id,
    btrim(p_reason_category), btrim(p_details),
    nullif(btrim(coalesce(p_evidence_url, '')), '')
  )
  returning * into v_case;

  perform private.support_notify_admins(
    'New Support report',
    format(
      'New %s report (%s) on order %s. Support review required.',
      p_case_type,
      btrim(p_reason_category),
      coalesce((select order_number from public.orders where id = p_order_id), 'n/a')
    )
  );

  return to_jsonb(v_case);
end;
$$;
revoke all on function public.create_support_case(text, uuid, uuid, uuid, text, text, text)
  from public, anon;
grant execute on function public.create_support_case(text, uuid, uuid, uuid, text, text, text)
  to authenticated;

commit;
