-- Migration: 20261204000800_store_checkin_qr_monthly.sql
-- Purpose: Store-level Check-In QR token with 30-day cooldown on public.stores,
--          plus allow merchants to read display_name of review authors.

begin;

alter table public.stores
  add column if not exists checkin_qr_token text,
  add column if not exists checkin_qr_generated_at timestamptz;

grant update (checkin_qr_token, checkin_qr_generated_at) on public.stores to authenticated;

drop policy if exists profiles_merchant_order_participants on public.profiles;
create policy profiles_merchant_order_participants on public.profiles
  for select
  to authenticated
  using (
    exists (
      select 1
      from public.orders o
      join public.store_memberships sm
        on sm.store_id = o.store_id
       and sm.user_id = (select auth.uid())
       and sm.is_active = true
      where o.customer_id = profiles.id
         or o.rider_id = profiles.id
    )
    or exists (
      select 1
      from public.table_reservations tr
      join public.store_memberships sm
        on sm.store_id = tr.store_id
       and sm.user_id = (select auth.uid())
       and sm.is_active = true
      where tr.customer_id = profiles.id
    )
    or exists (
      select 1
      from public.order_reviews orv
      join public.store_memberships sm
        on sm.store_id = orv.store_id
       and sm.user_id = (select auth.uid())
       and sm.is_active = true
      where orv.customer_id = profiles.id
    )
    or exists (
      select 1
      from public.menu_item_reviews mir
      join public.store_memberships sm
        on sm.store_id = mir.store_id
       and sm.user_id = (select auth.uid())
       and sm.is_active = true
      where mir.customer_id = profiles.id
    )
  );

commit;
