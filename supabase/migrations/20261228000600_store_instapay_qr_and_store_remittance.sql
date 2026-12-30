-- ============================================================================
-- Migration: 20261228000600_store_instapay_qr_and_store_remittance.sql
-- Purpose: Support Store InstaPay QR codes and flexible Driver -> Store
--          remittance (Cash at Store OR InstaPay QR with Reference Number).
-- ============================================================================

alter table public.stores
  add column if not exists store_instapay_qr_url text;

alter table public.orders
  add column if not exists store_remit_method text,
  add column if not exists store_remit_reference text,
  add column if not exists store_remit_submitted_at timestamptz;

alter table public.orders
  drop constraint if exists orders_store_remit_method_check;

alter table public.orders
  add constraint orders_store_remit_method_check
  check (store_remit_method is null or store_remit_method in ('cash', 'instapay_qr'));

create or replace function public.rider_submit_store_remittance(
  p_order_ids uuid[],
  p_method text,
  p_reference text default null
)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_rider_id uuid := auth.uid();
  v_method text := lower(btrim(coalesce(p_method, '')));
  v_ref text := nullif(btrim(coalesce(p_reference, '')), '');
  v_updated integer := 0;
begin
  if v_rider_id is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;

  if v_method not in ('cash', 'instapay_qr') then
    raise exception 'Select either cash or instapay_qr remittance' using errcode = '22023';
  end if;

  if v_method = 'instapay_qr' and (v_ref is null or length(v_ref) < 6) then
    raise exception 'Enter a valid InstaPay Reference Number (at least 6 characters)' using errcode = '22023';
  end if;

  update public.orders
  set
    store_remit_method = v_method,
    store_remit_reference = case when v_method = 'instapay_qr' then v_ref else null end,
    store_remit_submitted_at = now()
  where id = any(p_order_ids)
    and rider_id = v_rider_id
    and status = 'delivered'
    and coalesce(cod_remitted, false) = false;

  get diagnostics v_updated = row_count;
  return v_updated;
end;
$$;

revoke all on function public.rider_submit_store_remittance(uuid[], text, text) from public, anon, authenticated;
grant execute on function public.rider_submit_store_remittance(uuid[], text, text) to authenticated;
