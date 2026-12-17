-- Migration: 20261216000400_grant_profile_push_token_column.sql
-- Purpose: Allow authenticated clients to save their Expo push token onto
-- public.profiles (expo_push_token), mirroring 20261216000300.
--
-- Root cause: the column (added in 20261011000200) was never included in a
-- column-level UPDATE grant, so registerForPushNotificationsAsync's
-- profiles update was rejected with permission denied. Callers only catch
-- thrown errors, and supabase-js returns PostgREST errors as values, so the
-- failure was silent: 0 profiles carried a token and remote push could
-- never deliver. The profiles_update_self RLS policy still scopes rows to
-- the owner active account.

begin;

grant update (expo_push_token) on public.profiles to authenticated;

commit;
