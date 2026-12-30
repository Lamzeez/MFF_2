-- ============================================================================
-- Migration: 20261229000100_grant_stores_instapay_qr.sql
-- Purpose: Allow authenticated store owners/admins to update `store_instapay_qr_url`
--          on `public.stores` (governed by `stores_member_update` RLS).
-- ============================================================================

grant update (store_instapay_qr_url) on public.stores to authenticated;
