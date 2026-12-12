-- Mood Check-in table, constraints, RLS policies, and Realtime publication

create table if not exists public.moods (
  id uuid primary key default gen_random_uuid(),
  space_id uuid not null references public.spaces(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  mood text not null check (
    mood in (
      'great',
      'happy',
      'calm',
      'normal',
      'sad',
      'stressed',
      'tired',
      'loved'
    )
  ),
  note text check (note is null or char_length(note) <= 1000),
  mood_date date not null default current_date,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint moods_user_date_unique unique (user_id, mood_date)
);

create index if not exists moods_space_date_idx
  on public.moods (space_id, mood_date desc, updated_at desc);

create or replace function public.set_moods_updated_at()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if new.space_id <> old.space_id or new.user_id <> old.user_id then
    raise exception 'Cannot reassign mood ownership or space';
  end if;
  new.updated_at := now();
  return new;
end;
$$;

drop trigger if exists moods_set_updated_at on public.moods;
create trigger moods_set_updated_at
  before update on public.moods
  for each row
  execute function public.set_moods_updated_at();

alter table public.moods enable row level security;

revoke all on public.moods from anon, authenticated;
grant select, insert, update on public.moods to authenticated;

create policy "Space members can read moods"
  on public.moods
  for select
  to authenticated
  using (public.is_space_member(space_id));

create policy "Users can create their own moods in their space"
  on public.moods
  for insert
  to authenticated
  with check (
    user_id = auth.uid()
    and public.is_space_member(space_id)
  );

create policy "Users can update their own moods in their space"
  on public.moods
  for update
  to authenticated
  using (
    user_id = auth.uid()
    and public.is_space_member(space_id)
  )
  with check (
    user_id = auth.uid()
    and public.is_space_member(space_id)
  );

do $$
begin
  if exists (
    select 1 from pg_publication where pubname = 'supabase_realtime'
  ) and not exists (
    select 1
    from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'moods'
  ) then
    alter publication supabase_realtime add table public.moods;
  end if;
end
$$;
