-- ============================================================================
-- Migration: 20261207000400_store_reviews_with_authors_rpc.sql
-- Purpose:
--   Allow customers and guests viewing a store profile or dish modal to see
--   real reviewer display names (`profiles.display_name`) without exposing
--   private profile columns (`email`, `contact_phone`, etc.) via RLS.
-- ============================================================================

create or replace function public.get_store_reviews_with_authors(
  p_store_id uuid
)
returns table (
  id uuid,
  order_id uuid,
  customer_id uuid,
  author_name text,
  food_rating integer,
  review_text text,
  posted_to_community boolean,
  created_at timestamptz
)
language sql
security definer
stable
set search_path = ''
as $$
  select
    r.id,
    r.order_id,
    r.customer_id,
    coalesce(nullif(btrim(p.display_name), ''), 'Mati Diner') as author_name,
    r.food_rating,
    r.review_text,
    r.posted_to_community,
    r.created_at
  from public.order_reviews r
  left join public.profiles p on p.id = r.customer_id
  where r.store_id = p_store_id
  order by r.created_at desc;
$$;

revoke all on function public.get_store_reviews_with_authors(uuid) from public;
grant execute on function public.get_store_reviews_with_authors(uuid) to anon, authenticated;

create or replace function public.get_menu_item_reviews_with_authors(
  p_menu_item_id uuid
)
returns table (
  id uuid,
  menu_item_id uuid,
  store_id uuid,
  customer_id uuid,
  author_name text,
  order_id uuid,
  rating integer,
  comment text,
  created_at timestamptz,
  updated_at timestamptz
)
language sql
security definer
stable
set search_path = ''
as $$
  select
    r.id,
    r.menu_item_id,
    r.store_id,
    r.customer_id,
    coalesce(nullif(btrim(p.display_name), ''), 'Mati Diner') as author_name,
    r.order_id,
    r.rating,
    r.comment,
    r.created_at,
    r.updated_at
  from public.menu_item_reviews r
  left join public.profiles p on p.id = r.customer_id
  where r.menu_item_id = p_menu_item_id
  order by r.updated_at desc
  limit 50;
$$;

revoke all on function public.get_menu_item_reviews_with_authors(uuid) from public;
grant execute on function public.get_menu_item_reviews_with_authors(uuid) to anon, authenticated;
