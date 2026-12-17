-- Migration: 20261216000300_grant_profile_default_address_columns.sql
-- Purpose: Allow customers to mirror their default delivery address onto
-- public.profiles (default_barangay, delivery_address).
--
-- Root cause: the columns were added in 20261013000300 but column-level
-- UPDATE was never granted for them. Authenticated clients could only update
-- (display_name, contact_phone, personalization_consent), so every
-- PATCH /profiles carrying the address mirror failed with 403 permission
-- denied and the Profile "Set Default" flow surfaced a generic sync error
-- even though the user_addresses update itself succeeded.
--
-- Scope-safe: the profiles_update_self RLS policy still restricts rows to
-- the owner active account, and private.protect_cod_standing_columns fires
-- only when COD standing columns are in the SET list, so this grant cannot
-- be used to alter strikes/eligibility.

begin;

grant update (default_barangay, delivery_address) on public.profiles to authenticated;

commit;
