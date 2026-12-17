-- Steg 4, bit 1: quiz, lag och medlemmar.
-- Kör hela filen en gång i Supabase: SQL Editor -> New query -> klistra in -> Run.

-- 1. Tabellerna (samma som i ../schema.sql)
create table if not exists quizzes (
  id uuid primary key default gen_random_uuid(),
  title text not null,
  quiz_date date,
  join_code text unique not null,
  created_at timestamptz default now()
);

create table if not exists teams (
  id uuid primary key default gen_random_uuid(),
  quiz_id uuid not null references quizzes on delete cascade,
  name text not null check (length(name) between 1 and 40),
  join_code text unique not null,
  created_at timestamptz default now(),
  unique (quiz_id, name)
);

create table if not exists members (
  id uuid primary key default gen_random_uuid(),
  team_id uuid not null references teams on delete cascade,
  name text not null check (length(name) between 1 and 30),
  joined_at timestamptz not null default clock_timestamp(),
  last_seen timestamptz not null default now()
);
create index if not exists members_team_idx on members (team_id, joined_at);

-- 2. Behörigheter: alla får läsa, men bara skriva via funktionerna nedan.
alter table quizzes enable row level security;
alter table teams enable row level security;
alter table members enable row level security;

drop policy if exists "alla kan läsa" on quizzes;
drop policy if exists "alla kan läsa" on teams;
drop policy if exists "alla kan läsa" on members;
create policy "alla kan läsa" on quizzes for select using (true);
create policy "alla kan läsa" on teams for select using (true);
create policy "alla kan läsa" on members for select using (true);

grant select on quizzes, teams, members to anon, authenticated;

-- 3. Skapa lag: den som skapar blir första medlem, alltså kapten.
create or replace function create_team(p_quiz_code text, p_team_name text, p_member_name text)
returns json language plpgsql security definer set search_path = public as $$
declare
  q uuid; t teams; m members;
begin
  select id into q from quizzes where join_code = p_quiz_code;
  if q is null then raise exception 'Hittar inget quiz med koden %', p_quiz_code; end if;
  if coalesce(trim(p_team_name), '') = '' then raise exception 'Skriv ett lagnamn'; end if;
  if coalesce(trim(p_member_name), '') = '' then raise exception 'Skriv ditt namn'; end if;
  if exists (select 1 from teams where quiz_id = q and lower(name) = lower(trim(p_team_name))) then
    raise exception 'Lagnamnet är redan taget';
  end if;
  insert into teams (quiz_id, name, join_code)
    values (q, trim(p_team_name), substr(replace(gen_random_uuid()::text, '-', ''), 1, 8))
    returning * into t;
  insert into members (team_id, name) values (t.id, trim(p_member_name)) returning * into m;
  return json_build_object('team_id', t.id, 'member_id', m.id);
end $$;

-- 4. Gå med i ett lag via lagets QR-kod. Max 5 per lag.
create or replace function join_team(p_team_code text, p_member_name text)
returns json language plpgsql security definer set search_path = public as $$
declare
  t teams; m members;
begin
  select * into t from teams where join_code = p_team_code for update;  -- en i taget, så max 5 håller
  if not found then raise exception 'Hittar inget lag med den koden'; end if;
  if coalesce(trim(p_member_name), '') = '' then raise exception 'Skriv ditt namn'; end if;
  if (select count(*) from members where team_id = t.id) >= 5 then
    raise exception 'Laget är fullt, max 5 personer';
  end if;
  insert into members (team_id, name) values (t.id, trim(p_member_name)) returning * into m;
  return json_build_object('team_id', t.id, 'member_id', m.id);
end $$;

revoke all on function create_team(text, text, text) from public;
revoke all on function join_team(text, text) from public;
grant execute on function create_team(text, text, text) to anon, authenticated;
grant execute on function join_team(text, text) to anon, authenticated;

-- 5. Live-uppdateringar när någon går med.
do $$ begin
  alter publication supabase_realtime add table members, teams;
exception when duplicate_object or undefined_object then null;
end $$;

-- 6. Ett testquiz så vi har något att gå med i.
insert into quizzes (title, quiz_date, join_code)
values ('Testquiz', current_date, 'test')
on conflict (join_code) do nothing;
