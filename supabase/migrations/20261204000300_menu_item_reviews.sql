-- Migration: 20261204000300_menu_item_reviews.sql
-- Purpose: Per-menu-item (dish) ratings and reviews so customers can rate specific dishes
--          and other diners can see live dish ratings on store menus.

begin;

create table if not exists public.menu_item_reviews (
  id uuid primary key default gen_random_uuid(),
  menu_item_id uuid not null references public.menu_items(id) on delete cascade,
  store_id uuid not null references public.stores(id) on delete cascade,
  customer_id uuid not null references public.profiles(id) on delete cascade,
  order_id uuid references public.orders(id) on delete set null,
  rating integer not null check (rating >= 1 and rating <= 5),
  comment text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint menu_item_reviews_customer_item_unique unique (customer_id, menu_item_id)
);

create index if not exists menu_item_reviews_menu_item_idx on public.menu_item_reviews(menu_item_id);
create index if not exists menu_item_reviews_store_idx on public.menu_item_reviews(store_id);
create index if not exists menu_item_reviews_customer_idx on public.menu_item_reviews(customer_id);

alter table public.menu_item_reviews enable row level security;

grant select on public.menu_item_reviews to anon, authenticated;
grant insert, update, delete on public.menu_item_reviews to authenticated;

drop policy if exists menu_item_reviews_select_policy on public.menu_item_reviews;
create policy menu_item_reviews_select_policy on public.menu_item_reviews
  for select
  to authenticated, anon
  using (true);

drop policy if exists menu_item_reviews_insert_policy on public.menu_item_reviews;
create policy menu_item_reviews_insert_policy on public.menu_item_reviews
  for insert
  to authenticated
  with check (customer_id = auth.uid());

drop policy if exists menu_item_reviews_update_policy on public.menu_item_reviews;
create policy menu_item_reviews_update_policy on public.menu_item_reviews
  for update
  to authenticated
  using (customer_id = auth.uid())
  with check (customer_id = auth.uid());

drop policy if exists menu_item_reviews_delete_policy on public.menu_item_reviews;
create policy menu_item_reviews_delete_policy on public.menu_item_reviews
  for delete
  to authenticated
  using (customer_id = auth.uid());

commit;
