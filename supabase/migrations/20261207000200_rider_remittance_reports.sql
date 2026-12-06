-- Rider unremitted COD cash reports (Store Admin -> System Admin)
-- Store Admins can report unsettled COD orders >= 24 hours after completion,
-- and System Admins can review and take countermeasures (suspend rider, mark settled, dismiss).

begin;

create table if not exists public.rider_remittance_reports (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.orders(id) on delete cascade,
  store_id uuid not null references public.stores(id) on delete cascade,
  rider_id uuid references public.profiles(id) on delete set null,
  amount_centavos integer not null default 0,
  reason text not null check (char_length(trim(reason)) > 0),
  details text,
  status text not null default 'pending' check (status in ('pending', 'resolved', 'dismissed')),
  admin_action text,
  admin_notes text,
  reported_by uuid references public.profiles(id) on delete set null,
  resolved_by uuid references public.profiles(id) on delete set null,
  resolved_at timestamptz,
  created_at timestamptz not null default now()
);

create index if not exists idx_rider_remittance_reports_status
  on public.rider_remittance_reports(status, created_at desc);

create index if not exists idx_rider_remittance_reports_store
  on public.rider_remittance_reports(store_id, created_at desc);

alter table public.rider_remittance_reports enable row level security;

drop policy if exists rider_remittance_reports_store_select on public.rider_remittance_reports;
create policy rider_remittance_reports_store_select on public.rider_remittance_reports
  for select to authenticated
  using (
    exists (
      select 1
      from public.store_memberships sm
      where sm.store_id = rider_remittance_reports.store_id
        and sm.user_id = (select auth.uid())
    )
    or (select private.has_platform_role('admin'))
  );

drop policy if exists rider_remittance_reports_admin_all on public.rider_remittance_reports;
create policy rider_remittance_reports_admin_all on public.rider_remittance_reports
  for all to authenticated
  using ((select private.has_platform_role('admin')))
  with check ((select private.has_platform_role('admin')));

-- Store Admin submits an unremitted cash report (>= 24 hours after delivery)
create or replace function public.submit_rider_remittance_report(
  p_order_id uuid,
  p_reason text,
  p_details text default null
)
returns public.rider_remittance_reports
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_caller_id uuid := auth.uid();
  v_order public.orders;
  v_completed_at timestamptz;
  v_existing_id uuid;
  v_created public.rider_remittance_reports;
begin
  if v_caller_id is null or not private.is_active_account() then
    raise exception 'Authentication required' using errcode = '42501';
  end if;

  select * into v_order
  from public.orders
  where id = p_order_id
  for update;

  if not found then
    raise exception 'Order not found' using errcode = 'P0002';
  end if;

  if not exists (
    select 1
    from public.store_memberships sm
    where sm.store_id = v_order.store_id
      and sm.user_id = v_caller_id
  ) and not private.has_platform_role('admin') then
    raise exception 'Store membership required' using errcode = '42501';
  end if;

  if v_order.status <> 'delivered' or v_order.payment_method <> 'cod' then
    raise exception 'Only delivered COD orders can be reported for unremitted cash.' using errcode = '22023';
  end if;

  if coalesce(v_order.cod_remitted, false) = true then
    raise exception 'This order has already been marked as cash settled.' using errcode = '22023';
  end if;

  v_completed_at := coalesce(v_order.delivered_at, v_order.updated_at, v_order.created_at);
  if v_completed_at > now() - interval '24 hours' then
    raise exception 'Reports can only be filed 24 hours after the order has been completed.' using errcode = '22023';
  end if;

  select id into v_existing_id
  from public.rider_remittance_reports
  where order_id = p_order_id
    and status = 'pending'
  limit 1;

  if v_existing_id is not null then
    raise exception 'A pending remittance report already exists for this order.' using errcode = '22023';
  end if;

  insert into public.rider_remittance_reports (
    order_id,
    store_id,
    rider_id,
    amount_centavos,
    reason,
    details,
    reported_by
  )
  values (
    v_order.id,
    v_order.store_id,
    v_order.rider_id,
    coalesce(v_order.subtotal_centavos, 0),
    trim(p_reason),
    nullif(trim(coalesce(p_details, '')), ''),
    v_caller_id
  )
  returning * into v_created;

  return v_created;
end;
$$;

revoke all on function public.submit_rider_remittance_report(uuid, text, text) from public, anon;
grant execute on function public.submit_rider_remittance_report(uuid, text, text) to authenticated;

-- System Admin lists all rider remittance reports
create or replace function public.admin_list_remittance_reports()
returns table (
  id uuid,
  order_id uuid,
  order_number text,
  store_id uuid,
  store_name text,
  rider_id uuid,
  rider_name text,
  rider_email text,
  amount_centavos integer,
  reason text,
  details text,
  status text,
  admin_action text,
  admin_notes text,
  created_at timestamptz,
  resolved_at timestamptz
)
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.require_admin();

  return query
  select
    r.id,
    r.order_id,
    coalesce(nullif(o.order_number, ''), left(r.order_id::text, 8)) as order_number,
    r.store_id,
    coalesce(nullif(s.name, ''), 'Partner Store') as store_name,
    r.rider_id,
    coalesce(nullif(rp.display_name, ''), 'Independent Rider') as rider_name,
    coalesce(ru.email::text, '') as rider_email,
    r.amount_centavos,
    r.reason,
    r.details,
    r.status,
    r.admin_action,
    r.admin_notes,
    r.created_at,
    r.resolved_at
  from public.rider_remittance_reports r
  left join public.orders o on o.id = r.order_id
  left join public.stores s on s.id = r.store_id
  left join public.profiles rp on rp.id = r.rider_id
  left join auth.users ru on ru.id = r.rider_id
  order by
    case when r.status = 'pending' then 0 else 1 end,
    r.created_at desc;
end;
$$;

revoke all on function public.admin_list_remittance_reports() from public, anon, authenticated;
grant execute on function public.admin_list_remittance_reports() to authenticated;

-- System Admin resolves a rider remittance report with countermeasures
create or replace function public.admin_resolve_remittance_report(
  p_report_id uuid,
  p_action text,
  p_notes text default null
)
returns public.rider_remittance_reports
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_caller_id uuid := auth.uid();
  v_report public.rider_remittance_reports;
  v_action text := lower(trim(coalesce(p_action, '')));
begin
  perform private.require_admin();

  if v_action not in ('suspend_rider', 'mark_settled', 'dismiss') then
    raise exception 'Invalid resolution action: %', p_action using errcode = '22023';
  end if;

  select * into v_report
  from public.rider_remittance_reports
  where id = p_report_id
  for update;

  if not found then
    raise exception 'Remittance report not found' using errcode = 'P0002';
  end if;

  if v_action = 'suspend_rider' then
    if v_report.rider_id is not null then
      delete from private.platform_roles
      where user_id = v_report.rider_id and role = 'rider';

      update public.profiles
      set account_status = 'suspended'
      where id = v_report.rider_id;

      update auth.users
      set raw_user_meta_data = coalesce(raw_user_meta_data, '{}'::jsonb)
        || jsonb_build_object(
          'rider_application_status', 'suspended',
          'rider_reviewed_at', now()::text
        )
      where id = v_report.rider_id;
    end if;

    update public.rider_remittance_reports
    set status = 'resolved',
        admin_action = 'rider_suspended',
        admin_notes = nullif(trim(coalesce(p_notes, '')), ''),
        resolved_by = v_caller_id,
        resolved_at = now()
    where id = p_report_id
    returning * into v_report;

  elsif v_action = 'mark_settled' then
    update public.orders
    set cod_remitted = true,
        cod_remitted_at = now(),
        cod_remitted_by = 'System Admin'
    where id = v_report.order_id;

    update public.rider_remittance_reports
    set status = 'resolved',
        admin_action = 'marked_settled',
        admin_notes = nullif(trim(coalesce(p_notes, '')), ''),
        resolved_by = v_caller_id,
        resolved_at = now()
    where id = p_report_id
    returning * into v_report;

  else
    update public.rider_remittance_reports
    set status = 'dismissed',
        admin_action = 'dismissed',
        admin_notes = nullif(trim(coalesce(p_notes, '')), ''),
        resolved_by = v_caller_id,
        resolved_at = now()
    where id = p_report_id
    returning * into v_report;
  end if;

  return v_report;
end;
$$;

revoke all on function public.admin_resolve_remittance_report(uuid, text, text) from public, anon, authenticated;
grant execute on function public.admin_resolve_remittance_report(uuid, text, text) to authenticated;

commit;
