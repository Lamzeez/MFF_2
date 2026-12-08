-- Live System Admin application refresh.
-- The admin notification bell subscribes to public.profiles changes for
-- rider applications (services/admin.ts: subscribeToAdminUsers), but
-- profiles was never added to the supabase_realtime publication, so rider
-- submissions/resubmissions only appeared after a manual page reload.
-- (public.stores was already published by 20261002000100.)
--
-- Also publish both application-history tables: a rider revision request
-- or resubmission inserts a rider_application_history row even when the
-- profile fields themselves are unchanged, and its admin SELECT policies
-- already exist. Realtime still filters events through RLS, so subscribers
-- only receive rows they may SELECT.

begin;

do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'profiles'
  ) then
    alter publication supabase_realtime add table public.profiles;
  end if;
end $$;

do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'rider_application_history'
  ) then
    alter publication supabase_realtime add table public.rider_application_history;
  end if;
end $$;

do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'store_application_history'
  ) then
    alter publication supabase_realtime add table public.store_application_history;
  end if;
end $$;

commit;
