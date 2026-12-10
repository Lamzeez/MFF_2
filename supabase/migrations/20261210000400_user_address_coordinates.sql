-- Pinned coordinates for per-user saved delivery addresses.
-- Additive only: two nullable columns on public.user_addresses so each
-- saved address can carry the exact dropoff pinpoint chosen on the map
-- (same StoreMapPicker behavior as the Store Admin store pin). Nullable
-- because legacy rows were saved before pinpoints existed; new rows from
-- the customer profile always send coordinates. Client keeps its
-- local-storage fallback, so the app works before this migration applies.

alter table public.user_addresses
  add column latitude double precision,
  add column longitude double precision;

alter table public.user_addresses
  add constraint user_addresses_latitude_range
    check (latitude is null or (latitude >= -90 and latitude <= 90)),
  add constraint user_addresses_longitude_range
    check (longitude is null or (longitude >= -180 and longitude <= 180)),
  add constraint user_addresses_coordinates_paired
    check ((latitude is null and longitude is null)
      or (latitude is not null and longitude is not null));
