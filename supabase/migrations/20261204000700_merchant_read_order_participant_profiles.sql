-- Migration: 20261204000700_merchant_read_order_participant_profiles.sql
-- Purpose: Allow active store members (Store Admin / staff) to read display_name and contact_phone
--          of customers and riders participating in their store's orders and reservations.

begin;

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
  );

commit;
