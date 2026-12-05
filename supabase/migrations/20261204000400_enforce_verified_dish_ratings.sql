-- Migration: 20261204000400_enforce_verified_dish_ratings.sql
-- Purpose: Restrict dish rating inserts/updates in public.menu_item_reviews to
--          authenticated customers who have actually purchased & received that menu item.

begin;

drop policy if exists menu_item_reviews_insert_policy on public.menu_item_reviews;
create policy menu_item_reviews_insert_policy on public.menu_item_reviews
  for insert
  to authenticated
  with check (
    customer_id = auth.uid()
    and exists (
      select 1
      from public.orders o
      join public.order_items oi on oi.order_id = o.id
      where o.customer_id = auth.uid()
        and o.status = 'delivered'
        and oi.menu_item_id = menu_item_reviews.menu_item_id
    )
  );

drop policy if exists menu_item_reviews_update_policy on public.menu_item_reviews;
create policy menu_item_reviews_update_policy on public.menu_item_reviews
  for update
  to authenticated
  using (customer_id = auth.uid())
  with check (
    customer_id = auth.uid()
    and exists (
      select 1
      from public.orders o
      join public.order_items oi on oi.order_id = o.id
      where o.customer_id = auth.uid()
        and o.status = 'delivered'
        and oi.menu_item_id = menu_item_reviews.menu_item_id
    )
  );

commit;
