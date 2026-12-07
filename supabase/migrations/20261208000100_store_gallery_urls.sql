-- Add gallery_urls column to public.stores with plan-based limit enforcement
-- Basic: 3 photos, Standard: 10 photos, Commercial: 40 photos

alter table public.stores
  add column if not exists gallery_urls text[] not null default '{}'::text[];

alter table public.stores
  drop constraint if exists stores_gallery_urls_max_chk;

alter table public.stores
  add constraint stores_gallery_urls_max_chk
  check (cardinality(gallery_urls) <= 40);

create or replace function public.enforce_store_gallery_limit()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_limit integer;
begin
  if new.gallery_urls is null then
    new.gallery_urls := '{}'::text[];
  end if;

  if tg_op = 'UPDATE' and new.gallery_urls is not distinct from old.gallery_urls then
    return new;
  end if;

  v_limit := case coalesce(new.subscription_tier, 'basic')
    when 'commercial' then 40
    when 'standard' then 10
    else 3
  end;

  if cardinality(new.gallery_urls) > v_limit then
    raise exception 'Your current plan allows up to % gallery photos. Upgrade your plan to add more.', v_limit
      using errcode = '22023';
  end if;

  return new;
end;
$$;

drop trigger if exists trg_enforce_store_gallery_limit on public.stores;
create trigger trg_enforce_store_gallery_limit
  before insert or update of gallery_urls on public.stores
  for each row
  execute function public.enforce_store_gallery_limit();
