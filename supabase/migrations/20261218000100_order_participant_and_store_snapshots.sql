-- Freeze store and participant metadata on public.orders at placement / rider
-- assignment so later store-pin or profile edits do not mutate historical or
-- active Delivery Tracker views.

alter table public.orders
  add column if not exists store_name_snapshot text,
  add column if not exists store_address_snapshot text,
  add column if not exists store_phone_snapshot text,
  add column if not exists store_latitude_snapshot double precision,
  add column if not exists store_longitude_snapshot double precision,
  add column if not exists customer_name_snapshot text,
  add column if not exists rider_name_snapshot text,
  add column if not exists rider_phone_snapshot text;

-- Backfill existing orders once from current store / profile records where missing.
update public.orders o
set
  store_name_snapshot = coalesce(o.store_name_snapshot, s.name),
  store_address_snapshot = coalesce(o.store_address_snapshot, s.address_text),
  store_phone_snapshot = coalesce(o.store_phone_snapshot, s.public_phone),
  store_latitude_snapshot = coalesce(
    o.store_latitude_snapshot,
    case when s.location is not null then extensions.st_y(s.location::extensions.geometry) else null end
  ),
  store_longitude_snapshot = coalesce(
    o.store_longitude_snapshot,
    case when s.location is not null then extensions.st_x(s.location::extensions.geometry) else null end
  ),
  customer_name_snapshot = coalesce(
    o.customer_name_snapshot,
    (select cp.display_name from public.profiles cp where cp.id = o.customer_id)
  ),
  rider_name_snapshot = coalesce(
    o.rider_name_snapshot,
    (select rp.display_name from public.profiles rp where rp.id = o.rider_id)
  ),
  rider_phone_snapshot = coalesce(
    o.rider_phone_snapshot,
    (select rp.contact_phone from public.profiles rp where rp.id = o.rider_id)
  )
from public.stores s
where o.store_id = s.id
  and (
    o.store_name_snapshot is null
    or o.store_latitude_snapshot is null
    or o.customer_name_snapshot is null
    or (o.rider_id is not null and o.rider_name_snapshot is null)
  );

create or replace function private.snapshot_order_store_and_participants()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_store_name text;
  v_store_address text;
  v_store_phone text;
  v_store_lat double precision;
  v_store_lng double precision;
  v_customer_name text;
  v_rider_name text;
  v_rider_phone text;
begin
  if tg_op = 'INSERT' then
    if new.store_id is not null then
      select
        s.name,
        s.address_text,
        s.public_phone,
        case when s.location is not null then extensions.st_y(s.location::extensions.geometry) else null end,
        case when s.location is not null then extensions.st_x(s.location::extensions.geometry) else null end
      into
        v_store_name,
        v_store_address,
        v_store_phone,
        v_store_lat,
        v_store_lng
      from public.stores s
      where s.id = new.store_id;

      new.store_name_snapshot := coalesce(new.store_name_snapshot, v_store_name);
      new.store_address_snapshot := coalesce(new.store_address_snapshot, v_store_address);
      new.store_phone_snapshot := coalesce(new.store_phone_snapshot, v_store_phone);
      new.store_latitude_snapshot := coalesce(new.store_latitude_snapshot, v_store_lat);
      new.store_longitude_snapshot := coalesce(new.store_longitude_snapshot, v_store_lng);
    end if;

    if new.customer_id is not null and new.customer_name_snapshot is null then
      select p.display_name
      into v_customer_name
      from public.profiles p
      where p.id = new.customer_id;

      new.customer_name_snapshot := v_customer_name;
    end if;

    if new.rider_id is not null then
      select p.display_name, p.contact_phone
      into v_rider_name, v_rider_phone
      from public.profiles p
      where p.id = new.rider_id;

      new.rider_name_snapshot := coalesce(new.rider_name_snapshot, v_rider_name);
      new.rider_phone_snapshot := coalesce(new.rider_phone_snapshot, v_rider_phone);
    end if;
  elsif tg_op = 'UPDATE' then
    if new.rider_id is distinct from old.rider_id then
      if new.rider_id is null then
        new.rider_name_snapshot := null;
        new.rider_phone_snapshot := null;
      else
        select p.display_name, p.contact_phone
        into v_rider_name, v_rider_phone
        from public.profiles p
        where p.id = new.rider_id;

        new.rider_name_snapshot := v_rider_name;
        new.rider_phone_snapshot := v_rider_phone;
      end if;
    end if;
  end if;

  return new;
end;
$$;

revoke all on function private.snapshot_order_store_and_participants() from public, anon, authenticated;

drop trigger if exists trg_snapshot_order_store_and_participants on public.orders;
create trigger trg_snapshot_order_store_and_participants
before insert or update on public.orders
for each row
execute function private.snapshot_order_store_and_participants();
