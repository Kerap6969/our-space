create table public.messages (
  id uuid primary key default gen_random_uuid(),
  space_id uuid not null references public.spaces(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  content text not null check (length(btrim(content)) > 0),
  created_at timestamptz not null default now()
);

create index messages_space_created_at_idx
  on public.messages (space_id, created_at);

alter table public.messages enable row level security;
grant select, insert on public.messages to authenticated;

create policy "Space members can read messages"
  on public.messages
  for select
  to authenticated
  using (public.is_space_member(space_id));

create policy "Space members can send their own messages"
  on public.messages
  for insert
  to authenticated
  with check (
    user_id = auth.uid()
    and public.is_space_member(space_id)
  );

do $$
begin
  if not exists (
    select 1 from pg_publication where pubname = 'supabase_realtime'
  ) then
    raise exception 'Supabase Realtime publication does not exist';
  end if;

  if not exists (
    select 1
    from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'messages'
  ) then
    alter publication supabase_realtime add table public.messages;
  end if;
end
$$;
