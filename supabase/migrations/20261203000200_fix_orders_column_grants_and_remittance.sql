-- Migration: 20261203000200_fix_orders_column_grants_and_remittance.sql
-- Purpose:
--   1. Grant column-level UPDATE privileges on public.orders for live courier GPS telemetry,
--      proof-of-delivery (POD) photos, and COD cash remittance settlement fields.
--      (20261001000100 revoked table-wide UPDATE and only granted status, rider_id, notes.)
--   2. Preserve existing RLS policies (orders_update) so only authorized store staff,
--      assigned riders, or admins can update these columns.

begin;

grant update (
  courier_latitude,
  courier_longitude,
  courier_heading,
  courier_updated_at,
  pod_image_url,
  pod_timestamp,
  cod_remitted,
  cod_remitted_at,
  cod_remitted_by
) on public.orders to authenticated;

commit;
