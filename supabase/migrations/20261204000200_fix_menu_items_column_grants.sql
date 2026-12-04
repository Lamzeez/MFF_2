-- Fix missing column-level INSERT/UPDATE grants on public.menu_items.modifiers
-- (20260929000200_catalog.sql uses explicit column-level grants on public.menu_items;
--  20261115000100_menu_item_modifiers.sql added the modifiers column without granting INSERT/UPDATE.)

grant insert (
  store_id,
  name,
  description,
  price_centavos,
  currency,
  is_published,
  is_available,
  image_url,
  category,
  modifiers
) on public.menu_items to authenticated;

grant update (
  name,
  description,
  price_centavos,
  is_published,
  is_available,
  archived_at,
  image_url,
  category,
  modifiers
) on public.menu_items to authenticated;
