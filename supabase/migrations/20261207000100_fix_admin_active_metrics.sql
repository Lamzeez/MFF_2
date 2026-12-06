-- Ensure admin_get_platform_metrics() excludes suspended riders and stores
-- whose owner accounts are suspended when reporting active counts.

begin;

create or replace function public.admin_get_platform_metrics()
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_total_users int;
  v_total_stores int;
  v_pending_stores int;
  v_active_riders int;
  v_total_orders int;
  v_gross_sales_centavos bigint;
begin
  perform private.require_admin();

  select count(*) into v_total_users from public.profiles;

  select count(*) into v_total_stores
  from public.stores s
  where s.approval_status = 'approved'
    and s.archived_at is null
    and not exists (
      select 1
      from public.store_memberships sm
      join public.profiles p on p.id = sm.user_id
      where sm.store_id = s.id
        and sm.role = 'owner'
        and p.account_status <> 'active'
    );

  select count(*) into v_pending_stores
  from public.stores
  where approval_status = 'pending'
    and archived_at is null;

  select count(*) into v_active_riders
  from private.platform_roles pr
  join public.profiles p on p.id = pr.user_id
  where pr.role = 'rider'
    and p.account_status = 'active';

  select count(*), coalesce(sum(total_centavos), 0)
    into v_total_orders, v_gross_sales_centavos
  from public.orders
  where status <> 'cancelled';

  return jsonb_build_object(
    'total_users', v_total_users,
    'total_stores', v_total_stores,
    'pending_stores', v_pending_stores,
    'active_riders', v_active_riders,
    'total_orders', v_total_orders,
    'gross_sales_centavos', v_gross_sales_centavos
  );
end;
$$;

revoke all on function public.admin_get_platform_metrics() from public, anon, authenticated;
grant execute on function public.admin_get_platform_metrics() to authenticated;

commit;
