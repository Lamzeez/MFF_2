-- RPC hardening (Supabase advisor remediation, least-privilege):
--  1. merchant_rebroadcast_order previously had NO internal authorization
--     check and was executable by anon. Recreated with a store-role/admin
--     check (same pattern as set_store_open_status) and locked to
--     authenticated. (The web client currently rebroadcasts via a direct
--     RLS-guarded table update, so this does not change client behavior.)
--  2. Trigger-only and internal helper functions are revoked from
--     public/anon/authenticated EXECUTE. They are invoked by triggers or
--     from SECURITY DEFINER functions (owner context), never by clients.
--     build_store_application_snapshot exposes verification_document_url,
--     so it must not be callable via the REST RPC endpoint by users.
--  3. Rating summary RPCs coalesced a missing average to 5.0. With the
--     product decision "No ratings yet", empty averages are now 0
--     (total_reviews stays 0 and UIs already guard on it).
--  4. Explicit search_path='' on the three functions the advisor flagged
--     (bodies are schema-qualified / pg_catalog only).
-- Intentionally kept anon-executable (public reads for guests, aggregate
-- only, no PII): get_online_riders_summary, get_store_rating_summary,
-- get_rider_rating_summary, get_store_reviews_with_authors,
-- get_menu_item_reviews_with_authors.

-- 1. merchant_rebroadcast_order with authorization -----------------------------
create or replace function public.merchant_rebroadcast_order(p_order_id uuid, p_reason text default 'Courier pickup delayed')
returns public.orders
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_order public.orders;
  v_timestamp text;
begin
  select * into v_order from public.orders where id = p_order_id;
  if not found then
    raise exception 'Order not found' using errcode = 'P0002';
  end if;

  if not (
    private.has_platform_role('admin')
    or private.has_store_role(v_order.store_id, array['owner', 'manager', 'staff']::public.store_role[])
  ) then
    raise exception 'Not authorized to rebroadcast this order' using errcode = '42501';
  end if;

  v_timestamp := to_char(now(), 'HH12:MI:SS AM');

  update public.orders
  set
    rider_id = null,
    status = 'ready_for_pickup',
    notes = coalesce(notes || ' ', '') || format('[Merchant Re-broadcast: %s at %s]', p_reason, v_timestamp),
    updated_at = now()
  where id = p_order_id
  returning * into v_order;

  return v_order;
end;
$$;

revoke all on function public.merchant_rebroadcast_order(uuid, text) from public, anon;
grant execute on function public.merchant_rebroadcast_order(uuid, text) to authenticated;

-- 2. Internal / trigger-only helpers -------------------------------------------
revoke all on function public.build_store_application_snapshot(uuid) from public, anon, authenticated;
grant execute on function public.build_store_application_snapshot(uuid) to service_role;

revoke all on function public.log_store_decision_history() from public, anon, authenticated;
revoke all on function public.log_rider_submission_history() from public, anon, authenticated;
revoke all on function public.enforce_store_gallery_limit() from public, anon, authenticated;
revoke all on function public.rls_auto_enable() from public, anon, authenticated;

-- set_store_open_status already checks membership/admin internally and is
-- declared SET search_path = public; just drop the default PUBLIC execute.
revoke all on function public.set_store_open_status(uuid, boolean) from public, anon;
grant execute on function public.set_store_open_status(uuid, boolean) to authenticated;

-- 3+4. Rating summaries: empty average is 0 ("No ratings yet"), locked search path
create or replace function public.get_rider_rating_summary(p_rider_id uuid)
returns jsonb
language plpgsql
security definer
stable
set search_path = ''
as $$
declare
  v_avg numeric;
  v_count integer;
begin
  select
    coalesce(round(avg(rider_rating)::numeric, 1), 0),
    count(rider_rating)
  into v_avg, v_count
  from public.order_reviews
  where rider_id = p_rider_id and rider_rating is not null;

  return jsonb_build_object(
    'average_rating', coalesce(v_avg, 0),
    'total_reviews', coalesce(v_count, 0)
  );
end;
$$;

create or replace function public.get_store_rating_summary(p_store_id uuid)
returns jsonb
language plpgsql
security definer
stable
set search_path = ''
as $$
declare
  v_avg numeric;
  v_count integer;
begin
  select
    coalesce(round(avg(food_rating)::numeric, 1), 0),
    count(food_rating)
  into v_avg, v_count
  from public.order_reviews
  where store_id = p_store_id;

  return jsonb_build_object(
    'average_rating', coalesce(v_avg, 0),
    'total_reviews', coalesce(v_count, 0)
  );
end;
$$;
