-- OUR SPACE initial schema
-- Run this in Supabase SQL Editor after creating your project.
-- Create exactly two Auth users manually in Supabase Dashboard > Authentication > Users.
-- Then insert their IDs into space_members below.

create extension if not exists pgcrypto;

create table if not exists public.spaces (
  id uuid primary key default gen_random_uuid(),
  name text not null default 'OUR SPACE',
  created_at timestamptz not null default now()
);

create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  username text not null unique,
  display_name text not null,
  avatar_url text,
  created_at timestamptz not null default now()
);

create table if not exists public.space_members (
  space_id uuid not null references public.spaces(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  role text not null check (role in ('admin','member')),
  joined_at timestamptz not null default now(),
  primary key (space_id, user_id),
  unique (user_id)
);

-- Shared diary only. Both members can read and create entries.
create table if not exists public.diary_entries (
  id uuid primary key default gen_random_uuid(),
  space_id uuid not null references public.spaces(id) on delete cascade,
  author_id uuid not null references auth.users(id),
  title text not null,
  body text not null,
  entry_date date not null default current_date,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.pet_state (
  space_id uuid primary key references public.spaces(id) on delete cascade,
  pet_name text not null default 'Mochi',
  level integer not null default 1 check (level >= 1),
  experience integer not null default 0 check (experience >= 0),
  hunger integer not null default 80 check (hunger between 0 and 100),
  happiness integer not null default 80 check (happiness between 0 and 100),
  energy integer not null default 80 check (energy between 0 and 100),
  updated_at timestamptz not null default now()
);

create or replace function public.is_space_member(target_space uuid)
returns boolean
language sql stable security definer
set search_path = public
as $$
  select exists (
    select 1 from public.space_members sm
    where sm.space_id = target_space and sm.user_id = auth.uid()
  );
$$;

alter table public.profiles enable row level security;
alter table public.spaces enable row level security;
alter table public.space_members enable row level security;
alter table public.diary_entries enable row level security;
alter table public.pet_state enable row level security;

create policy "Members can read own space" on public.spaces
for select to authenticated using (public.is_space_member(id));

create policy "Members can read space membership" on public.space_members
for select to authenticated using (public.is_space_member(space_id));

create policy "Members can read each other's profile" on public.profiles
for select to authenticated using (
  exists (select 1 from public.space_members sm
    where sm.user_id = profiles.id and public.is_space_member(sm.space_id))
);

create policy "Members can read shared diary" on public.diary_entries
for select to authenticated using (public.is_space_member(space_id));

create policy "Members can add shared diary" on public.diary_entries
for insert to authenticated with check (
  author_id = auth.uid() and public.is_space_member(space_id)
);

create policy "Members can edit shared diary" on public.diary_entries
for update to authenticated using (public.is_space_member(space_id))
with check (public.is_space_member(space_id));

create policy "Members can delete shared diary" on public.diary_entries
for delete to authenticated using (public.is_space_member(space_id));

create policy "Members can read shared pet" on public.pet_state
for select to authenticated using (public.is_space_member(space_id));

create policy "Members can update shared pet" on public.pet_state
for update to authenticated using (public.is_space_member(space_id))
with check (public.is_space_member(space_id));

-- IMPORTANT:
-- Do not expose service_role keys in the browser.
-- Admin-only creation of the second user must be done from Supabase Dashboard
-- or a trusted server/Edge Function, never from a public frontend form.
-- Enforce the two-member limit when provisioning users (trusted admin workflow).
