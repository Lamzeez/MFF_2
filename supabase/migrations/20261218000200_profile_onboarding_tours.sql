-- Store cross-device Welcome/Guided Tour completion flags per portal/entity
-- on public.profiles so completed tours never re-open on another device.

begin;

alter table public.profiles
  add column if not exists onboarding_completed_tours jsonb not null default '{}'::jsonb;

grant update (onboarding_completed_tours) on public.profiles to authenticated;

commit;
