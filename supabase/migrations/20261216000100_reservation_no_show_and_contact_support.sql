-- Migration: 20261216000100_reservation_no_show_and_contact_support.sql
-- Purpose: Reservation fake-booking/no-show handling + profile Contact Support.
--   1. support_dispute_cases gains reservation_id and reservation case types.
--   2. account_faults gains the 'reservations' fault domain.
--   3. support-evidence storage bucket (same pattern as delivery-proofs).
--   4. merchant_report_reservation_no_show: server-gated (store role +
--      confirmed + scheduled time + 15 min hold grace), writes no_show and
--      opens a bilateral Support case atomically. No automatic fault: the
--      admin ruling records faults (existing admin_resolve_support_case,
--      domain mapping updated below).
--   5. create_customer_reservation_no_show_dispute: customer contest path.
--   6. create_contact_support_case: profile intake (bug report / order case
--      by order number / reservation case by reservation number), resolving
--      IDs server-side and rechecking party membership.
--   7. warn_overdue_support_cases: lazy 7-day reminder notifications for
--      unresolved cases filed against the caller (no cron required).
--
-- Additive only. Revert: drop the new functions/policies/bucket, the
-- reservation_id column, and restore the previous check constraints.

begin;

-- ---------------------------------------------------------------------------
-- 1. support_dispute_cases: reservation link + case types
-- ---------------------------------------------------------------------------
alter table public.support_dispute_cases
  add column if not exists reservation_id uuid references public.table_reservations(id) on delete set null;

do $$
declare
  v_con text;
begin
  select conname into v_con
  from pg_constraint
  where conrelid = 'public.support_dispute_cases'::regclass
    and pg_get_constraintdef(oid) ilike '%case_type%';
  if v_con is not null then
    execute format('alter table public.support_dispute_cases drop constraint %I', v_con);
  end if;
end $$;

alter table public.support_dispute_cases
  add constraint support_dispute_cases_case_type_check
  check (case_type in (
    'no_show_report', 'no_show_compensation', 'rider_conduct',
    'store_conduct', 'delivery_issue', 'remittance', 'community',
    'cod_reinstatement', 'reservation_no_show', 'reservation_issue', 'other'
  ));

create index if not exists idx_support_cases_reservation
  on public.support_dispute_cases (reservation_id, created_at desc);

-- One open case per reporter per reservation per type (disputes/reports).
create unique index if not exists idx_support_cases_one_open_per_reporter_reservation_type
  on public.support_dispute_cases (opened_by, reservation_id, case_type)
  where status in ('open', 'under_review')
    and reservation_id is not null;

-- ---------------------------------------------------------------------------
-- 2. account_faults: reservations domain
-- ---------------------------------------------------------------------------
do $$
declare
  v_con text;
begin
  select conname into v_con
  from pg_constraint
  where conrelid = 'public.account_faults'::regclass
    and pg_get_constraintdef(oid) ilike '%domain%';
  if v_con is not null then
    execute format('alter table public.account_faults drop constraint %I', v_con);
  end if;
end $$;

alter table public.account_faults
  add constraint account_faults_domain_check
  check (domain in (
    'no_show_compensation', 'remittance', 'community', 'cod_account',
    'rider_ops', 'merchant_ops', 'reservations'
  ));

-- ---------------------------------------------------------------------------
-- 3. Support evidence bucket (optional screenshots; same pattern as POD)
-- ---------------------------------------------------------------------------
insert into storage.buckets (id, name, public)
values ('support-evidence', 'support-evidence', true)
on conflict (id) do nothing;

drop policy if exists "Public read support evidence" on storage.objects;
create policy "Public read support evidence"
  on storage.objects for select
  using (bucket_id = 'support-evidence');

drop policy if exists "Authenticated users can upload support evidence" on storage.objects;
create policy "Authenticated users can upload support evidence"
  on storage.objects for insert
  to authenticated
  with check (bucket_id = 'support-evidence');

-- ---------------------------------------------------------------------------
-- 4. Reservation schedule parser (server-side, Asia/Manila wall clock)
-- ---------------------------------------------------------------------------
create or replace function private.reservation_scheduled_at(
  p_date text,
  p_time text
)
returns timestamptz
language plpgsql
immutable
set search_path = ''
as $$
declare
  v_ts timestamp;
begin
  if p_date is null or p_time is null or btrim(p_date) = '' or btrim(p_time) = '' then
    return null;
  end if;
  begin
    v_ts := (btrim(p_date) || ' ' || btrim(p_time))::timestamp;
  exception when others then
    return null;
  end;
  return v_ts at time zone 'Asia/Manila';
end;
$$;
revoke all on function private.reservation_scheduled_at(text, text)
  from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 5. Merchant reports a reservation no-show (server-gated + opens case)
-- ---------------------------------------------------------------------------
create or replace function public.merchant_report_reservation_no_show(
  p_reservation_id uuid,
  p_details text default '',
  p_reason_category text default 'Customer did not arrive'
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_res public.table_reservations%rowtype;
  v_case public.support_dispute_cases%rowtype;
  v_scheduled timestamptz;
  v_details text := coalesce(nullif(btrim(coalesce(p_details, '')), ''),
    'The customer did not arrive for the confirmed reservation.');
  v_reason text := left(coalesce(nullif(btrim(coalesce(p_reason_category, '')), ''),
    'Customer did not arrive'), 80);
begin
  if v_uid is null then
    raise exception 'Sign in required' using errcode = '42501';
  end if;

  select * into v_res
  from public.table_reservations
  where id = p_reservation_id
  for update;

  if not found then
    raise exception 'Reservation not found.' using errcode = 'P0002';
  end if;

  if not private.has_store_role(
    v_res.store_id, array['owner', 'manager', 'staff']::public.store_role[]
  ) then
    raise exception 'You can only report no-shows for your own store.' using errcode = '42501';
  end if;

  if v_res.status <> 'confirmed' then
    raise exception 'Only a confirmed reservation can be marked as No-Show.'
      using errcode = '22023';
  end if;

  v_scheduled := private.reservation_scheduled_at(v_res.reservation_date, v_res.reservation_time);
  if v_scheduled is null then
    raise exception 'The reservation time cannot be verified. Please report this booking to the Support Team from your profile.'
      using errcode = '22023';
  end if;

  if now() < v_scheduled + interval '15 minutes' then
    raise exception 'You can mark a No-Show 15 minutes after the scheduled reservation time.'
      using errcode = '22023';
  end if;

  if char_length(v_details) < 10 or char_length(v_details) > 1000 then
    raise exception 'Please describe the no-show in at least 10 characters.'
      using errcode = '22023';
  end if;

  update public.table_reservations
  set
    status = 'no_show',
    store_notes = left(
      coalesce(nullif(btrim(store_notes), '') || ' ', '')
        || 'No-show reported by store at '
        || to_char(now() at time zone 'Asia/Manila', 'YYYY-MM-DD HH24:MI')
        || '. ' || v_details,
      1000
    )
  where id = v_res.id
  returning * into v_res;

  insert into public.support_dispute_cases (
    case_type, reservation_id, store_id,
    opened_by, against_user_id, reason_category, details
  )
  values (
    'reservation_no_show', v_res.id, v_res.store_id,
    v_uid, v_res.customer_id, v_reason, v_details
  )
  returning * into v_case;

  insert into public.notifications (user_id, title, message, type)
  values (
    v_res.customer_id,
    'Reservation Marked No-Show',
    format(
      'The store reported that you did not arrive for your reservation %s on %s at %s. The Support Team reviews this report. You can dispute it from your Bookings.',
      v_res.reservation_number, v_res.reservation_date, v_res.reservation_time
    ),
    'reservation'
  );

  perform private.support_notify_admins(
    'New reservation no-show report',
    format(
      'New reservation no-show report (%s) on reservation %s. Support review required.',
      v_reason, v_res.reservation_number
    )
  );

  return jsonb_build_object(
    'reservation', to_jsonb(v_res),
    'case', to_jsonb(v_case)
  );
exception
  when unique_violation then
    raise exception 'A no-show report for this reservation is already open.'
      using errcode = '23505';
end;
$$;
revoke all on function public.merchant_report_reservation_no_show(uuid, text, text)
  from public, anon;
grant execute on function public.merchant_report_reservation_no_show(uuid, text, text)
  to authenticated;

-- ---------------------------------------------------------------------------
-- 6. Customer disputes a reservation no-show report
-- ---------------------------------------------------------------------------
create or replace function public.create_customer_reservation_no_show_dispute(
  p_reservation_id uuid,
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
  v_res public.table_reservations%rowtype;
  v_case public.support_dispute_cases%rowtype;
  v_details text := btrim(coalesce(p_details, ''));
begin
  if v_uid is null then
    raise exception 'Sign in required' using errcode = '42501';
  end if;

  if p_reason not in ('i_was_present', 'wrong_address', 'contacted_rider', 'other') then
    raise exception 'Invalid dispute reason.' using errcode = '22023';
  end if;

  if char_length(v_details) < 10 or char_length(v_details) > 1000 then
    raise exception 'Please describe the dispute in at least 10 characters.'
      using errcode = '22023';
  end if;

  select * into v_res
  from public.table_reservations
  where id = p_reservation_id;

  if not found then
    raise exception 'Reservation not found.' using errcode = 'P0002';
  end if;

  if v_res.customer_id <> v_uid then
    raise exception 'You can only dispute your own reservation.' using errcode = '42501';
  end if;

  if v_res.status <> 'no_show' then
    raise exception 'Only a reservation marked No-Show can be disputed.'
      using errcode = '22023';
  end if;

  insert into public.support_dispute_cases (
    case_type, reservation_id, store_id,
    opened_by, against_user_id, reason_category, details
  )
  values (
    'reservation_no_show', v_res.id, v_res.store_id,
    v_uid, null, p_reason, v_details
  )
  returning * into v_case;

  perform private.support_notify_store_members(
    v_res.store_id,
    'Customer disputes a no-show report',
    format(
      'The customer disputes the no-show report on reservation %s. The Support Team will review both accounts.',
      v_res.reservation_number
    )
  );

  perform private.support_notify_admins(
    'New reservation no-show dispute',
    format(
      'Customer disputes reservation no-show (%s) on reservation %s. Support review required.',
      p_reason, v_res.reservation_number
    )
  );

  return to_jsonb(v_case);
exception
  when unique_violation then
    raise exception 'You already have an open dispute for this reservation.'
      using errcode = '23505';
end;
$$;
revoke all on function public.create_customer_reservation_no_show_dispute(uuid, text, text)
  from public, anon;
grant execute on function public.create_customer_reservation_no_show_dispute(uuid, text, text)
  to authenticated;

-- ---------------------------------------------------------------------------
-- 7. Profile Contact Support intake (bug / order case / reservation case)
-- ---------------------------------------------------------------------------
create or replace function public.create_contact_support_case(
  p_intake_type text,
  p_case_type text default null,
  p_order_number text default null,
  p_reservation_number text default null,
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
  v_case public.support_dispute_cases%rowtype;
  v_order public.orders%rowtype;
  v_res public.table_reservations%rowtype;
  v_case_type text;
  v_reason text := btrim(coalesce(p_reason_category, ''));
  v_details text := btrim(coalesce(p_details, ''));
  v_order_id uuid := null;
  v_reservation_id uuid := null;
  v_store_id uuid := p_store_id;
  v_against uuid := null;
begin
  if v_uid is null then
    raise exception 'Sign in required' using errcode = '42501';
  end if;

  if p_intake_type not in ('bug_report', 'order_case', 'reservation_case') then
    raise exception 'Invalid inquiry type.' using errcode = '22023';
  end if;

  if char_length(v_reason) = 0 or char_length(v_reason) > 80 then
    raise exception 'Please choose a category.' using errcode = '22023';
  end if;

  if char_length(v_details) < 10 or char_length(v_details) > 1000 then
    raise exception 'Please describe the issue in at least 10 characters.'
      using errcode = '22023';
  end if;

  if p_intake_type = 'bug_report' then
    v_case_type := 'other';
    v_reason := left('Bug Report: ' || v_reason, 80);
    if v_store_id is not null
       and not private.has_store_role(
         v_store_id, array['owner', 'manager', 'staff']::public.store_role[]
       ) then
      raise exception 'You can only attach your own store to a bug report.'
        using errcode = '42501';
    end if;

  elsif p_intake_type = 'order_case' then
    if coalesce(btrim(p_order_number), '') = '' then
      raise exception 'Please enter the order number.' using errcode = '22023';
    end if;

    select * into v_order
    from public.orders
    where order_number = upper(btrim(p_order_number));

    if not found then
      raise exception 'Order not found. Please check the order number.'
        using errcode = 'P0002';
    end if;

    if v_order.customer_id <> v_uid
       and coalesce(v_order.rider_id, '00000000-0000-0000-0000-000000000000'::uuid) <> v_uid
       and not private.has_store_role(
         v_order.store_id, array['owner', 'manager', 'staff']::public.store_role[]
       ) then
      raise exception 'You can only report on an order you are part of.'
        using errcode = '42501';
    end if;

    v_case_type := coalesce(nullif(p_case_type, ''), 'other');
    if v_case_type not in ('rider_conduct', 'store_conduct', 'delivery_issue', 'other') then
      raise exception 'Invalid order case type.' using errcode = '22023';
    end if;

    v_order_id := v_order.id;
    v_store_id := v_order.store_id;
    if v_case_type in ('rider_conduct', 'delivery_issue') then
      v_against := v_order.rider_id;
    end if;

  else -- reservation_case
    if coalesce(btrim(p_reservation_number), '') = '' then
      raise exception 'Please enter the reservation number.' using errcode = '22023';
    end if;

    select * into v_res
    from public.table_reservations
    where reservation_number = upper(btrim(p_reservation_number));

    if not found then
      raise exception 'Reservation not found. Please check the reservation number.'
        using errcode = 'P0002';
    end if;

    if v_res.customer_id <> v_uid
       and not private.has_store_role(
         v_res.store_id, array['owner', 'manager', 'staff']::public.store_role[]
       ) then
      raise exception 'You can only report on a reservation you are part of.'
        using errcode = '42501';
    end if;

    v_case_type := 'reservation_issue';
    v_reservation_id := v_res.id;
    v_store_id := v_res.store_id;
    if v_res.customer_id <> v_uid then
      v_against := v_res.customer_id;
    end if;
  end if;

  insert into public.support_dispute_cases (
    case_type, order_id, reservation_id, store_id,
    opened_by, against_user_id, reason_category, details, evidence_url
  )
  values (
    v_case_type, v_order_id, v_reservation_id, v_store_id,
    v_uid, v_against, v_reason, v_details,
    nullif(btrim(coalesce(p_evidence_url, '')), '')
  )
  returning * into v_case;

  perform private.support_notify_admins(
    'New Support report',
    format(
      'New %s report (%s). Support review required.',
      v_case_type, v_reason
    )
  );

  return to_jsonb(v_case);
exception
  when unique_violation then
    raise exception 'You already have an open case for this item.'
      using errcode = '23505';
end;
$$;
revoke all on function public.create_contact_support_case(text, text, text, text, uuid, text, text, text)
  from public, anon;
grant execute on function public.create_contact_support_case(text, text, text, text, uuid, text, text, text)
  to authenticated;

-- ---------------------------------------------------------------------------
-- 8. Lazy overdue warnings: notify a user once per week per case that is
--    filed against them and still open after 7 days. No cron required;
--    callers invoke this on profile load with their own scoped client.
-- ---------------------------------------------------------------------------
create or replace function public.warn_overdue_support_cases()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_case record;
  v_inserted integer := 0;
begin
  if v_uid is null then
    return 0;
  end if;

  for v_case in
    select id, case_type
    from public.support_dispute_cases
    where against_user_id = v_uid
      and status in ('open', 'under_review')
      and created_at < now() - interval '7 days'
  loop
    if not exists (
      select 1
      from public.notifications n
      where n.user_id = v_uid
        and n.title = 'Support case still open'
        and n.message like '%' || upper(left(v_case.id::text, 8)) || '%'
        and n.created_at > now() - interval '7 days'
    ) then
      insert into public.notifications (user_id, title, message, type)
      values (
        v_uid,
        'Support case still open',
        format(
          'A report about you (%s) is still under Support review. Case #%s. The Support Team will notify you of the outcome.',
          v_case.case_type, upper(left(v_case.id::text, 8))
        ),
        'system'
      );
      v_inserted := v_inserted + 1;
    end if;
  end loop;

  return v_inserted;
end;
$$;
revoke all on function public.warn_overdue_support_cases()
  from public, anon;
grant execute on function public.warn_overdue_support_cases()
  to authenticated;

-- ---------------------------------------------------------------------------
-- 9. Fault domain wiring: reservation cases record 'reservations' faults;
--    admin_record_fault accepts the new domain.
-- ---------------------------------------------------------------------------
create or replace function public.admin_record_fault(
  p_user_id uuid,
  p_domain text,
  p_severity text,
  p_linked_type text,
  p_linked_id uuid,
  p_summary text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_fault_id uuid;
begin
  if private.has_platform_role('admin') is not true then
    raise exception 'Only system admins can record faults' using errcode = '42501';
  end if;

  if p_domain not in (
    'no_show_compensation', 'remittance', 'community', 'cod_account',
    'rider_ops', 'merchant_ops', 'reservations'
  ) then
    raise exception 'Invalid fault domain.' using errcode = '22023';
  end if;

  if p_severity not in ('minor', 'major') then
    raise exception 'Invalid fault severity.' using errcode = '22023';
  end if;

  if char_length(btrim(coalesce(p_summary, ''))) < 10 then
    raise exception 'A ruling summary of at least 10 characters is required.' using errcode = '22023';
  end if;

  v_fault_id := private.record_account_fault(
    p_user_id, p_domain, p_severity, p_linked_type, p_linked_id,
    btrim(p_summary), auth.uid()
  );

  return jsonb_build_object('success', true, 'fault_id', v_fault_id);
end;
$$;
revoke all on function public.admin_record_fault(uuid, text, text, text, uuid, text)
  from public, anon, authenticated;
grant execute on function public.admin_record_fault(uuid, text, text, text, uuid, text)
  to authenticated;

create or replace function public.admin_resolve_support_case(
  p_case_id uuid,
  p_reported_finding text,
  p_reporter_finding text,
  p_reported_fault_severity text default null,
  p_reporter_fault_severity text default null,
  p_reverse_strike boolean default false,
  p_note text default ''
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_case public.support_dispute_cases%rowtype;
  v_domain text;
  v_reported_sev text := p_reported_fault_severity;
  v_customer_id uuid;
  v_owner_id uuid;
begin
  if private.has_platform_role('admin') is not true then
    raise exception 'Only system admins can resolve Support cases' using errcode = '42501';
  end if;

  if p_reported_finding not in ('no_violation', 'minor', 'major') then
    raise exception 'Invalid reported-party finding.' using errcode = '22023';
  end if;

  if p_reporter_finding not in ('valid', 'unfounded_good_faith', 'proven_false') then
    raise exception 'Invalid reporter finding.' using errcode = '22023';
  end if;

  if char_length(btrim(coalesce(p_note, ''))) < 10 then
    raise exception 'A decision note of at least 10 characters is required.' using errcode = '22023';
  end if;

  if p_reported_finding = 'no_violation' and v_reported_sev is not null then
    raise exception 'A no-violation finding cannot carry a fault.' using errcode = '22023';
  end if;

  if v_reported_sev is null and p_reported_finding <> 'no_violation' then
    v_reported_sev := p_reported_finding;
  end if;

  if v_reported_sev is not null and v_reported_sev not in ('minor', 'major') then
    raise exception 'Invalid reported-party fault severity.' using errcode = '22023';
  end if;

  if p_reporter_finding <> 'proven_false' and p_reporter_fault_severity is not null then
    raise exception 'A reporter fault requires a proven-false finding.' using errcode = '22023';
  end if;

  if p_reporter_fault_severity is not null
     and p_reporter_fault_severity not in ('minor', 'major') then
    raise exception 'Invalid reporter fault severity.' using errcode = '22023';
  end if;

  select * into v_case
  from public.support_dispute_cases
  where id = p_case_id
  for update;

  if not found then
    raise exception 'Support case not found.' using errcode = 'P0002';
  end if;

  if v_case.status = 'resolved' then
    raise exception 'This Support case was already resolved.' using errcode = '22023';
  end if;

  v_domain := case v_case.case_type
    when 'no_show_report' then 'no_show_compensation'
    when 'no_show_compensation' then 'no_show_compensation'
    when 'remittance' then 'remittance'
    when 'community' then 'community'
    when 'cod_reinstatement' then 'cod_account'
    when 'store_conduct' then 'merchant_ops'
    when 'reservation_no_show' then 'reservations'
    when 'reservation_issue' then 'reservations'
    else 'rider_ops'
  end;

  if v_reported_sev is not null then
    if v_case.against_user_id is not null then
      perform private.record_account_fault(
        v_case.against_user_id, v_domain, v_reported_sev,
        'support_case', v_case.id,
        format('Support case %s: reported party fault (%s). %s',
          v_case.case_type, v_reported_sev, btrim(p_note)),
        v_uid
      );
    elsif v_case.store_id is not null then
      for v_owner_id in
        select m.user_id
        from public.store_memberships m
        where m.store_id = v_case.store_id
          and m.is_active
          and (
            m.role = 'owner'
            or (
              m.role = 'manager'
              and not exists (
                select 1 from public.store_memberships o
                where o.store_id = v_case.store_id and o.is_active and o.role = 'owner'
              )
            )
          )
      loop
        perform private.record_account_fault(
          v_owner_id, v_domain, v_reported_sev,
          'support_case', v_case.id,
          format('Support case %s: store fault (%s). %s',
            v_case.case_type, v_reported_sev, btrim(p_note)),
          v_uid
        );
      end loop;
    end if;
  end if;

  if p_reporter_fault_severity is not null then
    perform private.record_account_fault(
      v_case.opened_by, v_domain, p_reporter_fault_severity,
      'support_case', v_case.id,
      format('Support case %s: proven-false report fault. %s',
        v_case.case_type, btrim(p_note)),
      v_uid
    );
  end if;

  if p_reverse_strike then
    if v_case.case_type <> 'no_show_report' then
      raise exception 'Strike reversal is only available on no-show report cases.'
        using errcode = '22023';
    end if;

    select customer_id into v_customer_id
    from public.orders
    where id = v_case.order_id;

    v_customer_id := coalesce(v_customer_id, v_case.opened_by);

    perform public.admin_decrement_cod_strike(v_customer_id);
  end if;

  update public.support_dispute_cases
  set
    status = 'resolved',
    reported_finding = p_reported_finding,
    reporter_finding = p_reporter_finding,
    resolution_summary = btrim(p_note),
    resolved_by = v_uid,
    resolved_at = now()
  where id = p_case_id;

  insert into public.notifications (user_id, title, message, type)
  values (
    v_case.opened_by,
    'Support case resolved',
    format('Your Support report (%s) was reviewed. Outcome for your report: %s. %s',
      v_case.case_type, p_reporter_finding, btrim(p_note)),
    'system'
  );

  if v_case.against_user_id is not null then
    insert into public.notifications (user_id, title, message, type)
    values (
      v_case.against_user_id,
      'Support case resolved',
      format('A Support report about you (%s) was reviewed. Outcome: %s. %s',
        v_case.case_type, p_reported_finding, btrim(p_note)),
      'system'
    );
  elsif v_case.store_id is not null then
    perform private.support_notify_store_members(
      v_case.store_id,
      'Support case resolved',
      format('A Support report about your store (%s) was reviewed. Outcome: %s. %s',
        v_case.case_type, p_reported_finding, btrim(p_note))
    );
  end if;

  return jsonb_build_object('success', true, 'case_id', p_case_id);
end;
$$;
revoke all on function public.admin_resolve_support_case(uuid, text, text, text, text, boolean, text)
  from public, anon, authenticated;
grant execute on function public.admin_resolve_support_case(uuid, text, text, text, text, boolean, text)
  to authenticated;

-- ---------------------------------------------------------------------------
-- 10. Support queue: include reservation context for the new case types
-- ---------------------------------------------------------------------------
create or replace function public.admin_get_support_queue(p_limit integer default 100)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_result jsonb;
begin
  if private.has_platform_role('admin') is not true then
    raise exception 'Only system admins can list Support cases' using errcode = '42501';
  end if;

  select coalesce(jsonb_agg(to_jsonb(q) order by q.created_at), '[]'::jsonb)
  into v_result
  from (
    select
      c.id,
      c.case_type,
      c.order_id,
      o.order_number,
      c.reservation_id,
      r.reservation_number,
      r.reservation_date,
      r.reservation_time,
      r.party_size,
      r.status as reservation_status,
      c.compensation_id,
      comp.status as compensation_status,
      comp.amount_centavos,
      c.store_id,
      s.name as store_name,
      c.opened_by,
      po.display_name as opened_by_name,
      c.against_user_id,
      pa.display_name as against_user_name,
      c.reason_category,
      c.details,
      c.evidence_url,
      c.status,
      c.created_at
    from public.support_dispute_cases c
    left join public.orders o on o.id = c.order_id
    left join public.table_reservations r on r.id = c.reservation_id
    left join public.rider_no_show_compensations comp on comp.id = c.compensation_id
    left join public.stores s on s.id = c.store_id
    join public.profiles po on po.id = c.opened_by
    left join public.profiles pa on pa.id = c.against_user_id
    where c.status in ('open', 'under_review')
    order by c.created_at asc
    limit least(greatest(coalesce(p_limit, 100), 1), 200)
  ) q;

  return v_result;
end;
$$;
revoke all on function public.admin_get_support_queue(integer) from public, anon, authenticated;
grant execute on function public.admin_get_support_queue(integer) to authenticated;

commit;
