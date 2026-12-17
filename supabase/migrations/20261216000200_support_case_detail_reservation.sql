-- Migration: 20261216000200_support_case_detail_reservation.sql
-- Purpose: Extend admin_get_support_case_detail with the linked reservation
-- (evidence for reservation_no_show / reservation_issue cases) and fall back
-- to the reservation's store when resolving the store block. Same function
-- shape as 20261213000400; additive jsonb key only.

begin;

create or replace function public.admin_get_support_case_detail(p_case_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_case public.support_dispute_cases%rowtype;
  v_result jsonb;
begin
  if private.has_platform_role('admin') is not true then
    raise exception 'Only system admins can view Support case details' using errcode = '42501';
  end if;

  select * into v_case
  from public.support_dispute_cases
  where id = p_case_id;

  if not found then
    raise exception 'Support case not found.' using errcode = 'P0002';
  end if;

  select jsonb_build_object(
    'case', to_jsonb(v_case),
    'order', (
      select to_jsonb(o)
      from (
        select id, order_number, status, fulfillment_type, payment_method,
               subtotal_centavos, delivery_fee_centavos, discount_centavos,
               total_centavos, customer_id, rider_id, store_id,
               delivery_address, barangay, customer_phone, notes,
               customer_latitude, customer_longitude,
               courier_latitude, courier_longitude,
               pod_image_url, cod_remitted,
               accepted_at, preparing_at, ready_for_pickup_at,
               out_for_delivery_at, delivered_at, cancelled_at,
               created_at, updated_at
        from public.orders
        where id = v_case.order_id
      ) o
    ),
    'reservation', (
      select to_jsonb(r)
      from (
        select id, reservation_number, status, reservation_date, reservation_time,
               party_size, seating_preference, special_notes, store_notes,
               customer_id, customer_name, customer_phone, store_id,
               created_at, updated_at
        from public.table_reservations
        where id = v_case.reservation_id
      ) r
    ),
    'compensation', (
      select to_jsonb(c)
      from public.rider_no_show_compensations c
      where c.id = v_case.compensation_id
        or (v_case.compensation_id is null and c.order_id = v_case.order_id)
      limit 1
    ),
    'store', (
      select to_jsonb(s)
      from (
        select id, name, barangay, address_text, public_phone, no_show_food_policy
        from public.stores
        where id = coalesce(
          v_case.store_id,
          (select store_id from public.orders where id = v_case.order_id),
          (select store_id from public.table_reservations where id = v_case.reservation_id)
        )
      ) s
    ),
    'reporter', (
      select to_jsonb(p)
      from (
        select id, display_name, contact_phone, account_status,
               cod_strikes, cod_eligible, cod_suspended_until, created_at
        from public.profiles
        where id = v_case.opened_by
      ) p
    ),
    'against', case when v_case.against_user_id is null then null else (
      select to_jsonb(p)
      from (
        select id, display_name, contact_phone, account_status,
               cod_strikes, cod_eligible, cod_suspended_until, created_at
        from public.profiles
        where id = v_case.against_user_id
      ) p
    ) end,
    'reporter_faults', coalesce((
      select jsonb_agg(to_jsonb(f) order by f.created_at desc)
      from (
        select id, domain, severity, ruling_summary, review_status,
               review_action, cleared_at, created_at
        from public.account_faults
        where user_id = v_case.opened_by
        order by created_at desc
        limit 20
      ) f
    ), '[]'::jsonb),
    'against_faults', case when v_case.against_user_id is null then '[]'::jsonb else coalesce((
      select jsonb_agg(to_jsonb(f) order by f.created_at desc)
      from (
        select id, domain, severity, ruling_summary, review_status,
               review_action, cleared_at, created_at
        from public.account_faults
        where user_id = v_case.against_user_id
        order by created_at desc
        limit 20
      ) f
    ), '[]'::jsonb) end,
    'reporter_pattern', (
      select to_jsonb(pat)
      from (
        select
          count(*) filter (where reporter_finding = 'unfounded_good_faith'
            and created_at > now() - interval '90 days') as unfounded_90d,
          count(*) filter (where reporter_finding = 'proven_false'
            and created_at > now() - interval '90 days') as proven_false_90d,
          count(*) as resolved_total
        from public.support_dispute_cases
        where opened_by = v_case.opened_by and status = 'resolved'
      ) pat
    ),
    'against_pattern', case when v_case.against_user_id is null then null else (
      select to_jsonb(pat)
      from (
        select
          count(*) filter (where review_status = 'pending_review'
            and cleared_at is null) as pending_review,
          count(*) filter (where severity = 'major'
            and cleared_at is null) as major_total,
          count(*) filter (where severity = 'minor'
            and cleared_at is null
            and created_at > now() - interval '90 days') as minor_90d
        from public.account_faults
        where user_id = v_case.against_user_id
      ) pat
    ) end
  )
  into v_result;

  return v_result;
end;
$$;
revoke all on function public.admin_get_support_case_detail(uuid) from public, anon, authenticated;
grant execute on function public.admin_get_support_case_detail(uuid) to authenticated;

commit;
