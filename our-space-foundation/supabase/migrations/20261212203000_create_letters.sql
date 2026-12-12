-- Love Notes & Open When Letters schema, RLS, and secure unlock enforcement

create table if not exists public.letters (
  id uuid primary key default gen_random_uuid(),
  space_id uuid not null references public.spaces(id) on delete cascade,
  sender_id uuid not null references auth.users(id) on delete cascade,
  recipient_id uuid references auth.users(id) on delete set null,
  sender_name text not null check (length(btrim(sender_name)) > 0),
  category text not null check (
    category in (
      'miss_me',
      'sad',
      'happy',
      'motivation',
      'cant_sleep',
      'just_because'
    )
  ),
  title text not null check (length(btrim(title)) > 0 and char_length(title) <= 160),
  unlock_at timestamptz,
  read_at timestamptz,
  created_at timestamptz not null default now(),
  constraint letters_distinct_members check (recipient_id is null or recipient_id <> sender_id)
);

-- Keep the letter body in a separate RLS-protected table so locked letters
-- cannot be read before unlock_at via direct table/REST queries.
create table if not exists public.letter_bodies (
  letter_id uuid primary key references public.letters(id) on delete cascade,
  body text not null check (length(btrim(body)) > 0 and char_length(body) <= 10000)
);

create index if not exists letters_space_created_at_idx
  on public.letters (space_id, created_at desc);

create index if not exists letters_recipient_unread_idx
  on public.letters (space_id, recipient_id, read_at);

alter table public.letters enable row level security;
alter table public.letter_bodies enable row level security;

revoke all on public.letters from anon, authenticated;
revoke all on public.letter_bodies from anon, authenticated;
grant select on public.letters to authenticated;
grant select on public.letter_bodies to authenticated;

create policy "Space members can read letter envelopes"
  on public.letters
  for select
  to authenticated
  using (public.is_space_member(space_id));

create policy "Space members can read unlocked letter bodies"
  on public.letter_bodies
  for select
  to authenticated
  using (
    exists (
      select 1
      from public.letters l
      where l.id = letter_bodies.letter_id
        and public.is_space_member(l.space_id)
        and (l.sender_id = auth.uid() or l.recipient_id = auth.uid())
        and (l.unlock_at is null or l.unlock_at <= now())
    )
  );

create or replace function public.send_letter(
  p_space_id uuid,
  p_recipient_id uuid,
  p_category text,
  p_title text,
  p_body text,
  p_unlock_at timestamptz default null
)
returns public.letters
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_sender_name text;
  v_recipient_id uuid;
  v_title text := btrim(coalesce(p_title, ''));
  v_body text := btrim(coalesce(p_body, ''));
  v_letter public.letters;
begin
  if v_uid is null then
    raise exception 'Authentication required';
  end if;

  if not public.is_space_member(p_space_id) then
    raise exception 'You are not a member of this space';
  end if;

  if length(v_title) = 0 or char_length(v_title) > 160 then
    raise exception 'Title must be between 1 and 160 characters';
  end if;

  if length(v_body) = 0 or char_length(v_body) > 10000 then
    raise exception 'Body must be between 1 and 10000 characters';
  end if;

  if p_category not in ('miss_me', 'sad', 'happy', 'motivation', 'cant_sleep', 'just_because') then
    raise exception 'Invalid letter category';
  end if;

  -- Resolve sender name strictly from the authenticated user's profile
  select coalesce(
    nullif(btrim(p.display_name), ''),
    nullif(btrim(auth.jwt() ->> 'email'), ''),
    'Our space member'
  )
  into v_sender_name
  from public.profiles p
  where p.id = v_uid;

  if v_sender_name is null then
    v_sender_name := coalesce(nullif(btrim(auth.jwt() ->> 'email'), ''), 'Our space member');
  end if;

  -- Resolve and verify recipient inside the same space
  if p_recipient_id is not null then
    if p_recipient_id = v_uid then
      raise exception 'Recipient must be the other space member';
    end if;

    if not exists (
      select 1
      from public.space_members sm
      where sm.space_id = p_space_id
        and sm.user_id = p_recipient_id
    ) then
      raise exception 'Recipient is not a member of this space';
    end if;

    v_recipient_id := p_recipient_id;
  else
    select sm.user_id
    into v_recipient_id
    from public.space_members sm
    where sm.space_id = p_space_id
      and sm.user_id <> v_uid
    order by sm.joined_at asc
    limit 1;
  end if;

  insert into public.letters (
    space_id,
    sender_id,
    recipient_id,
    sender_name,
    category,
    title,
    unlock_at
  )
  values (
    p_space_id,
    v_uid,
    v_recipient_id,
    v_sender_name,
    p_category,
    v_title,
    p_unlock_at
  )
  returning * into v_letter;

  insert into public.letter_bodies (letter_id, body)
  values (v_letter.id, v_body);

  return v_letter;
end;
$$;

create or replace function public.open_letter(p_letter_id uuid)
returns table (
  id uuid,
  space_id uuid,
  sender_id uuid,
  recipient_id uuid,
  sender_name text,
  category text,
  title text,
  body text,
  unlock_at timestamptz,
  read_at timestamptz,
  created_at timestamptz
)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_letter public.letters;
  v_body text;
begin
  if v_uid is null then
    raise exception 'Authentication required';
  end if;

  select *
  into v_letter
  from public.letters l
  where l.id = p_letter_id;

  if not found then
    raise exception 'Letter not found';
  end if;

  if not public.is_space_member(v_letter.space_id) then
    raise exception 'Access denied';
  end if;

  if v_uid <> v_letter.sender_id
     and (v_letter.recipient_id is null or v_uid <> v_letter.recipient_id) then
    raise exception 'Access denied';
  end if;

  if v_letter.unlock_at is not null and v_letter.unlock_at > now() then
    raise exception 'LETTER_LOCKED';
  end if;

  if v_uid = v_letter.recipient_id and v_letter.read_at is null then
    update public.letters l
    set read_at = now()
    where l.id = v_letter.id
    returning * into v_letter;
  end if;

  select lb.body
  into v_body
  from public.letter_bodies lb
  where lb.letter_id = v_letter.id;

  return query
  select
    v_letter.id,
    v_letter.space_id,
    v_letter.sender_id,
    v_letter.recipient_id,
    v_letter.sender_name,
    v_letter.category,
    v_letter.title,
    coalesce(v_body, ''),
    v_letter.unlock_at,
    v_letter.read_at,
    v_letter.created_at;
end;
$$;

revoke all on function public.send_letter(uuid, uuid, text, text, text, timestamptz) from public;
grant execute on function public.send_letter(uuid, uuid, text, text, text, timestamptz) to authenticated;

revoke all on function public.open_letter(uuid) from public;
grant execute on function public.open_letter(uuid) to authenticated;

do $$
begin
  if exists (
    select 1 from pg_publication where pubname = 'supabase_realtime'
  ) and not exists (
    select 1
    from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'letters'
  ) then
    alter publication supabase_realtime add table public.letters;
  end if;
end
$$;
