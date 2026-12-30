-- ============================================================================
-- Migration: 20261228000400_instapay_qr_ref_only.sql
-- Purpose: Allow Driver QR-on-Delivery completion with Reference Number + 4-digit
--          PIN only (making `p_payment_proof_url` optional).
-- ============================================================================

create or replace function public.complete_delivery_with_pin(
  p_order_id uuid,
  p_pin text,
  p_payment_method text default null,
  p_payment_reference_number text default null,
  p_payment_proof_url text default null
)
returns public.orders
language plpgsql security definer set search_path = '' as $$
declare
  v_order public.orders;
  v_next_method text;
  v_ref text;
  v_proof text;
begin
  select * into v_order from public.orders where id = p_order_id;
  if not found then
    raise exception 'Order not found' using errcode = 'P0002';
  end if;

  if v_order.rider_id <> auth.uid() and not private.has_platform_role('admin') then
    raise exception 'Only assigned rider can complete delivery' using errcode = '42501';
  end if;

  if v_order.status <> 'out_for_delivery' then
    raise exception 'Order is not out for delivery' using errcode = '22023';
  end if;

  if v_order.handshake_pin <> btrim(p_pin) then
    raise exception 'Invalid delivery handshake PIN' using errcode = '22023';
  end if;

  v_next_method := coalesce(nullif(btrim(p_payment_method), ''), v_order.payment_method);
  v_ref := nullif(btrim(p_payment_reference_number), '');
  v_proof := nullif(btrim(p_payment_proof_url), '');

  if v_next_method = 'instapay_qr' then
    if v_ref is null or length(v_ref) < 6 then
      raise exception 'Please enter a valid InstaPay Reference Number (at least 6 characters)' using errcode = '22023';
    end if;
  end if;

  update public.orders
  set
    status = 'delivered',
    delivered_at = coalesce(delivered_at, now()),
    payment_method = v_next_method,
    payment_reference_number = coalesce(v_ref, payment_reference_number),
    payment_proof_url = coalesce(v_proof, payment_proof_url)
  where id = p_order_id
  returning * into v_order;

  return v_order;
end;
$$;

revoke all on function public.complete_delivery_with_pin(uuid, text, text, text, text) from public, anon, authenticated;
grant execute on function public.complete_delivery_with_pin(uuid, text, text, text, text) to authenticated;
