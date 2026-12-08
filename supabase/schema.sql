-- Secret Santa Database Schema & Secure RPCs for Supabase
-- Run this entire script in your Supabase Project -> SQL Editor.

-- 1. Tables
create table if not exists public.parties (
  id uuid primary key default gen_random_uuid(),
  code text unique not null,
  name text not null,
  budget text not null,
  date_note text not null default '',
  max_members int not null check (max_members >= 3 and max_members <= 30),
  status text not null default 'lobby' check (status in ('lobby', 'review', 'started')),
  host_token uuid not null default gen_random_uuid(),
  created_at timestamptz not null default now()
);

-- Upgrade parties created before the private assignment review flow.
alter table public.parties drop constraint if exists parties_status_check;
alter table public.parties add constraint parties_status_check
  check (status in ('lobby', 'review', 'started'));

create table if not exists public.participants (
  id uuid primary key default gen_random_uuid(),
  party_id uuid not null references public.parties(id) on delete cascade,
  auth_user_id uuid references auth.users(id) on delete set null,
  name text not null,
  pin text not null,
  hint text not null default '',
  is_host boolean not null default false,
  participant_token uuid not null default gen_random_uuid(),
  created_at timestamptz not null default now()
);

alter table public.participants add column if not exists auth_user_id uuid references auth.users(id) on delete set null;
create unique index if not exists participants_party_auth_user_idx
  on public.participants (party_id, auth_user_id) where auth_user_id is not null;

create unique index if not exists participants_party_name_idx
  on public.participants (party_id, lower(name));

create table if not exists public.assignments (
  id uuid primary key default gen_random_uuid(),
  party_id uuid not null references public.parties(id) on delete cascade,
  giver_id uuid not null references public.participants(id) on delete cascade,
  recipient_id uuid not null references public.participants(id) on delete cascade,
  unique (party_id, giver_id),
  unique (party_id, recipient_id)
);

-- 2. Lock down direct table access via Row Level Security
-- Clients interact exclusively through the SECURITY DEFINER functions below
-- so nobody can read other people's Secret Santa assignments, PINs, or tokens.
alter table public.parties enable row level security;
alter table public.participants enable row level security;
alter table public.assignments enable row level security;

-- 3. Helper: Generate a readable 6-character party code
create or replace function public._generate_party_code()
returns text
language plpgsql
as $$
declare
  chars text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  result text := '';
  i int;
begin
  loop
    result := '';
    for i in 1..6 loop
      result := result || substr(chars, floor(random() * length(chars) + 1)::int, 1);
    end loop;
    exit when not exists (select 1 from public.parties where code = result);
  end loop;
  return result;
end;
$$;

-- 4. RPC: Create a new party (host is automatically included as Member #1)
create or replace function public.create_party(
  p_name text,
  p_budget text,
  p_date_note text,
  p_max_members int,
  p_host_name text,
  p_host_pin text,
  p_host_hint text default ''
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_code text;
  v_party public.parties;
  v_host public.participants;
begin
  if auth.uid() is null then
    raise exception 'Sign in with Google before creating a party.';
  end if;
  if length(trim(coalesce(p_name, ''))) < 1 then
    raise exception 'Party name is required.';
  end if;
  if length(trim(coalesce(p_budget, ''))) < 1 then
    raise exception 'Budget is required.';
  end if;
  if p_max_members < 3 or p_max_members > 30 then
    raise exception 'Number of members must be between 3 and 30.';
  end if;
  if length(trim(coalesce(p_host_name, ''))) < 1 then
    raise exception 'Your name is required.';
  end if;
  v_code := public._generate_party_code();

  insert into public.parties (code, name, budget, date_note, max_members)
  values (v_code, trim(p_name), trim(p_budget), trim(coalesce(p_date_note, '')), p_max_members)
  returning * into v_party;

  insert into public.participants (party_id, auth_user_id, name, pin, hint, is_host)
  values (v_party.id, auth.uid(), trim(p_host_name), gen_random_uuid()::text, trim(coalesce(p_host_hint, '')), true)
  returning * into v_host;

  return jsonb_build_object(
    'party_id', v_party.id,
    'party_code', v_party.code,
    'participant_id', v_host.id,
    'participant_token', v_host.participant_token,
    'host_token', v_party.host_token,
    'is_host', true
  );
end;
$$;

-- 5. RPC: Join an existing party (or rejoin with matching name + PIN)
create or replace function public.join_or_rejoin_party(
  p_code text,
  p_name text,
  p_pin text,
  p_hint text default ''
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_party public.parties;
  v_participant public.participants;
  v_count int;
begin
  if auth.uid() is null then
    raise exception 'Sign in with Google before joining a party.';
  end if;
  select * into v_party
  from public.parties
  where code = upper(trim(coalesce(p_code, '')));

  if not found then
    raise exception 'Party not found. Double-check the party code.';
  end if;

  if length(trim(coalesce(p_name, ''))) < 1 then
    raise exception 'Please enter your name.';
  end if;

  -- Reopen a participant already linked to this Google account.
  select * into v_participant
  from public.participants
  where party_id = v_party.id and auth_user_id = auth.uid();
  if found then
    update public.participants set hint = trim(coalesce(p_hint, '')) where id = v_participant.id;
    return jsonb_build_object(
      'party_id', v_party.id,
      'party_code', v_party.code,
      'participant_id', v_participant.id,
      'participant_token', v_participant.participant_token,
      'host_token', case when v_participant.is_host then v_party.host_token else null end,
      'is_host', v_participant.is_host
    );
  end if;

  -- Check if this friend already joined
  select * into v_participant
  from public.participants
  where party_id = v_party.id and lower(name) = lower(trim(p_name));

  if found then
    if v_participant.auth_user_id is not null then
      raise exception 'That party name is linked to another Google account.';
    end if;
    if length(trim(coalesce(p_pin, ''))) <> 4 or v_participant.pin <> trim(p_pin) then
      raise exception 'That name is already in this party. Enter its old PIN to link it to your Google account.';
    end if;

    update public.participants set auth_user_id = auth.uid() where id = v_participant.id;

    return jsonb_build_object(
      'party_id', v_party.id,
      'party_code', v_party.code,
      'participant_id', v_participant.id,
      'participant_token', v_participant.participant_token,
      'host_token', case when v_participant.is_host then v_party.host_token else null end,
      'is_host', v_participant.is_host
    );
  end if;

  -- New participant joining
  if v_party.status <> 'lobby' then
    raise exception 'This party has already started and locked in its participants.';
  end if;

  select count(*) into v_count
  from public.participants
  where party_id = v_party.id;

  if v_count >= v_party.max_members then
    raise exception 'This party is already full (%/% members).', v_count, v_party.max_members;
  end if;

  insert into public.participants (party_id, auth_user_id, name, pin, hint, is_host)
  values (v_party.id, auth.uid(), trim(p_name), gen_random_uuid()::text, trim(coalesce(p_hint, '')), false)
  returning * into v_participant;

  return jsonb_build_object(
    'party_id', v_party.id,
    'party_code', v_party.code,
    'participant_id', v_participant.id,
    'participant_token', v_participant.participant_token,
    'host_token', null,
    'is_host', false
  );
end;
$$;

-- 6. RPC: Fetch party lobby & ONLY the caller's own Secret Santa match
drop function if exists public.get_party_state(text, uuid);
drop function if exists public.get_party_state(text, uuid, text, text);
create or replace function public.get_party_state(
  p_code text,
  p_participant_token uuid
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_party public.parties;
  v_me public.participants;
  v_members jsonb;
  v_recipient public.participants;
  v_assignment jsonb := null;
  v_review_assignments jsonb := null;
  v_is_reviewer boolean := false;
begin
  select * into v_party
  from public.parties
  where code = upper(trim(coalesce(p_code, '')));

  if not found then
    raise exception 'Party not found or was deleted.';
  end if;

  select * into v_me
  from public.participants
  where party_id = v_party.id and participant_token = p_participant_token;

  if not found then
    raise exception 'Session expired. Please rejoin with your name, party code, and PIN.';
  end if;
  if v_me.auth_user_id is distinct from auth.uid() then
    raise exception 'This party session belongs to a different Google account. Rejoin with your account.';
  end if;

  v_is_reviewer := lower(trim(coalesce(auth.jwt() ->> 'email', ''))) = 'sugesharshan2020@gmail.com';

  select coalesce(jsonb_agg(
    jsonb_build_object(
      'id', p.id,
      'name', p.name,
      'hint', p.hint,
      'is_host', p.is_host
    ) order by p.created_at asc
  ), '[]'::jsonb)
  into v_members
  from public.participants p
  where p.party_id = v_party.id;

  if v_party.status = 'started' then
    select r.* into v_recipient
    from public.assignments a
    join public.participants r on r.id = a.recipient_id
    where a.party_id = v_party.id and a.giver_id = v_me.id;

    if found then
      v_assignment := jsonb_build_object(
        'recipient_name', v_recipient.name,
        'recipient_hint', v_recipient.hint
      );
    end if;
  end if;

  if v_party.status = 'review' and v_is_reviewer then
    select coalesce(jsonb_agg(jsonb_build_object(
      'giver_id', a.giver_id,
      'giver_name', giver.name,
      'recipient_id', a.recipient_id,
      'recipient_name', recipient.name
    ) order by giver.created_at asc), '[]'::jsonb)
    into v_review_assignments
    from public.assignments a
    join public.participants giver on giver.id = a.giver_id
    join public.participants recipient on recipient.id = a.recipient_id
    where a.party_id = v_party.id;
  end if;

  return jsonb_build_object(
    'party', jsonb_build_object(
      'code', v_party.code,
      'name', v_party.name,
      'budget', v_party.budget,
      'date_note', v_party.date_note,
      'max_members', v_party.max_members,
      'status', v_party.status
    ),
    'me', jsonb_build_object(
      'id', v_me.id,
      'name', v_me.name,
      'hint', v_me.hint,
      'is_host', v_me.is_host
    ),
    'members', v_members,
    'my_assignment', v_assignment,
    'can_review_assignments', v_is_reviewer and v_party.status = 'review',
    'review_assignments', v_review_assignments
  );
end;
$$;

-- 7. RPC: Update your own wish / gift hint
create or replace function public.update_my_hint(
  p_code text,
  p_participant_token uuid,
  p_hint text
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_party_id uuid;
begin
  select id into v_party_id
  from public.parties
  where code = upper(trim(coalesce(p_code, '')));

  if not found then
    raise exception 'Party not found.';
  end if;

  update public.participants
  set hint = trim(coalesce(p_hint, ''))
  where party_id = v_party_id and participant_token = p_participant_token and auth_user_id = auth.uid();
end;
$$;

-- 8. RPC: Host locks in participants and draws Secret Santa matches
create or replace function public.start_party(
  p_code text,
  p_host_token uuid
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_party public.parties;
  v_ids uuid[];
  v_n int;
  v_i int;
begin
  select * into v_party
  from public.parties
  where code = upper(trim(coalesce(p_code, '')));

  if not found then
    raise exception 'Party not found.';
  end if;

  if v_party.host_token <> p_host_token then
    raise exception 'Only the host can start the party.';
  end if;
  if not exists (
    select 1 from public.participants p
    where p.party_id = v_party.id and p.is_host and p.auth_user_id = auth.uid()
  ) then
    raise exception 'Only the host Google account can start the party.';
  end if;

  if v_party.status <> 'lobby' then
    return;
  end if;

  select array_agg(id order by random()) into v_ids
  from public.participants
  where party_id = v_party.id;

  v_n := coalesce(array_length(v_ids, 1), 0);
  if v_n < 3 then
    raise exception 'At least 3 members must join before starting.';
  end if;

  -- Cyclic shift over a random permutation guarantees a valid derangement
  for v_i in 1..v_n loop
    insert into public.assignments (party_id, giver_id, recipient_id)
    values (
      v_party.id,
      v_ids[v_i],
      v_ids[(v_i % v_n) + 1]
    );
  end loop;

  update public.parties
  set status = case
    when lower(trim(coalesce(auth.jwt() ->> 'email', ''))) = 'sugesharshan2020@gmail.com' then 'review'
    else 'started'
  end
  where id = v_party.id;
end;
$$;

-- 8a. Private reviewer edits the proposed draw, then publishes it for members.
drop function if exists public.review_party_assignments(text, uuid, jsonb, boolean);
drop function if exists public.review_party_assignments(text, text, text, jsonb, boolean);
create or replace function public.review_party_assignments(
  p_code text,
  p_assignments jsonb,
  p_approve boolean
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_party public.parties;
  v_member_count int;
  v_row_count int;
  v_distinct_givers int;
  v_distinct_recipients int;
begin
  select * into v_party from public.parties
  where code = upper(trim(coalesce(p_code, '')));
  if not found then raise exception 'Party not found.'; end if;

  if lower(trim(coalesce(auth.jwt() ->> 'email', ''))) <> 'sugesharshan2020@gmail.com' then
    raise exception 'Reviewer sign-in is not authorized.';
  end if;
  if v_party.status <> 'review' then
    raise exception 'Assignments are not waiting for review.';
  end if;

  select count(*) into v_member_count from public.participants where party_id = v_party.id;
  if jsonb_typeof(p_assignments) <> 'array' or jsonb_array_length(p_assignments) <> v_member_count then
    raise exception 'There must be one assignment for each member.';
  end if;

  select count(*), count(distinct (item->>'giver_id')), count(distinct (item->>'recipient_id'))
  into v_row_count, v_distinct_givers, v_distinct_recipients
  from jsonb_array_elements(p_assignments) item;
  if v_row_count <> v_member_count or v_distinct_givers <> v_member_count or v_distinct_recipients <> v_member_count then
    raise exception 'Each member must give and receive exactly one gift.';
  end if;

  if exists (
    select 1 from jsonb_array_elements(p_assignments) item
    where item->>'giver_id' = item->>'recipient_id'
      or not exists (select 1 from public.participants p where p.id = (item->>'giver_id')::uuid and p.party_id = v_party.id)
      or not exists (select 1 from public.participants p where p.id = (item->>'recipient_id')::uuid and p.party_id = v_party.id)
  ) then
    raise exception 'Assignments must be valid members and nobody can draw themselves.';
  end if;

  delete from public.assignments where party_id = v_party.id;
  insert into public.assignments (party_id, giver_id, recipient_id)
  select v_party.id, (item->>'giver_id')::uuid, (item->>'recipient_id')::uuid
  from jsonb_array_elements(p_assignments) item;

  if p_approve then
    update public.parties set status = 'started' where id = v_party.id;
  end if;
end;
$$;

-- 9. RPC: Host deletes a party
create or replace function public.delete_party(
  p_code text,
  p_host_token uuid
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_party public.parties;
begin
  select * into v_party
  from public.parties
  where code = upper(trim(coalesce(p_code, '')));

  if not found then
    raise exception 'Party not found.';
  end if;

  if v_party.host_token <> p_host_token then
    raise exception 'Only the host can delete this party.';
  end if;
  if not exists (
    select 1 from public.participants p
    where p.party_id = v_party.id and p.is_host and p.auth_user_id = auth.uid()
  ) then
    raise exception 'Only the host Google account can delete this party.';
  end if;

  delete from public.parties where id = v_party.id;
end;
$$;

-- Grant execute permissions to anon & authenticated roles
grant execute on function public.create_party(text, text, text, int, text, text, text) to anon, authenticated;
grant execute on function public.join_or_rejoin_party(text, text, text, text) to anon, authenticated;
grant execute on function public.get_party_state(text, uuid) to anon, authenticated;
grant execute on function public.update_my_hint(text, uuid, text) to anon, authenticated;
grant execute on function public.start_party(text, uuid) to anon, authenticated;
grant execute on function public.review_party_assignments(text, jsonb, boolean) to anon, authenticated;
grant execute on function public.delete_party(text, uuid) to anon, authenticated;
