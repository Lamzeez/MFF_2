-- Opt-in voucher participation per store (default false; Store Admin must explicitly opt in).
alter table public.stores
  add column if not exists vouchers_enabled boolean not null default false;

grant update (vouchers_enabled) on public.stores to authenticated;
