-- Allow removing gallery photos even when over plan limit,
-- and cap effective gallery limit to Basic (3) when subscription_status = 'expired'.

create or replace function public.enforce_store_gallery_limit()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_limit integer;
  v_effective_tier text;
begin
  if new.gallery_urls is null then
    new.gallery_urls := '{}'::text[];
  end if;

  if tg_op = 'UPDATE' then
    if new.gallery_urls is not distinct from old.gallery_urls then
      return new;
    end if;
    -- Always allow removing or keeping the same number of photos when over limit
    if cardinality(new.gallery_urls) <= cardinality(coalesce(old.gallery_urls, '{}'::text[])) then
      return new;
    end if;
  end if;

  if coalesce(new.subscription_status::text, 'trial') = 'expired' then
    v_effective_tier := 'basic';
  else
    v_effective_tier := coalesce(new.subscription_tier, 'basic');
  end if;

  v_limit := case v_effective_tier
    when 'commercial' then 40
    when 'standard' then 10
    else 3
  end;

  if cardinality(new.gallery_urls) > v_limit then
    raise exception 'Your current plan allows up to % gallery photos. Upgrade or renew your plan to add more.', v_limit
      using errcode = '22023';
  end if;

  return new;
end;
$$;
