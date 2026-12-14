-- Migration: 20261213000300_admin_support_rpcs.sql
-- Purpose: System Admin (Support Team) ruling RPCs, fault ledger admin,
--          queues, and Account 360 snapshot (Phase 1, database only).
-- Bilateral rulings are atomic: outcome + 0..2 faults + optional COD
-- strike reversal + notifications + case resolution in one transaction.

begin;

-- ---------------------------------------------------------------------------
-- Internal fault writer (no auth check of its own; only called by the
-- admin RPCs below, all of which recheck the admin role first)
-- ---------------------------------------------------------------------------
create or replace function private.record_account_fault(
  p_user_id uuid,
  p_domain text,
  p_severity text,
  p_linked_type text,
  p_linked_id uuid,
  p_summary text,
  p_decided_by uuid
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_fault_id uuid;
  v_minor_90d integer;
  v_review_status text;
begin
  insert into public.account_faults (
    user_id, domain, severity, linked_type, linked_id,
    ruling_summary, decided_by, review_status
  )
  values (
    p_user_id, p_domain, p_severity, p_linked_type, p_linked_id,
    p_summary, p_decided_by,
    case when p_severity = 'major' then 'pending_review' else 'no_review_required' end
  )
  returning id into v_fault_id;

  if p_severity = 'minor' then
    select count(*) into v_minor_90d
    from public.account_faults
    where user_id = p_user_id
      and severity = 'minor'
      and cleared_at is null
      and created_at > now() - interval '90 days';

    if v_minor_90d >= 3 then
      update public.account_faults
      set review_status = 'pending_review'
      where id = v_fault_id;
    end if;
  end if;

  select review_status into v_review_status
  from public.account_faults
  where id = v_fault_id;

  insert into public.notifications (user_id, title, message, type)
  values (
    p_user_id,
    case when v_review_status = 'pending_review'
      then 'Support suspension review opened'
      else 'Support warning recorded'
    end,
    case when v_review_status = 'pending_review'
      then 'The Support Team recorded a fault on your account and opened a review. An admin will decide the outcome; nothing is suspended automatically.'
      else 'The Support Team recorded a minor fault on your account. Please review your recent activity.'
    end,
    'system'
  );

  return v_fault_id;
end;
$$;
revoke all on function private.record_account_fault(uuid, text, text, text, uuid, text, uuid)
  from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Admin reverses ONE customer COD strike (proven-fake no-show ruling).
-- Decrements by 1, never below 0. Below 2 strikes COD is restored.
-- ---------------------------------------------------------------------------
create or replace function public.admin_decrement_cod_strike(p_customer_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_strikes integer;
  v_eligible boolean;
  v_until timestamptz;
begin
  if private.has_platform_role('admin') is not true then
    raise exception 'Only system admins can reverse COD strikes' using errcode = '42501';
  end if;

  update public.profiles
  set
    cod_strikes = greatest(cod_strikes - 1, 0),
    cod_eligible = case when greatest(cod_strikes - 1, 0) < 2 then true else cod_eligible end,
    cod_suspended_until = case
      when greatest(cod_strikes - 1, 0) < 2 then null
      else cod_suspended_until
    end,
    updated_at = now()
  where id = p_customer_id
  returning cod_strikes, cod_eligible, cod_suspended_until
    into v_strikes, v_eligible, v_until;

  if v_strikes is null then
    raise exception 'Customer profile not found.' using errcode = 'P0002';
  end if;

  insert into public.notifications (user_id, title, message, type)
  values (
    p_customer_id,
    'No-show strike reversed',
    'The Support Team reviewed a delivery no-show report and reversed one strike on your account.'
      || case when v_eligible then ' Your COD delivery access is active again.' else '' end,
    'system'
  );

  return jsonb_build_object(
    'customer_id', p_customer_id,
    'cod_strikes', v_strikes,
    'cod_eligible', v_eligible,
    'cod_suspended_until', v_until
  );
end;
$$;
revoke all on function public.admin_decrement_cod_strike(uuid) from public, anon, authenticated;
grant execute on function public.admin_decrement_cod_strike(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- Admin records a fault directly (from a ruling elsewhere)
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

  if p_domain not in ('no_show_compensation', 'remittance', 'community', 'cod_account', 'rider_ops', 'merchant_ops') then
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

-- ---------------------------------------------------------------------------
-- Admin clears a fault (appeal). History is retained via cleared_* fields.
-- ---------------------------------------------------------------------------
create or replace function public.admin_clear_fault(
  p_fault_id uuid,
  p_note text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user_id uuid;
begin
  if private.has_platform_role('admin') is not true then
    raise exception 'Only system admins can clear faults' using errcode = '42501';
  end if;

  if char_length(btrim(coalesce(p_note, ''))) < 10 then
    raise exception 'A clear note of at least 10 characters is required.' using errcode = '22023';
  end if;

  update public.account_faults
  set
    cleared_at = now(),
    cleared_by = auth.uid(),
    clear_note = btrim(p_note),
    review_status = case when review_status = 'pending_review' then 'reviewed' else review_status end,
    review_action = case when review_status = 'pending_review' then 'no_action' else review_action end,
    reviewed_by = case when review_status = 'pending_review' then auth.uid() else reviewed_by end,
    reviewed_at = case when review_status = 'pending_review' then now() else reviewed_at end,
    review_note = case when review_status = 'pending_review'
      then coalesce(review_note, btrim(p_note)) else review_note end
  where id = p_fault_id
  returning user_id into v_user_id;

  if v_user_id is null then
    raise exception 'Fault not found.' using errcode = 'P0002';
  end if;

  insert into public.notifications (user_id, title, message, type)
  values (
    v_user_id,
    'Support fault cleared',
    'The Support Team cleared a fault on your account after review.',
    'system'
  );

  return jsonb_build_object('success', true, 'fault_id', p_fault_id);
end;
$$;
revoke all on function public.admin_clear_fault(uuid, text) from public, anon, authenticated;
grant execute on function public.admin_clear_fault(uuid, text) to authenticated;

-- ---------------------------------------------------------------------------
-- Admin completes a suspension review. Records the decision only; the
-- restriction/suspension itself is executed with the existing admin tools
-- (platform role removal, membership deactivation, account suspension).
-- ---------------------------------------------------------------------------
create or replace function public.admin_complete_suspension_review(
  p_fault_id uuid,
  p_action text,
  p_note text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user_id uuid;
  v_status text;
begin
  if private.has_platform_role('admin') is not true then
    raise exception 'Only system admins can complete suspension reviews' using errcode = '42501';
  end if;

  if p_action not in ('warned', 'restricted', 'suspended', 'no_action') then
    raise exception 'Invalid review action.' using errcode = '22023';
  end if;

  if char_length(btrim(coalesce(p_note, ''))) < 10 then
    raise exception 'A review note of at least 10 characters is required.' using errcode = '22023';
  end if;

  select user_id, review_status into v_user_id, v_status
  from public.account_faults
  where id = p_fault_id
  for update;

  if v_user_id is null then
    raise exception 'Fault not found.' using errcode = 'P0002';
  end if;

  if v_status <> 'pending_review' then
    raise exception 'This fault is not awaiting a suspension review.' using errcode = '22023';
  end if;

  update public.account_faults
  set
    review_status = 'reviewed',
    review_action = p_action,
    reviewed_by = auth.uid(),
    reviewed_at = now(),
    review_note = btrim(p_note)
  where id = p_fault_id;

  insert into public.notifications (user_id, title, message, type)
  values (
    v_user_id,
    'Support suspension review outcome',
    format(
      'The Support Team completed a review of your account. Outcome: %s. %s',
      p_action,
      btrim(p_note)
    ),
    'system'
  );

  return jsonb_build_object('success', true, 'fault_id', p_fault_id, 'review_action', p_action);
end;
$$;
revoke all on function public.admin_complete_suspension_review(uuid, text, text)
  from public, anon, authenticated;
grant execute on function public.admin_complete_suspension_review(uuid, text, text)
  to authenticated;

-- ---------------------------------------------------------------------------
-- Generic bilateral case resolution.
-- reported finding: no_violation | minor | major (fault severity mirrors
--   the finding; pass p_reported_fault_severity to override explicitly).
-- reporter finding: valid | unfounded_good_faith | proven_false
--   (reporter fault only when proven_false).
-- ---------------------------------------------------------------------------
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
    else 'rider_ops'
  end;

  -- Fault the reported party (user, or store owners for store cases).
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

  -- Fault the reporter only for a proven-false report.
  if p_reporter_fault_severity is not null then
    perform private.record_account_fault(
      v_case.opened_by, v_domain, p_reporter_fault_severity,
      'support_case', v_case.id,
      format('Support case %s: proven-false report fault. %s',
        v_case.case_type, btrim(p_note)),
      v_uid
    );
  end if;

  -- Optional COD strike reversal (no-show cases only).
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

  -- Private outcomes: each party hears only their own result.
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
-- No-show compensation dispute resolution (money: all-or-nothing).
-- p_reverse_strike is explicit: set it only when the underlying no-show
-- itself was proven fake (denial for invalid return proof alone does not
-- imply the customer was present).
-- ---------------------------------------------------------------------------
create or replace function public.admin_resolve_no_show_dispute(
  p_comp_id uuid,
  p_decision text,
  p_fault_severity text default null,
  p_reporter_finding text default 'valid',
  p_reporter_fault_severity text default null,
  p_note text default '',
  p_reverse_strike boolean default false
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_comp public.rider_no_show_compensations%rowtype;
  v_case public.support_dispute_cases%rowtype;
  v_reporter uuid;
  v_reported_user uuid;
  v_reported_finding text;
  v_owner_id uuid;
begin
  if private.has_platform_role('admin') is not true then
    raise exception 'Only system admins can resolve no-show disputes' using errcode = '42501';
  end if;

  if p_decision not in ('pay_rider', 'deny', 'inconclusive_pay') then
    raise exception 'Invalid decision.' using errcode = '22023';
  end if;

  if p_reporter_finding not in ('valid', 'unfounded_good_faith', 'proven_false') then
    raise exception 'Invalid reporter finding.' using errcode = '22023';
  end if;

  if char_length(btrim(coalesce(p_note, ''))) < 10 then
    raise exception 'A decision note of at least 10 characters is required.' using errcode = '22023';
  end if;

  if p_fault_severity is not null and p_fault_severity not in ('minor', 'major') then
    raise exception 'Invalid fault severity.' using errcode = '22023';
  end if;

  if p_reporter_finding <> 'proven_false' and p_reporter_fault_severity is not null then
    raise exception 'A reporter fault requires a proven-false finding.' using errcode = '22023';
  end if;

  select * into v_comp
  from public.rider_no_show_compensations
  where id = p_comp_id
  for update;

  if not found then
    raise exception 'Compensation record not found.' using errcode = 'P0002';
  end if;

  if v_comp.status <> 'disputed' then
    raise exception 'Only disputed compensations can be ruled this way.' using errcode = '22023';
  end if;

  select * into v_case
  from public.support_dispute_cases
  where compensation_id = p_comp_id
    and case_type = 'no_show_compensation'
    and status in ('open', 'under_review')
  order by created_at asc
  limit 1;

  v_reporter := coalesce(v_case.opened_by, v_comp.disputed_by);

  -- Reported party: the OTHER side of the dispute.
  if v_reporter = v_comp.rider_id then
    v_reported_user := coalesce(v_comp.merchant_confirmed_by, v_case.against_user_id);
  else
    v_reported_user := v_comp.rider_id;
  end if;

  v_reported_finding := case
    when p_fault_severity is null then 'no_violation'
    else p_fault_severity
  end;

  if p_fault_severity is not null then
    if v_reported_user is not null then
      perform private.record_account_fault(
        v_reported_user, 'no_show_compensation', p_fault_severity,
        'no_show_compensation', v_comp.id,
        format('No-show dispute (%s): fault (%s). %s',
          p_decision, p_fault_severity, btrim(p_note)),
        v_uid
      );
    else
      for v_owner_id in
        select m.user_id
        from public.store_memberships m
        where m.store_id = v_comp.store_id and m.is_active and m.role = 'owner'
      loop
        perform private.record_account_fault(
          v_owner_id, 'no_show_compensation', p_fault_severity,
          'no_show_compensation', v_comp.id,
          format('No-show dispute (%s): store fault (%s). %s',
            p_decision, p_fault_severity, btrim(p_note)),
          v_uid
        );
      end loop;
    end if;
  end if;

  if p_reporter_fault_severity is not null and v_reporter is not null then
    perform private.record_account_fault(
      v_reporter, 'no_show_compensation', p_reporter_fault_severity,
      'no_show_compensation', v_comp.id,
      format('No-show dispute (%s): proven-false dispute fault. %s',
        p_decision, btrim(p_note)),
      v_uid
    );
  end if;

  update public.rider_no_show_compensations
  set
    status = case when p_decision = 'deny' then 'denied' else 'payable' end,
    admin_decision = p_decision,
    reporter_finding = p_reporter_finding,
    decided_by = v_uid,
    decided_at = now(),
    decision_note = btrim(p_note),
    payable_created_at = case when p_decision = 'deny' then payable_created_at else now() end,
    expires_at = case when p_decision = 'deny' then expires_at else now() + interval '30 days' end
  where id = p_comp_id;

  if found and v_case.id is not null then
    update public.support_dispute_cases
    set
      status = 'resolved',
      reported_finding = v_reported_finding,
      reporter_finding = p_reporter_finding,
      resolution_summary = btrim(p_note),
      resolved_by = v_uid,
      resolved_at = now()
    where id = v_case.id;
  end if;

  if p_reverse_strike then
    perform public.admin_decrement_cod_strike(v_comp.customer_id);
  end if;

  insert into public.notifications (user_id, title, message, type)
  values (
    v_comp.rider_id,
    case p_decision
      when 'pay_rider' then 'No-show trip fee approved'
      when 'deny' then 'No-show trip fee denied'
      else 'No-show trip fee approved (inconclusive review)'
    end,
    format(
      'The Support Team ruled on the disputed no-show trip fee. %s',
      btrim(p_note)
    ),
    'system'
  );

  perform private.support_notify_store_members(
    v_comp.store_id,
    'No-show trip fee dispute ruled',
    format('The Support Team ruled on a disputed no-show trip fee: %s. %s',
      p_decision, btrim(p_note))
  );

  return jsonb_build_object(
    'success', true,
    'compensation_id', p_comp_id,
    'decision', p_decision
  );
end;
$$;
revoke all on function public.admin_resolve_no_show_dispute(uuid, text, text, text, text, text, boolean)
  from public, anon, authenticated;
grant execute on function public.admin_resolve_no_show_dispute(uuid, text, text, text, text, text, boolean)
  to authenticated;

-- ---------------------------------------------------------------------------
-- Support queue (oldest open first) with both parties + order/comp context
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

create or replace function public.admin_get_no_show_review_queue(p_limit integer default 100)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_result jsonb;
begin
  if private.has_platform_role('admin') is not true then
    raise exception 'Only system admins can list no-show reviews' using errcode = '42501';
  end if;

  select coalesce(jsonb_agg(to_jsonb(q) order by q.created_at), '[]'::jsonb)
  into v_result
  from (
    select
      c.id,
      c.case_type,
      c.order_id,
      o.order_number,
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
    left join public.rider_no_show_compensations comp on comp.id = c.compensation_id
    left join public.stores s on s.id = c.store_id
    join public.profiles po on po.id = c.opened_by
    left join public.profiles pa on pa.id = c.against_user_id
    where c.status in ('open', 'under_review')
      and c.case_type in ('no_show_report', 'no_show_compensation')
    order by c.created_at asc
    limit least(greatest(coalesce(p_limit, 100), 1), 200)
  ) q;

  return v_result;
end;
$$;
revoke all on function public.admin_get_no_show_review_queue(integer) from public, anon, authenticated;
grant execute on function public.admin_get_no_show_review_queue(integer) to authenticated;

-- ---------------------------------------------------------------------------
-- Suspension review queue
-- ---------------------------------------------------------------------------
create or replace function public.admin_get_suspension_review_queue()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_result jsonb;
begin
  if private.has_platform_role('admin') is not true then
    raise exception 'Only system admins can list suspension reviews' using errcode = '42501';
  end if;

  select coalesce(jsonb_agg(to_jsonb(q) order by q.created_at), '[]'::jsonb)
  into v_result
  from (
    select
      f.id,
      f.user_id,
      p.display_name,
      p.contact_phone,
      p.account_status,
      f.domain,
      f.severity,
      f.linked_type,
      f.linked_id,
      f.ruling_summary,
      f.created_at
    from public.account_faults f
    join public.profiles p on p.id = f.user_id
    where f.review_status = 'pending_review'
      and f.cleared_at is null
    order by f.created_at asc
    limit 100
  ) q;

  return v_result;
end;
$$;
revoke all on function public.admin_get_suspension_review_queue() from public, anon, authenticated;
grant execute on function public.admin_get_suspension_review_queue() to authenticated;

-- ---------------------------------------------------------------------------
-- Account 360: one admin-only snapshot (identity/roles, Ledger A COD
-- standing, Ledger B faults, open cases, per-role track record).
-- ---------------------------------------------------------------------------
create or replace function public.admin_get_account360(p_user_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_result jsonb;
begin
  if private.has_platform_role('admin') is not true then
    raise exception 'Only system admins can view Account 360' using errcode = '42501';
  end if;

  if not exists (select 1 from public.profiles where id = p_user_id) then
    raise exception 'Account not found.' using errcode = 'P0002';
  end if;

  select jsonb_build_object(
    'profile', (
      select to_jsonb(p)
      from (
        select id, display_name, contact_phone, account_status,
               cod_strikes, cod_eligible, cod_suspended_until, created_at
        from public.profiles
        where id = p_user_id
      ) p
    ),
    'platform_roles', coalesce((
      select jsonb_agg(pr.role)
      from private.platform_roles pr
      where pr.user_id = p_user_id
    ), '[]'::jsonb),
    'store_memberships', coalesce((
      select jsonb_agg(to_jsonb(m))
      from (
        select sm.store_id, s.name as store_name, sm.role, sm.is_active
        from public.store_memberships sm
        join public.stores s on s.id = sm.store_id
        where sm.user_id = p_user_id
      ) m
    ), '[]'::jsonb),
    'faults', coalesce((
      select jsonb_agg(to_jsonb(f) order by f.created_at desc)
      from (
        select id, domain, severity, linked_type, linked_id, ruling_summary,
               review_status, review_action, cleared_at, created_at
        from public.account_faults
        where user_id = p_user_id
        order by created_at desc
        limit 50
      ) f
    ), '[]'::jsonb),
    'fault_counts', (
      select to_jsonb(cnt)
      from (
        select
          count(*) filter (where severity = 'minor' and cleared_at is null
            and created_at > now() - interval '90 days') as minor_90d,
          count(*) filter (where severity = 'major' and cleared_at is null) as major_total,
          count(*) filter (where review_status = 'pending_review'
            and cleared_at is null) as pending_review
        from public.account_faults
        where user_id = p_user_id
      ) cnt
    ),
    'open_cases', coalesce((
      select jsonb_agg(to_jsonb(c) order by c.created_at desc)
      from (
        select id, case_type, order_id, compensation_id, store_id,
               opened_by, against_user_id, reason_category, status, created_at
        from public.support_dispute_cases
        where status in ('open', 'under_review')
          and (opened_by = p_user_id or against_user_id = p_user_id)
        order by created_at desc
        limit 50
      ) c
    ), '[]'::jsonb),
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
        where opened_by = p_user_id and status = 'resolved'
      ) pat
    ),
    'recent_orders', coalesce((
      select jsonb_agg(to_jsonb(o) order by o.created_at desc)
      from (
        select id, order_number, status, fulfillment_type, store_id,
               rider_id, customer_id, total_centavos, created_at
        from public.orders
        where customer_id = p_user_id or rider_id = p_user_id
        order by created_at desc
        limit 20
      ) o
    ), '[]'::jsonb),
    'rider_stats', (
      select to_jsonb(rs)
      from (
        select
          (select count(*) from public.rider_no_show_compensations
           where rider_id = p_user_id) as no_show_compensations,
          (select count(*) from public.rider_no_show_compensations
           where rider_id = p_user_id and status = 'disputed') as disputed_compensations,
          (select count(*) from public.orders
           where rider_id = p_user_id and status = 'delivered') as delivered_orders
      ) rs
    ),
    'merchant_stats', (
      select to_jsonb(ms)
      from (
        select
          (select count(*) from public.rider_no_show_compensations c
           join public.store_memberships sm
             on sm.store_id = c.store_id and sm.is_active
           where sm.user_id = p_user_id) as store_no_show_compensations,
          (select count(*) from public.rider_no_show_compensations c
           join public.store_memberships sm
             on sm.store_id = c.store_id and sm.is_active
           where sm.user_id = p_user_id
             and c.status = 'pending_merchant_confirmation') as pending_returns
      ) ms
    )
  )
  into v_result;

  return v_result;
end;
$$;
revoke all on function public.admin_get_account360(uuid) from public, anon, authenticated;
grant execute on function public.admin_get_account360(uuid) to authenticated;

commit;
