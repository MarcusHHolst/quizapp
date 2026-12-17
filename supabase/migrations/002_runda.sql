-- Steg 4, bit 2: rundor, frågor, delat svarsfält, röster och värdar.
-- Kör hela filen en gång i Supabase: SQL Editor -> New query -> klistra in -> Run.
-- Kräver att "Allow anonymous sign-ins" är påslaget under Authentication.

-- 1. Varje telefon får ett anonymt konto, så databasen vet vem som är vem.
alter table members add column if not exists user_id uuid;
create unique index if not exists members_user_team on members (team_id, user_id);

-- 2. Nya tabeller
create table if not exists rounds (
  id uuid primary key default gen_random_uuid(),
  quiz_id uuid not null references quizzes on delete cascade,
  position int not null,
  title text not null,
  status text not null default 'draft' check (status in ('draft','open','closed')),
  unique (quiz_id, position)
);

create table if not exists questions (
  id uuid primary key default gen_random_uuid(),
  round_id uuid not null references rounds on delete cascade,
  position int not null,
  kind text not null check (kind in ('text','mc')),
  label text not null,
  fields text[] not null default '{}',
  options text[] not null default '{}',
  facit jsonb not null,
  unique (round_id, position)
);

create table if not exists answers (
  team_id uuid not null references teams on delete cascade,
  question_id uuid not null references questions on delete cascade,
  vals text[] not null default '{}',
  approved_by uuid[] not null default '{}',
  locked_at timestamptz,
  locked_reason text,
  captain_pick text,
  updated_by uuid references members on delete set null,
  updated_at timestamptz default now(),
  primary key (team_id, question_id)
);

create table if not exists votes (
  question_id uuid not null references questions on delete cascade,
  member_id uuid not null references members on delete cascade,
  team_id uuid not null references teams on delete cascade,
  choice text not null,
  voted_at timestamptz not null default clock_timestamp(),
  primary key (question_id, member_id)
);

create table if not exists grades (
  team_id uuid not null references teams on delete cascade,
  question_id uuid not null references questions on delete cascade,
  final jsonb,
  suggested numeric(3,1) not null default 0,
  points numeric(3,1) not null default 0,
  primary key (team_id, question_id)
);

-- Värdarna. E-postadresserna läggs in för sig, de står inte i koden.
create table if not exists hosts (email text primary key);

-- 3. Hjälpfunktioner
create or replace function is_host() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from hosts where lower(email) = lower(coalesce(auth.jwt() ->> 'email', '')));
$$;

-- Kapten = den aktiva (hörd av senaste 40 s) som gick med först. Är ingen aktiv: den som gick med först.
create or replace function captain_of(p_team uuid) returns uuid
language sql stable security definer set search_path = public as $$
  select id from members where team_id = p_team
  order by (last_seen > now() - interval '40 seconds') desc, joined_at limit 1;
$$;

-- Vem jag är i laget som spelar den här frågan
create or replace function me_for(p_question uuid) returns members
language sql stable security definer set search_path = public as $$
  select m.* from questions q
  join rounds r on r.id = q.round_id
  join teams t on t.quiz_id = r.quiz_id
  join members m on m.team_id = t.id and m.user_id = auth.uid()
  where q.id = p_question limit 1;
$$;

-- Lås fritextsvar där alla aktiva har godkänt
create or replace function check_locks(p_team uuid) returns void
language sql security definer set search_path = public as $$
  update answers a set locked_at = now(), locked_reason = 'alla godkände'
  from questions q join rounds r on r.id = q.round_id
  where a.question_id = q.id and a.team_id = p_team and r.status = 'open' and q.kind = 'text'
    and a.locked_at is null
    and exists (select 1 from unnest(a.vals) v where trim(v) <> '')
    and (select array_agg(id) from members where team_id = p_team and last_seen > now() - interval '40 seconds') <@ a.approved_by;
$$;

-- Gemensam kontroll för allt laget gör med en fråga
create or replace function play_ctx(p_question uuid) returns members
language plpgsql security definer set search_path = public as $$
declare me members; st text;
begin
  select r.status into st from questions q join rounds r on r.id = q.round_id where q.id = p_question;
  if st is null then raise exception 'Frågan finns inte'; end if;
  if st <> 'open' then raise exception 'Rundan är stängd'; end if;
  me := me_for(p_question);
  if me.id is null then raise exception 'Du är inte med i något lag'; end if;
  update members set last_seen = now() where id = me.id;
  return me;
end $$;

-- 4. Lagets funktioner

-- Skapa lag och gå med (ersätter bit 1, nu med telefonens konto)
create or replace function create_team(p_quiz_code text, p_team_name text, p_member_name text)
returns json language plpgsql security definer set search_path = public as $$
declare q uuid; t teams; m members;
begin
  if auth.uid() is null then raise exception 'Ladda om sidan och försök igen'; end if;
  select id into q from quizzes where join_code = p_quiz_code;
  if q is null then raise exception 'Hittar inget quiz med koden %', p_quiz_code; end if;
  if coalesce(trim(p_team_name), '') = '' then raise exception 'Skriv ett lagnamn'; end if;
  if coalesce(trim(p_member_name), '') = '' then raise exception 'Skriv ditt namn'; end if;
  if exists (select 1 from members mm join teams tt on tt.id = mm.team_id where tt.quiz_id = q and mm.user_id = auth.uid()) then
    raise exception 'Du är redan med i ett lag';
  end if;
  if exists (select 1 from teams where quiz_id = q and lower(name) = lower(trim(p_team_name))) then
    raise exception 'Lagnamnet är redan taget';
  end if;
  insert into teams (quiz_id, name, join_code)
    values (q, trim(p_team_name), substr(replace(gen_random_uuid()::text, '-', ''), 1, 8))
    returning * into t;
  insert into members (team_id, name, user_id) values (t.id, trim(p_member_name), auth.uid()) returning * into m;
  return json_build_object('team_id', t.id, 'member_id', m.id);
end $$;

create or replace function join_team(p_team_code text, p_member_name text)
returns json language plpgsql security definer set search_path = public as $$
declare t teams; m members;
begin
  if auth.uid() is null then raise exception 'Ladda om sidan och försök igen'; end if;
  select * into t from teams where join_code = p_team_code for update;
  if not found then raise exception 'Hittar inget lag med den koden'; end if;
  select * into m from members where team_id = t.id and user_id = auth.uid();
  if found then return json_build_object('team_id', t.id, 'member_id', m.id); end if;
  if exists (select 1 from members mm join teams tt on tt.id = mm.team_id where tt.quiz_id = t.quiz_id and mm.user_id = auth.uid()) then
    raise exception 'Du är redan med i ett annat lag';
  end if;
  if coalesce(trim(p_member_name), '') = '' then raise exception 'Skriv ditt namn'; end if;
  if (select count(*) from members where team_id = t.id) >= 5 then
    raise exception 'Laget är fullt, max 5 personer';
  end if;
  insert into members (team_id, name, user_id) values (t.id, trim(p_member_name), auth.uid()) returning * into m;
  return json_build_object('team_id', t.id, 'member_id', m.id);
end $$;

-- Vilket lag är jag med i? (så man kommer tillbaka efter en omladdning)
create or replace function my_team(p_quiz_code text) returns json
language sql stable security definer set search_path = public as $$
  select json_build_object('team_id', m.team_id, 'member_id', m.id)
  from members m join teams t on t.id = m.team_id join quizzes z on z.id = t.quiz_id
  where z.join_code = p_quiz_code and m.user_id = auth.uid() limit 1;
$$;

-- "Jag är här" var 15:e sekund. Låser också svar om den som inte godkänt har gått.
create or replace function heartbeat(p_team uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  update members set last_seen = now() where team_id = p_team and user_id = auth.uid();
  if found then perform check_locks(p_team); end if;
end $$;

-- Skriv i ett fält i det delade svaret. Ändring nollställer godkännandena.
create or replace function set_answer_field(p_question uuid, p_index int, p_value text)
returns void language plpgsql security definer set search_path = public as $$
declare me members; q questions; a answers;
begin
  me := play_ctx(p_question);
  select * into q from questions where id = p_question;
  if q.kind <> 'text' then raise exception 'Fel frågetyp'; end if;
  if p_index < 0 or p_index >= cardinality(q.fields) then raise exception 'Fältet finns inte'; end if;
  insert into answers (team_id, question_id, vals)
    values (me.team_id, p_question, array_fill(''::text, array[cardinality(q.fields)]))
    on conflict do nothing;
  select * into a from answers where team_id = me.team_id and question_id = p_question for update;
  if a.locked_at is not null then raise exception 'Svaret är redan låst'; end if;
  if coalesce(a.vals[p_index + 1], '') = left(coalesce(p_value, ''), 100) then return; end if;
  a.vals[p_index + 1] := left(coalesce(p_value, ''), 100);
  update answers set vals = a.vals, approved_by = '{}', updated_by = me.id, updated_at = now()
    where team_id = me.team_id and question_id = p_question;
end $$;

create or replace function approve_answer(p_question uuid) returns void
language plpgsql security definer set search_path = public as $$
declare me members; a answers;
begin
  me := play_ctx(p_question);
  select * into a from answers where team_id = me.team_id and question_id = p_question for update;
  if not found or not exists (select 1 from unnest(a.vals) v where trim(v) <> '') then
    raise exception 'Det finns inget svar att godkänna än';
  end if;
  if a.locked_at is not null then return; end if;
  if not me.id = any(a.approved_by) then
    update answers set approved_by = approved_by || me.id where team_id = me.team_id and question_id = p_question;
  end if;
  perform check_locks(me.team_id);
end $$;

create or replace function veto_answer(p_question uuid) returns void
language plpgsql security definer set search_path = public as $$
declare me members;
begin
  me := play_ctx(p_question);
  if me.id <> captain_of(me.team_id) then raise exception 'Bara kaptenen kan lägga veto'; end if;
  update answers set locked_at = now(), locked_reason = 'kaptenen ' || me.name || ' lade veto'
    where team_id = me.team_id and question_id = p_question and locked_at is null
      and exists (select 1 from unnest(vals) v where trim(v) <> '');
  if not found then raise exception 'Det finns inget svar att låsa'; end if;
end $$;

create or replace function cast_vote(p_question uuid, p_choice text) returns void
language plpgsql security definer set search_path = public as $$
declare me members; q questions;
begin
  me := play_ctx(p_question);
  select * into q from questions where id = p_question;
  if q.kind <> 'mc' or not p_choice = any(q.options) then raise exception 'Ogiltigt alternativ'; end if;
  insert into votes (question_id, member_id, team_id, choice) values (p_question, me.id, me.team_id, p_choice)
    on conflict (question_id, member_id) do update set choice = excluded.choice, voted_at = clock_timestamp();
end $$;

create or replace function captain_pick(p_question uuid, p_choice text) returns void
language plpgsql security definer set search_path = public as $$
declare me members; q questions;
begin
  me := play_ctx(p_question);
  if me.id <> captain_of(me.team_id) then raise exception 'Bara kaptenen kan avgöra'; end if;
  select * into q from questions where id = p_question;
  if q.kind <> 'mc' or not p_choice = any(q.options) then raise exception 'Ogiltigt alternativ'; end if;
  insert into answers (team_id, question_id, captain_pick) values (me.team_id, p_question, p_choice)
    on conflict (team_id, question_id) do update set captain_pick = excluded.captain_pick, updated_at = now();
end $$;

-- 5. Värdarnas funktioner
create or replace function am_i_host() returns boolean
language sql stable security definer set search_path = public as $$ select is_host(); $$;

-- Räkna ut lagets slutliga svar enligt regeldokumentet när en runda stängs
create or replace function finalize_round(p_round uuid) returns void
language plpgsql security definer set search_path = public as $$
declare t record; q record; a answers; fin jsonb; tied text[];
begin
  for t in select tm.id from teams tm join rounds r on r.quiz_id = tm.quiz_id where r.id = p_round loop
    for q in select * from questions where round_id = p_round loop
      select * into a from answers where team_id = t.id and question_id = q.id;
      fin := null;
      if q.kind = 'text' then
        -- Låst svar, annars senaste utkastet, annars blankt
        if a.vals is not null and exists (select 1 from unnest(a.vals) v where trim(v) <> '') then
          fin := to_jsonb(a.vals);
        end if;
      else
        -- Majoritet, vid oavgjort kaptenens val, annars det som valdes först
        with c as (
          select choice, count(*) n, min(voted_at) first from votes
          where question_id = q.id and team_id = t.id group by choice
        )
        select array_agg(choice order by first) into tied from c where n = (select max(n) from c);
        if tied is not null then
          if cardinality(tied) > 1 and a.captain_pick = any(tied) then fin := to_jsonb(a.captain_pick);
          else fin := to_jsonb(tied[1]); end if;
        end if;
      end if;
      insert into grades (team_id, question_id, final) values (t.id, q.id, fin)
        on conflict (team_id, question_id) do update set final = excluded.final;
    end loop;
  end loop;
end $$;

create or replace function set_round_status(p_round uuid, p_status text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not is_host() then raise exception 'Bara värdarna kan styra rundorna'; end if;
  if p_status not in ('draft','open','closed') then raise exception 'Okänd status'; end if;
  update rounds set status = p_status where id = p_round;
  if p_status = 'closed' then perform finalize_round(p_round); end if;
end $$;

-- 6. Behörigheter
alter table rounds enable row level security;
alter table questions enable row level security;
alter table answers enable row level security;
alter table votes enable row level security;
alter table grades enable row level security;
alter table hosts enable row level security;

drop policy if exists "alla kan läsa" on rounds;
create policy "alla kan läsa" on rounds for select using (true);
drop policy if exists "alla kan läsa" on questions;
create policy "alla kan läsa" on questions for select using (true);
drop policy if exists "eget lag eller värd" on answers;
create policy "eget lag eller värd" on answers for select
  using (is_host() or team_id in (select team_id from members where user_id = auth.uid()));
drop policy if exists "eget lag eller värd" on votes;
create policy "eget lag eller värd" on votes for select
  using (is_host() or team_id in (select team_id from members where user_id = auth.uid()));
drop policy if exists "bara värd" on grades;
create policy "bara värd" on grades for select using (is_host());

grant select on rounds, answers, votes, grades to anon, authenticated;
-- Facit syns inte för lagen: bara de här kolumnerna går att läsa
revoke select on questions from anon, authenticated;
grant select (id, round_id, position, kind, label, fields, options) on questions to anon, authenticated;

do $$
declare f text;
begin
  foreach f in array array[
    'create_team(text,text,text)','join_team(text,text)','my_team(text)','heartbeat(uuid)',
    'set_answer_field(uuid,int,text)','approve_answer(uuid)','veto_answer(uuid)',
    'cast_vote(uuid,text)','captain_pick(uuid,text)','am_i_host()','set_round_status(uuid,text)'
  ] loop
    execute format('revoke all on function %s from public', f);
    execute format('grant execute on function %s to anon, authenticated', f);
  end loop;
  foreach f in array array['is_host()','captain_of(uuid)','me_for(uuid)','check_locks(uuid)','play_ctx(uuid)','finalize_round(uuid)'] loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
  end loop;
end $$;

-- is_host används i behörighetsreglerna och måste gå att anropa där
grant execute on function is_host() to anon, authenticated;

-- 7. Live-uppdateringar
do $$
declare t text;
begin
  foreach t in array array['rounds','answers','votes','members','teams'] loop
    begin
      execute format('alter publication supabase_realtime add table %I', t);
    exception when duplicate_object or undefined_object then null;
    end;
  end loop;
end $$;
-- Skicka hela raden vid ändringar, så att laget ser rätt värden live
alter table members replica identity full;
alter table answers replica identity full;
alter table votes replica identity full;

-- 8. Exempelrunda i testquizet
do $$
declare z uuid; r uuid;
begin
  select id into z from quizzes where join_code = 'test';
  if z is null or exists (select 1 from rounds where quiz_id = z) then return; end if;
  insert into rounds (quiz_id, position, title) values (z, 1, 'Runda 1') returning id into r;
  insert into questions (round_id, position, kind, label, fields, options, facit) values
    (r, 1, 'text', 'Fråga 1 · Låt och artist', '{Låt,Artist}', '{}', '["Dancing Queen","ABBA"]'),
    (r, 2, 'text', 'Fråga 2 · Showtime: vilken serie kommer ljudet från?', '{Serie}', '{}', '["Twin Peaks"]'),
    (r, 3, 'mc', 'Fråga 3 · Vilket år vann Loreen Eurovision med Euphoria?', '{}', '{2010,2012,2014,2023}', '"2012"');
end $$;
