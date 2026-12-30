-- ============================================================================
-- Migration: 20261228000300_grant_profile_driver_instapay_qr.sql
-- Purpose: Allow authenticated riders to update their own `driver_instapay_qr_url`
--          column on `public.profiles` (governed by `profiles_update_self` RLS).
-- ============================================================================

grant update (driver_instapay_qr_url) on public.profiles to authenticated;
