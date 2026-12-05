-- Migration: 20261204000600_menu_item_gallery_allergy_serving.sql
-- Purpose: Support multiple dish photos (image_urls), allergy_caution, and serving_size
--          on public.menu_items for Store Admin and Customer views.

begin;

alter table public.menu_items
  add column if not exists image_urls text[] not null default '{}',
  add column if not exists allergy_caution text,
  add column if not exists serving_size text;

update public.menu_items
set image_urls = array[image_url]
where image_url is not null
  and length(trim(image_url)) > 0
  and coalesce(array_length(image_urls, 1), 0) = 0;

grant insert (image_urls, allergy_caution, serving_size) on public.menu_items to authenticated;
grant update (image_urls, allergy_caution, serving_size) on public.menu_items to authenticated;

commit;
