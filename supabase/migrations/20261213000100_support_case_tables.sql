-- Migration: 20261213000100_support_case_tables.sql
-- Purpose: Support-team report/dispute system (Phase 1, database only).
-- Additive only: three new tables + one new store column. No existing
-- table, policy, order status, COD policy, or settlement math changes.
-- Covers customer no-show disputes AND driver/store conduct reports in
-- ONE shared support_dispute_cases table (owner decision 2026-12-13).

begin;

-- ---------------------------------------------------------------------------
-- 1. Store standing policy for returned no-show food
-- ---------------------------------------------------------------------------
alter table public.stores
  add column if not exists no_show_food_policy text not null default 'dispose_after_photo'
    check (no_show_food_policy in ('dispose_after_photo', 'driver_keeps_small_orders'));

comment on column public.stores.no_show_food_policy is
  'What happens to food on a verified customer no-show when the store is closed/unresponsive: dispose after sealed-bag photo (default), or driver may keep small orders.';

grant update (no_show_food_policy) on public.stores to authenticated;

-- ---------------------------------------------------------------------------
-- 2. Store-funded no-show trip compensations (store pays rider the
--    order's full delivery fee after a verified customer no-show)
-- ---------------------------------------------------------------------------
create table if not exists public.rider_no_show_compensations (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null unique references public.orders(id) on delete restrict,
  store_id uuid not null references public.stores(id) on delete restrict,
  rider_id uuid not null references public.profiles(id) on delete restrict,
  customer_id uuid not null references public.profiles(id) on delete restrict,
  amount_centavos integer not null check (amount_centavos > 0),
  food_total_centavos integer not null check (food_total_centavos >= 0),
  status text not null default 'pending_return'
    check (status in (
      'pending_return', 'pending_merchant_confirmation', 'payable', 'disputed',
      'settled_cash', 'settled_food', 'denied', 'expired_uncollected'
    )),
  return_checkin_at timestamptz,
  return_lat double precision check (return_lat is null or return_lat between -90 and 90),
  return_lng double precision check (return_lng is null or return_lng between -180 and 180),
  return_photo_url text,
  return_photo_sha256 text,
  disposition_action text
    check (disposition_action is null or disposition_action in (
      'received_disposed', 'disposed_after_photo', 'driver_kept_settlement',
      'driver_kept_gift', 'held_for_review'
    )),
  disposition_source text
    check (disposition_source is null or disposition_source in (
      'merchant_live', 'standing_policy', 'auto_settle'
    )),
  store_policy_snapshot text,
  settlement_method text
    check (settlement_method is null or settlement_method in ('cash', 'food_election', 'payable')),
  merchant_confirmed_by uuid references public.profiles(id) on delete set null,
  merchant_confirmed_at timestamptz,
  payout_checkin_at timestamptz,
  payout_lat double precision check (payout_lat is null or payout_lat between -90 and 90),
  payout_lng double precision check (payout_lng is null or payout_lng between -180 and 180),
  rider_paid_at timestamptz,
  paid_confirmed_by uuid references public.profiles(id) on delete set null,
  dispute_reason text,
  dispute_details text,
  disputed_by uuid references public.profiles(id) on delete set null,
  disputed_at timestamptz,
  admin_decision text
    check (admin_decision is null or admin_decision in ('pay_rider', 'deny', 'inconclusive_pay')),
  reporter_finding text
    check (reporter_finding is null or reporter_finding in (
      'valid', 'unfounded_good_faith', 'proven_false'
    )),
  decided_by uuid references public.profiles(id) on delete set null,
  decided_at timestamptz,
  decision_note text,
  payable_created_at timestamptz,
  expires_at timestamptz,
  expiry_warned_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_no_show_comp_rider_status
  on public.rider_no_show_compensations (rider_id, status, created_at desc);
create index if not exists idx_no_show_comp_store_status
  on public.rider_no_show_compensations (store_id, status, created_at desc);
create index if not exists idx_no_show_comp_disputed
  on public.rider_no_show_compensations (created_at)
  where status = 'disputed';
create index if not exists idx_no_show_comp_payable_expiry
  on public.rider_no_show_compensations (expires_at)
  where status = 'payable';

create trigger rider_no_show_compensations_updated_at
  before update on public.rider_no_show_compensations
  for each row execute function private.touch_updated_at();

alter table public.rider_no_show_compensations enable row level security;

-- Customer has NO select policy (compensation GPS/photo must never leak).
create policy rider_no_show_comp_rider_select
  on public.rider_no_show_compensations for select
  to authenticated
  using (rider_id = (select auth.uid()));

create policy rider_no_show_comp_store_select
  on public.rider_no_show_compensations for select
  to authenticated
  using (
    private.has_store_role(
      store_id,
      array['owner', 'manager', 'staff']::public.store_role[]
    )
  );

create policy rider_no_show_comp_admin_all
  on public.rider_no_show_compensations for all
  to authenticated
  using ((select private.has_platform_role('admin')))
  with check ((select private.has_platform_role('admin')));

revoke all on public.rider_no_show_compensations from anon;
grant select on public.rider_no_show_compensations to authenticated;
-- Writes happen only through security-definer RPCs (next migrations).

-- ---------------------------------------------------------------------------
-- 3. Accountability fault ledger (Ledger B). Faults are recorded ONLY by
--    admin rulings. Minor = warning; major or 3 minors/90d opens a
--    suspension REVIEW - nothing ever auto-suspends.
-- ---------------------------------------------------------------------------
create table if not exists public.account_faults (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  domain text not null
    check (domain in (
      'no_show_compensation', 'remittance', 'community', 'cod_account',
      'rider_ops', 'merchant_ops'
    )),
  severity text not null check (severity in ('minor', 'major')),
  linked_type text,
  linked_id uuid,
  ruling_summary text not null check (char_length(btrim(ruling_summary)) > 0),
  decided_by uuid not null references public.profiles(id) on delete restrict,
  decided_at timestamptz not null default now(),
  review_status text not null default 'no_review_required'
    check (review_status in ('no_review_required', 'pending_review', 'reviewed')),
  review_action text
    check (review_action is null or review_action in (
      'warned', 'restricted', 'suspended', 'no_action'
    )),
  reviewed_by uuid references public.profiles(id) on delete set null,
  reviewed_at timestamptz,
  review_note text,
  cleared_at timestamptz,
  cleared_by uuid references public.profiles(id) on delete set null,
  clear_note text,
  created_at timestamptz not null default now()
);

create index if not exists idx_account_faults_user_created
  on public.account_faults (user_id, created_at desc);
create index if not exists idx_account_faults_pending_review
  on public.account_faults (created_at)
  where review_status = 'pending_review' and cleared_at is null;

alter table public.account_faults enable row level security;

create policy account_faults_own_select
  on public.account_faults for select
  to authenticated
  using (user_id = (select auth.uid()));

create policy account_faults_admin_all
  on public.account_faults for all
  to authenticated
  using ((select private.has_platform_role('admin')))
  with check ((select private.has_platform_role('admin')));

revoke all on public.account_faults from anon;
grant select on public.account_faults to authenticated;
-- Writes only through security-definer admin RPCs.

-- ---------------------------------------------------------------------------
-- 4. Unified support dispute cases. ONE table for every report type:
--    customer no-show contests, compensation disputes, driver conduct,
--    store conduct, and delivery issues. Bilateral: a finding is recorded
--    for BOTH the reporter and the reported party.
-- ---------------------------------------------------------------------------
create table if not exists public.support_dispute_cases (
  id uuid primary key default gen_random_uuid(),
  case_type text not null
    check (case_type in (
      'no_show_report', 'no_show_compensation', 'rider_conduct',
      'store_conduct', 'delivery_issue', 'remittance', 'community',
      'cod_reinstatement', 'other'
    )),
  order_id uuid references public.orders(id) on delete set null,
  compensation_id uuid references public.rider_no_show_compensations(id) on delete set null,
  store_id uuid references public.stores(id) on delete set null,
  opened_by uuid not null references public.profiles(id) on delete restrict,
  against_user_id uuid references public.profiles(id) on delete set null,
  reason_category text not null check (char_length(btrim(reason_category)) between 1 and 80),
  details text not null check (char_length(btrim(details)) between 10 and 1000),
  evidence_url text,
  status text not null default 'open'
    check (status in ('open', 'under_review', 'resolved')),
  reported_finding text
    check (reported_finding is null or reported_finding in (
      'no_violation', 'minor', 'major'
    )),
  reporter_finding text
    check (reporter_finding is null or reporter_finding in (
      'valid', 'unfounded_good_faith', 'proven_false'
    )),
  resolution_summary text,
  resolved_by uuid references public.profiles(id) on delete set null,
  resolved_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_support_cases_status_created
  on public.support_dispute_cases (status, created_at);
create index if not exists idx_support_cases_opened_by
  on public.support_dispute_cases (opened_by, created_at desc);
create index if not exists idx_support_cases_against
  on public.support_dispute_cases (against_user_id, created_at desc);
create index if not exists idx_support_cases_order
  on public.support_dispute_cases (order_id, created_at desc);

-- One open no-show contest per order (customer dispute entry point).
create unique index if not exists idx_support_cases_one_open_no_show_per_order
  on public.support_dispute_cases (order_id)
  where case_type = 'no_show_report'
    and status in ('open', 'under_review')
    and order_id is not null;

-- One open compensation case per compensation record.
create unique index if not exists idx_support_cases_one_open_per_compensation
  on public.support_dispute_cases (compensation_id)
  where case_type = 'no_show_compensation'
    and status in ('open', 'under_review')
    and compensation_id is not null;

-- One open case per reporter per order per type (general reports).
create unique index if not exists idx_support_cases_one_open_per_reporter_order_type
  on public.support_dispute_cases (opened_by, order_id, case_type)
  where status in ('open', 'under_review')
    and order_id is not null;

create trigger support_dispute_cases_updated_at
  before update on public.support_dispute_cases
  for each row execute function private.touch_updated_at();

alter table public.support_dispute_cases enable row level security;

create policy support_cases_opener_select
  on public.support_dispute_cases for select
  to authenticated
  using (opened_by = (select auth.uid()));

create policy support_cases_reported_select
  on public.support_dispute_cases for select
  to authenticated
  using ((select auth.uid()) = against_user_id);

create policy support_cases_store_select
  on public.support_dispute_cases for select
  to authenticated
  using (
    store_id is not null
    and private.has_store_role(
      store_id,
      array['owner', 'manager', 'staff']::public.store_role[]
    )
  );

create policy support_cases_admin_all
  on public.support_dispute_cases for all
  to authenticated
  using ((select private.has_platform_role('admin')))
  with check ((select private.has_platform_role('admin')));

revoke all on public.support_dispute_cases from anon;
grant select on public.support_dispute_cases to authenticated;
-- Writes only through security-definer RPCs.

-- ---------------------------------------------------------------------------
-- 5. Realtime for the admin Support queue / badges
-- ---------------------------------------------------------------------------
do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public'
      and tablename = 'rider_no_show_compensations'
  ) then
    alter publication supabase_realtime add table public.rider_no_show_compensations;
  end if;

  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public'
      and tablename = 'support_dispute_cases'
  ) then
    alter publication supabase_realtime add table public.support_dispute_cases;
  end if;

  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public'
      and tablename = 'account_faults'
  ) then
    alter publication supabase_realtime add table public.account_faults;
  end if;
end $$;

commit;
