-- Tax-by-Classification, Uncapped 3% Platform Fee, Large-Order Rider Handling, and Rider Platform Fee Remittance

-- 1. Store Tax Classification & BIR Form 2303 Verification
alter table public.stores
  add column if not exists tax_classification text not null default 'non_vat'
    check (tax_classification in ('non_vat', 'vat_registered')),
  add column if not exists tax_tin text,
  add column if not exists bir_cor_url text,
  add column if not exists tax_verified boolean not null default false;

-- 2. Order Tax, Platform Fee & Large-Order Rider Handling Snapshots
alter table public.orders
  add column if not exists tax_classification_snapshot text not null default 'non_vat',
  add column if not exists vat_centavos integer not null default 0 check (vat_centavos >= 0),
  add column if not exists net_of_vat_centavos integer not null default 0 check (net_of_vat_centavos >= 0),
  add column if not exists percentage_tax_memo_centavos integer not null default 0 check (percentage_tax_memo_centavos >= 0),
  add column if not exists platform_fee_centavos integer not null default 0 check (platform_fee_centavos >= 0),
  add column if not exists platform_fee_vat_centavos integer not null default 0 check (platform_fee_vat_centavos >= 0),
  add column if not exists large_order_fee_centavos integer not null default 0 check (large_order_fee_centavos >= 0),
  add column if not exists platform_fee_remitted boolean not null default false;

-- 3. Store Subscription Payment VAT Snapshot (RA 12023)
alter table public.store_subscription_payments
  add column if not exists vat_centavos integer not null default 0 check (vat_centavos >= 0);

-- 4. Update switch_order_to_pickup so platform_fee_centavos is preserved and large_order_fee_centavos resets to 0
create or replace function public.switch_order_to_pickup(p_order_id uuid)
returns public.orders
language plpgsql
security definer
set search_path = public
as $$
declare
  v_caller_id uuid := auth.uid();
  v_order public.orders%rowtype;
  v_new_total integer;
  v_next_notes text;
begin
  if v_caller_id is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;

  select *
  into v_order
  from public.orders
  where id = p_order_id
  for update;

  if not found then
    raise exception 'Order not found' using errcode = 'P0002';
  end if;

  if v_order.customer_id <> v_caller_id then
    raise exception 'Only the customer who placed this order can switch fulfillment' using errcode = '42501';
  end if;

  if v_order.fulfillment_type = 'pickup' then
    return v_order;
  end if;

  if v_order.rider_id is not null then
    raise exception 'A rider is already assigned to this delivery' using errcode = '22023';
  end if;

  if v_order.status not in ('placed', 'accepted', 'preparing', 'ready_for_pickup') then
    raise exception 'Order cannot be switched to pickup in its current status' using errcode = '22023';
  end if;

  v_new_total := greatest(
    0,
    coalesce(v_order.subtotal_centavos, 0)
      + coalesce(v_order.platform_fee_centavos, 0)
      - coalesce(v_order.discount_centavos, 0)
  );
  v_next_notes := trim(coalesce(v_order.notes, '') || ' [Customer switched to Self-Pickup]');

  update public.orders
  set fulfillment_type = 'pickup',
      delivery_fee_centavos = 0,
      large_order_fee_centavos = 0,
      total_centavos = v_new_total,
      delivery_address = 'Store Counter Pickup',
      notes = v_next_notes,
      updated_at = now()
  where id = p_order_id
  returning * into v_order;

  return v_order;
end;
$$;

revoke all on function public.switch_order_to_pickup(uuid) from public, anon;
grant execute on function public.switch_order_to_pickup(uuid) to authenticated;

-- 5. Rider Platform Fee InstaPay QR Remittances
create table if not exists public.rider_platform_fee_remittances (
  id uuid primary key default gen_random_uuid(),
  rider_id uuid not null references public.profiles(id) on delete cascade,
  amount_centavos integer not null check (amount_centavos > 0),
  order_ids uuid[] not null default '{}',
  payment_reference_number text not null,
  proof_url text not null,
  status text not null default 'pending'
    check (status in ('pending', 'approved', 'resubmission_requested', 'rejected')),
  admin_notes text,
  reviewed_by uuid references public.profiles(id) on delete set null,
  reviewed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_rider_platform_fee_remittances_rider
  on public.rider_platform_fee_remittances (rider_id, created_at desc);

create index if not exists idx_rider_platform_fee_remittances_status
  on public.rider_platform_fee_remittances (status, created_at desc);

alter table public.rider_platform_fee_remittances enable row level security;

drop policy if exists "Riders view own platform fee remittances" on public.rider_platform_fee_remittances;
create policy "Riders view own platform fee remittances"
  on public.rider_platform_fee_remittances
  for select
  to authenticated
  using (rider_id = auth.uid() or (select private.has_platform_role('admin')));

drop policy if exists "Riders submit own platform fee remittances" on public.rider_platform_fee_remittances;
create policy "Riders submit own platform fee remittances"
  on public.rider_platform_fee_remittances
  for insert
  to authenticated
  with check (rider_id = auth.uid());

drop policy if exists "Admins update platform fee remittances" on public.rider_platform_fee_remittances;
create policy "Admins update platform fee remittances"
  on public.rider_platform_fee_remittances
  for update
  to authenticated
  using ((select private.has_platform_role('admin')))
  with check ((select private.has_platform_role('admin')));

-- 6. Atomic Review RPC for Rider Platform Fee Remittances
create or replace function public.review_rider_platform_fee_remittance(
  p_remittance_id uuid,
  p_decision text,
  p_admin_notes text default null
)
returns public.rider_platform_fee_remittances
language plpgsql
security definer
set search_path = public, private
as $$
declare
  v_admin_id uuid := auth.uid();
  v_row public.rider_platform_fee_remittances%rowtype;
  v_clean_decision text := lower(trim(coalesce(p_decision, '')));
begin
  if not private.has_platform_role('admin') then
    raise exception 'Platform admin privileges required' using errcode = '42501';
  end if;

  if v_clean_decision not in ('approved', 'resubmission_requested', 'rejected') then
    raise exception 'Invalid review decision' using errcode = '22023';
  end if;

  select *
  into v_row
  from public.rider_platform_fee_remittances
  where id = p_remittance_id
  for update;

  if not found then
    raise exception 'Remittance submission not found' using errcode = 'P0002';
  end if;

  update public.rider_platform_fee_remittances
  set status = v_clean_decision,
      admin_notes = nullif(trim(coalesce(p_admin_notes, '')), ''),
      reviewed_by = v_admin_id,
      reviewed_at = now(),
      updated_at = now()
  where id = p_remittance_id
  returning * into v_row;

  if v_clean_decision = 'approved' and array_length(v_row.order_ids, 1) > 0 then
    update public.orders
    set platform_fee_remitted = true,
        updated_at = now()
    where id = any(v_row.order_ids)
      and rider_id = v_row.rider_id;
  end if;

  return v_row;
end;
$$;

revoke all on function public.review_rider_platform_fee_remittance(uuid, text, text) from public, anon;
grant execute on function public.review_rider_platform_fee_remittance(uuid, text, text) to authenticated;
