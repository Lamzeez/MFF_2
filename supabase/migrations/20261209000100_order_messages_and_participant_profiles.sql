-- Persistent customer/courier chat for individual orders + participant profile visibility.
begin;

create table if not exists public.order_messages (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.orders(id) on delete cascade,
  sender_id uuid not null references public.profiles(id) on delete cascade,
  sender_name text not null check (char_length(btrim(sender_name)) between 1 and 120),
  sender_role text not null check (sender_role in ('customer', 'rider')),
  recipient_id uuid references public.profiles(id) on delete set null,
  message text not null check (char_length(btrim(message)) between 1 and 500),
  created_at timestamptz not null default now()
);

create index if not exists order_messages_order_created_idx
  on public.order_messages(order_id, created_at);

alter table public.order_messages enable row level security;
revoke all on public.order_messages from public, anon;
grant select, insert on public.order_messages to authenticated;

drop policy if exists order_messages_select on public.order_messages;
create policy order_messages_select
  on public.order_messages
  for select
  to authenticated
  using (
    exists (
      select 1
      from public.orders o
      where o.id = order_messages.order_id
        and (
          o.customer_id = (select auth.uid())
          or o.rider_id = (select auth.uid())
        )
    )
  );

drop policy if exists order_messages_insert on public.order_messages;
create policy order_messages_insert
  on public.order_messages
  for insert
  to authenticated
  with check (
    sender_id = (select auth.uid())
    and exists (
      select 1
      from public.orders o
      where o.id = order_messages.order_id
        and o.status = 'out_for_delivery'
        and (
          (
            order_messages.sender_role = 'customer'
            and o.customer_id = (select auth.uid())
          )
          or (
            order_messages.sender_role = 'rider'
            and o.rider_id = (select auth.uid())
          )
        )
    )
  );

drop policy if exists order_messages_update on public.order_messages;
create policy order_messages_update
  on public.order_messages
  for update
  to authenticated
  using (false)
  with check (false);

drop policy if exists order_messages_delete on public.order_messages;
create policy order_messages_delete
  on public.order_messages
  for delete
  to authenticated
  using (false);

-- Order participants need each other's display name + contact phone in order details.
drop policy if exists profiles_order_participant_read on public.profiles;
create policy profiles_order_participant_read
  on public.profiles
  for select
  to authenticated
  using (
    exists (
      select 1
      from public.orders o
      where (
          o.customer_id = profiles.id
          or o.rider_id = profiles.id
        )
        and (
          o.customer_id = (select auth.uid())
          or o.rider_id = (select auth.uid())
        )
    )
  );

do $$
begin
  if not exists (
    select 1
    from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'order_messages'
  ) then
    alter publication supabase_realtime add table public.order_messages;
  end if;
end $$;

commit;
