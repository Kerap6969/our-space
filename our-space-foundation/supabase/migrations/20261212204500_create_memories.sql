-- Memories table, RLS policies, Realtime publication, and private Storage bucket policies

create table if not exists public.memories (
  id uuid primary key default gen_random_uuid(),
  space_id uuid not null references public.spaces(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  title text not null check (length(btrim(title)) > 0 and char_length(title) <= 160),
  description text check (description is null or char_length(description) <= 5000),
  image_path text,
  memory_date date not null default current_date,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint memories_image_path_prefix check (
    image_path is null
    or image_path like (space_id::text || '/' || user_id::text || '/%')
  )
);

create index if not exists memories_space_date_idx
  on public.memories (space_id, memory_date desc, created_at desc);

create or replace function public.set_memories_updated_at()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if new.space_id <> old.space_id or new.user_id <> old.user_id then
    raise exception 'Cannot reassign memory ownership or space';
  end if;
  new.updated_at := now();
  return new;
end;
$$;

drop trigger if exists memories_set_updated_at on public.memories;
create trigger memories_set_updated_at
  before update on public.memories
  for each row
  execute function public.set_memories_updated_at();

alter table public.memories enable row level security;

revoke all on public.memories from anon, authenticated;
grant select, insert, update, delete on public.memories to authenticated;

create policy "Space members can read memories"
  on public.memories
  for select
  to authenticated
  using (public.is_space_member(space_id));

create policy "Users can create their own memories in their space"
  on public.memories
  for insert
  to authenticated
  with check (
    user_id = auth.uid()
    and public.is_space_member(space_id)
  );

create policy "Users can update their own memories"
  on public.memories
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

create policy "Users can delete their own memories"
  on public.memories
  for delete
  to authenticated
  using (
    user_id = auth.uid()
    and public.is_space_member(space_id)
  );

-- Private Storage bucket for memory photos (never public)
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'memories',
  'memories',
  false,
  10485760,
  array['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/heic', 'image/heif']
)
on conflict (id) do update
  set public = false,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "Space members can read memory images" on storage.objects;
create policy "Space members can read memory images"
  on storage.objects
  for select
  to authenticated
  using (
    bucket_id = 'memories'
    and exists (
      select 1
      from public.space_members sm
      where sm.space_id::text = (storage.foldername(name))[1]
        and sm.user_id = auth.uid()
    )
  );

drop policy if exists "Users can upload memory images to their space folder" on storage.objects;
create policy "Users can upload memory images to their space folder"
  on storage.objects
  for insert
  to authenticated
  with check (
    bucket_id = 'memories'
    and (storage.foldername(name))[2] = auth.uid()::text
    and exists (
      select 1
      from public.space_members sm
      where sm.space_id::text = (storage.foldername(name))[1]
        and sm.user_id = auth.uid()
    )
  );

drop policy if exists "Users can update their own memory images" on storage.objects;
create policy "Users can update their own memory images"
  on storage.objects
  for update
  to authenticated
  using (
    bucket_id = 'memories'
    and (storage.foldername(name))[2] = auth.uid()::text
    and exists (
      select 1
      from public.space_members sm
      where sm.space_id::text = (storage.foldername(name))[1]
        and sm.user_id = auth.uid()
    )
  )
  with check (
    bucket_id = 'memories'
    and (storage.foldername(name))[2] = auth.uid()::text
    and exists (
      select 1
      from public.space_members sm
      where sm.space_id::text = (storage.foldername(name))[1]
        and sm.user_id = auth.uid()
    )
  );

drop policy if exists "Users can delete their own memory images" on storage.objects;
create policy "Users can delete their own memory images"
  on storage.objects
  for delete
  to authenticated
  using (
    bucket_id = 'memories'
    and (storage.foldername(name))[2] = auth.uid()::text
    and exists (
      select 1
      from public.space_members sm
      where sm.space_id::text = (storage.foldername(name))[1]
        and sm.user_id = auth.uid()
    )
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
      and tablename = 'memories'
  ) then
    alter publication supabase_realtime add table public.memories;
  end if;
end
$$;
