-- Migration: 20261213000500_auto_confirm_next_opening.sql
-- Purpose: Phase 7 refinement — auto-confirm deadline is 24h after the
-- store's NEXT OPENING strictly after the rider return check-in (was:
-- flat 24h after return). Mirrors
-- computeNoShowAutoConfirmDeadline/parseStoreOpenMinutes in
-- lib/no-show-compensation-policy.ts — keep both in sync.
-- Additive/replacement only: one private helper + evaluate_payables
-- re-created with the refined predicate. No schema changes.

begin;

create or replace function private.store_auto_confirm_deadline(
  p_store_id uuid,
  p_returned_at timestamptz
)
returns timestamptz
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_hours text;
  v_match text[];
  v_start_token text;
  v_end_token text;
  v_tok text;
  v_parts text[];
  v_hour integer;
  v_minute integer;
  v_period text;
  v_end_period text;
  v_hour24 integer;
  v_local timestamp;
  v_open_today timestamptz;
  v_next_opening timestamptz;
begin
  if p_returned_at is null then
    return p_returned_at + interval '24 hours';
  end if;

  select operating_hours into v_hours
  from public.stores
  where id = p_store_id;

  if v_hours is null or btrim(v_hours) = '' or v_hours ~* '24\s*hours?' then
    return p_returned_at + interval '24 hours';
  end if;

  v_match := regexp_match(
    v_hours,
    '(\d{1,2}(?::\d{2})?\s*(?:am|pm)?)\s*(?:[-–—]|\bto\b)\s*(\d{1,2}(?::\d{2})?\s*(?:am|pm)?)',
    'i'
  );

  if v_match is null then
    return p_returned_at + interval '24 hours';
  end if;

  v_start_token := btrim(v_match[1]);
  v_end_token := btrim(v_match[2]);

  v_period := case
    when v_start_token ~* 'pm\s*$' then 'PM'
    when v_start_token ~* 'am\s*$' then 'AM'
    else null
  end;
  v_end_period := case
    when v_end_token ~* 'pm\s*$' then 'PM'
    when v_end_token ~* 'am\s*$' then 'AM'
    else null
  end;

  if v_period is null and v_end_period is not null then
    v_period := 'AM';
  end if;

  v_tok := btrim(regexp_replace(v_start_token, '\s*(am|pm)\s*$', '', 'i'));
  v_parts := string_to_array(v_tok, ':');
  v_hour := v_parts[1]::integer;
  v_minute := case when array_length(v_parts, 1) > 1 then v_parts[2]::integer else 0 end;

  if v_minute < 0 or v_minute > 59 then
    return p_returned_at + interval '24 hours';
  end if;

  if v_period is not null then
    if v_hour < 1 or v_hour > 12 then
      return p_returned_at + interval '24 hours';
    end if;
    v_hour24 := (v_hour % 12) + case when v_period = 'PM' then 12 else 0 end;
  else
    if v_hour < 0 or v_hour > 23 then
      return p_returned_at + interval '24 hours';
    end if;
    v_hour24 := v_hour;
  end if;

  v_local := p_returned_at at time zone 'Asia/Manila';
  v_open_today := ((v_local::date + make_time(v_hour24, v_minute, 0)) at time zone 'Asia/Manila');

  if v_open_today > p_returned_at then
    v_next_opening := v_open_today;
  else
    v_next_opening := v_open_today + interval '1 day';
  end if;

  return v_next_opening + interval '24 hours';
exception when others then
  return p_returned_at + interval '24 hours';
end;
$$;
revoke all on function private.store_auto_confirm_deadline(uuid, timestamptz)
  from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- evaluate_payables with the refined auto-confirm predicate. Body is
-- otherwise identical to 20261213000200 (warn/expire loops unchanged).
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
  -- Auto-confirm: deadline = 24h after the store's next opening strictly
  -- after the return check-in (24h stores / unparseable hours fall back
  -- to return + 24h inside the helper).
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
      and private.store_auto_confirm_deadline(c.store_id, c.return_checkin_at) <= now()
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

commit;
