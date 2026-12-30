-- ============================================================================
-- Migration: 20261229000300_store_remit_proof_url.sql
-- Purpose: Store and require a Receipt Screenshot URL when a driver submits
--          a Store Remittance via InstaPay QR, and clear it on resubmission
--          requests.
-- ============================================================================

alter table public.orders
  add column if not exists store_remit_proof_url text;

create or replace function public.rider_submit_store_remittance(
  p_order_ids uuid[],
  p_method text,
  p_reference text default null,
  p_proof_url text default null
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
  v_proof_url text := nullif(btrim(coalesce(p_proof_url, '')), '');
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

  if v_method = 'instapay_qr' and v_proof_url is null then
    raise exception 'Upload your InstaPay receipt screenshot before submitting' using errcode = '22023';
  end if;

  update public.orders
  set
    store_remit_method = v_method,
    store_remit_reference = case when v_method = 'instapay_qr' then v_ref else null end,
    store_remit_proof_url = case when v_method = 'instapay_qr' then v_proof_url else null end,
    store_remit_submitted_at = now(),
    store_remit_revision_note = null
  where id = any(p_order_ids)
    and rider_id = v_rider_id
    and status = 'delivered'
    and coalesce(cod_remitted, false) = false;

  get diagnostics v_updated = row_count;
  return v_updated;
end;
$$;

revoke all on function public.rider_submit_store_remittance(uuid[], text, text, text) from public, anon, authenticated;
grant execute on function public.rider_submit_store_remittance(uuid[], text, text, text) to authenticated;

create or replace function public.merchant_request_store_remit_resubmission(
  p_order_ids uuid[],
  p_reason text
)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user_id uuid := auth.uid();
  v_reason text := nullif(btrim(coalesce(p_reason, '')), '');
  v_updated integer := 0;
begin
  if v_user_id is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;

  if v_reason is null or length(v_reason) < 4 then
    raise exception 'Enter a clear reason for requesting resubmission' using errcode = '22023';
  end if;

  update public.orders o
  set
    store_remit_method = null,
    store_remit_reference = null,
    store_remit_proof_url = null,
    store_remit_submitted_at = null,
    store_remit_revision_note = v_reason
  where o.id = any(p_order_ids)
    and o.status = 'delivered'
    and coalesce(o.cod_remitted, false) = false
    and exists (
      select 1 from public.store_memberships sm
      where sm.store_id = o.store_id
        and sm.user_id = v_user_id
    );

  get diagnostics v_updated = row_count;
  return v_updated;
end;
$$;

revoke all on function public.merchant_request_store_remit_resubmission(uuid[], text) from public, anon, authenticated;
grant execute on function public.merchant_request_store_remit_resubmission(uuid[], text) to authenticated;
