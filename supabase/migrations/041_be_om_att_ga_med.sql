-- 041: Be om att gå med i ett lag, och fönstret Lagen i Kör quiz.
-- Kör hela filen i Supabase SQL Editor. Den går att köra flera gånger, och appen som är ute fungerar som vanligt efteråt.
--
-- Den som trycker på ett lag i listan ber om att få gå med. Kaptenen eller styrmannen släpper in eller säger nej.
-- Värdarna kan alltid släppa in, även efter ett nej och till ett annat lag. Lagets QR-kod fungerar som förut, utan fråga.
-- Värdarna kan också lägga till en medlem med bara ett namn, och ta bort ett helt lag och få tillbaka det.
-- Kör 042 först när den nya appen är publicerad.

-- 1. Förfrågningarna. Inga regler: tabellen nås bara via funktionerna här nedanför.
-- De hör till kvällen och följer därför inte med i papperskorgen.
create table if not exists join_requests (
  id uuid primary key default gen_random_uuid(),
  quiz_id uuid not null references quizzes on delete cascade,
  team_id uuid not null references teams on delete cascade,
  user_id uuid not null,
  name text not null,
  member_id uuid references members on delete cascade,   -- vill tillbaka till den här platsen (ny telefon), annars null
  status text not null default 'waiting' check (status in ('waiting', 'yes', 'no', 'gone')),
  tries int not null default 1,
  answered_by text,
  created_at timestamptz not null default now(),
  unique (team_id, user_id)
);
create index if not exists join_requests_quiz on join_requests (quiz_id, status);
create unique index if not exists join_requests_one on join_requests (quiz_id, user_id) where status = 'waiting';
alter table join_requests enable row level security;
revoke all on join_requests from public, anon, authenticated;

-- Lag som värdarna har tagit bort. De går att ta tillbaka tills lagen nollställs.
create table if not exists team_trash (
  team_id uuid primary key,
  quiz_id uuid not null references quizzes on delete cascade,
  name text not null,
  data jsonb not null,
  deleted_at timestamptz not null default now()
);
alter table team_trash enable row level security;
revoke all on team_trash from public, anon, authenticated;
-- Ökar när ett lag tas bort eller kommer tillbaka, så att mobilerna märker det
alter table quizzes add column if not exists teams_rev int not null default 0;

-- Lagets telefoner och Kör quiz lyssnar redan på teams.roster_rev, så de hämtar listan när den ändras
create or replace function roster_ping(p_team uuid) returns void
language sql security definer set search_path = public as $$
  update teams set roster_rev = roster_rev + 1 where id = p_team;
$$;

-- 2. Slå upp ett lag på koden i QR-koden
create or replace function team_by_code(p_code text) returns json
language sql stable security definer set search_path = public as $$
  select json_build_object('id', t.id, 'name', t.name, 'join_code', t.join_code, 'quiz_id', t.quiz_id, 'quiz', z.join_code)
  from teams t join quizzes z on z.id = t.quiz_id where t.join_code = p_code;
$$;

-- Lagets egen kod: bara för laget och värdarna
create or replace function team_code(p_team uuid) returns text
language sql stable security definer set search_path = public as $$
  select t.join_code from teams t where t.id = p_team
    and (exists (select 1 from members m where m.team_id = t.id and m.user_id = auth.uid()) or can_control(t.quiz_id));
$$;

-- Är platsen fortfarande min, eller har jag fortsatt på en annan telefon? null = platsen finns inte
create or replace function my_seat(p_member uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select m.user_id is not distinct from auth.uid() from members m where m.id = p_member;
$$;

-- Frågornas plats i quizet, utan innehåll. Behövs för att räkna fram frågenumren.
create or replace function question_slots(p_quiz uuid) returns table (id uuid, round_id uuid, "position" int)
language sql stable security definer set search_path = public as $$
  select q.id, q.round_id, q.position from questions q join rounds r on r.id = q.round_id where r.quiz_id = p_quiz;
$$;

-- 3. Be om att gå med, eller om att få tillbaka sin plats (p_member)
create or replace function ask_join(p_team uuid, p_name text, p_member uuid default null) returns void
language plpgsql security definer set search_path = public as $$
declare t teams; m members; r join_requests; n text := left(trim(coalesce(p_name, '')), 30);
begin
  if auth.uid() is null then raise exception 'Ladda om sidan och försök igen'; end if;
  select * into t from teams where id = p_team for update;
  if not found then raise exception 'Laget finns inte längre'; end if;
  if exists (select 1 from members mm join teams tt on tt.id = mm.team_id where tt.quiz_id = t.quiz_id and mm.user_id = auth.uid()) then
    raise exception 'Du är redan med i ett lag';
  end if;
  if p_member is not null then
    select * into m from members where id = p_member and team_id = t.id;
    if not found then raise exception 'Personen finns inte i laget'; end if;
    n := m.name;
  end if;
  if n = '' then raise exception 'Skriv ditt namn'; end if;
  if p_member is null and (select count(*) from members where team_id = t.id) >= (select team_max from quizzes where id = t.quiz_id) then
    raise exception 'Laget är fullt';
  end if;
  if exists (select 1 from join_requests where quiz_id = t.quiz_id and user_id = auth.uid() and status = 'waiting' and team_id <> t.id) then
    raise exception 'Du väntar redan på svar från ett annat lag';
  end if;
  select * into r from join_requests where team_id = t.id and user_id = auth.uid();
  if r.status = 'waiting' then return; end if;
  -- Mot tjat: ett nej gäller, och samma telefon kan inte fråga samma lag hur många gånger som helst
  if r.status = 'no' or r.tries >= 3 then raise exception 'Du kan inte fråga det här laget igen. Skanna lagets QR-kod eller be värdarna om hjälp'; end if;
  if (select count(*) from join_requests where team_id = t.id and status = 'waiting') >= 10 then
    raise exception 'Många väntar redan på laget. Skanna lagets QR-kod i stället';
  end if;
  insert into join_requests (quiz_id, team_id, user_id, name, member_id) values (t.quiz_id, t.id, auth.uid(), n, p_member)
    on conflict (team_id, user_id) do update set status = 'waiting', name = excluded.name, member_id = excluded.member_id,
      tries = join_requests.tries + 1, answered_by = null, created_at = now();
  perform roster_ping(t.id);
end $$;

-- Hur går det för mig? me = mitt lag om jag är insläppt
create or replace function join_status(p_quiz_code text) returns json
language sql stable security definer set search_path = public as $$
  select json_build_object('me', my_team(p_quiz_code), 'ask', (
    select json_build_object('team_id', r.team_id, 'team', t.name, 'status', r.status, 'name', r.name, 'back', r.member_id is not null)
    from join_requests r join teams t on t.id = r.team_id join quizzes z on z.id = r.quiz_id
    where z.join_code = p_quiz_code and r.user_id = auth.uid() and r.status <> 'gone' order by r.status = 'waiting' desc, r.created_at desc limit 1));
$$;

-- Ångra min förfrågan
create or replace function cancel_join(p_quiz_code text) returns void
language plpgsql security definer set search_path = public as $$
declare tid uuid;
begin
  update join_requests r set status = 'gone' from quizzes z
    where z.id = r.quiz_id and z.join_code = p_quiz_code and r.user_id = auth.uid() and r.status = 'waiting' returning r.team_id into tid;
  if found then perform roster_ping(tid); end if;
end $$;

-- 4. Listorna: laget ser sina väntande, värdarna ser alla, även dem som fått nej
create or replace function team_requests(p_team uuid) returns json
language sql stable security definer set search_path = public as $$
  select coalesce(json_agg(json_build_object('id', r.id, 'name', r.name, 'back', m.user_id is not null,
      'here', coalesce(m.last_seen > now() - interval '40 seconds' and not m.ashore, false)) order by r.created_at), '[]')
  from join_requests r left join members m on m.id = r.member_id
  where r.team_id = p_team and r.status = 'waiting'
    and exists (select 1 from members x where x.team_id = p_team and x.user_id = auth.uid());
$$;

create or replace function quiz_requests(p_quiz uuid) returns json
language sql stable security definer set search_path = public as $$
  select case when can_control(p_quiz) then json_build_object(
    'asks', (select coalesce(json_agg(json_build_object('id', r.id, 'team_id', r.team_id, 'name', r.name, 'back', m.user_id is not null,
        'status', r.status, 'by', r.answered_by, 'here', coalesce(m.last_seen > now() - interval '40 seconds' and not m.ashore, false))
        order by r.status = 'waiting' desc, r.created_at), '[]')
      from join_requests r left join members m on m.id = r.member_id
      where r.quiz_id = p_quiz and r.status in ('waiting', 'no')),
    'gone', (select coalesce(json_agg(json_build_object('id', g.team_id, 'name', g.name, 'n', jsonb_array_length(g.data -> 'members')) order by g.deleted_at desc), '[]')
      from team_trash g where g.quiz_id = p_quiz)) end;
$$;

-- 5. Svara. Första svaret från laget gäller. Värdarna får släppa in även efter ett nej, och välja ett annat lag (p_team).
create or replace function answer_join(p_request uuid, p_ok boolean, p_team uuid default null) returns text
language plpgsql security definer set search_path = public as $$
declare r join_requests; t teams; dst teams; me members; host boolean; mx int; crew uuid[];
begin
  select * into r from join_requests where id = p_request;
  if not found then raise exception 'Förfrågan finns inte längre'; end if;
  select * into t from teams where id = r.team_id for update;
  select * into r from join_requests where id = p_request for update;   -- läs om: någon kan ha hunnit svara
  if not found then raise exception 'Förfrågan finns inte längre'; end if;
  host := can_control(r.quiz_id);
  if not host then
    select * into me from members where team_id = t.id and user_id = auth.uid();
    crew := (crew_of(t.id))[1:2];
    if me.id is null or not me.id = any(crew) then raise exception 'Bara kaptenen och styrmannen kan släppa in'; end if;
  end if;
  if r.status not in ('waiting', 'no') or (r.status = 'no' and not (host and p_ok)) then return r.status; end if;

  if p_ok then
    if exists (select 1 from members mm join teams tt on tt.id = mm.team_id where tt.quiz_id = r.quiz_id and mm.user_id = r.user_id) then
      update join_requests set status = 'gone' where id = r.id;
      perform roster_ping(t.id);
      return 'gone';
    end if;
    update join_requests set status = 'yes', answered_by = case when host then 'Värdarna' else me.name end where id = r.id;
    if host and p_team is not null and p_team <> t.id then
      select * into dst from teams where id = p_team and quiz_id = r.quiz_id for update;
      if not found then raise exception 'Laget finns inte längre'; end if;
      r.member_id := null;   -- platsen hen bad om ligger i det andra laget
    else dst := t;
    end if;
    if r.member_id is not null then
      update members set user_id = r.user_id, last_seen = now() where id = r.member_id;
    else
      select team_max into mx from quizzes where id = r.quiz_id;
      if (select count(*) from members where team_id = dst.id) >= mx then raise exception '% är fullt, max % i varje lag', dst.name, mx; end if;
      insert into members (team_id, name, user_id) values (dst.id, r.name, r.user_id);
      if dst.id <> t.id then perform roster_ping(dst.id); end if;
    end if;
  else
    update join_requests set status = 'no', answered_by = case when host then 'Värdarna' else me.name end where id = r.id;
  end if;
  perform roster_ping(t.id);
  return case when p_ok then 'yes' else 'no' end;
end $$;

-- 6. Kom personen in på ett annat sätt (QR-koden, eget lag) försvinner förfrågan av sig själv,
-- och när någon byter telefon får den gamla telefonen veta det
create or replace function seat_changed() returns trigger
language plpgsql security definer set search_path = public as $$
declare z uuid; r join_requests;
begin
  if tg_op = 'UPDATE' and new.user_id is not distinct from old.user_id then return new; end if;
  select quiz_id into z from teams where id = new.team_id;
  for r in update join_requests set status = 'gone' where quiz_id = z and user_id = new.user_id and status in ('waiting', 'no') returning * loop
    if r.team_id <> new.team_id then perform roster_ping(r.team_id); end if;
  end loop;
  if tg_op = 'UPDATE' or r.id is not null then perform roster_ping(new.team_id); end if;
  return new;
end $$;
drop trigger if exists seat_changed on members;
create trigger seat_changed after insert or update of user_id on members for each row execute function seat_changed();

-- 7. Värdarna lägger till en medlem med bara ett namn. Personen skannar sedan lagets QR-kod och trycker på sitt namn,
-- eller är med utan mobil. Platsen räknas aldrig som aktiv, så laget väntar inte på den.
create or replace function add_seat(p_team uuid, p_name text) returns uuid
language plpgsql security definer set search_path = public as $$
declare t teams; mx int; nid uuid;
begin
  select * into t from teams where id = p_team for update;
  if not found then raise exception 'Laget finns inte längre'; end if;
  if not can_control(t.quiz_id) then raise exception 'Bara värdarna kan lägga till medlemmar'; end if;
  if coalesce(trim(p_name), '') = '' then raise exception 'Skriv ett namn'; end if;
  select team_max into mx from quizzes where id = t.quiz_id;
  if (select count(*) from members where team_id = t.id) >= mx then raise exception '% är fullt, max % i varje lag', t.name, mx; end if;
  insert into members (team_id, name, last_seen) values (t.id, left(trim(p_name), 30), 'epoch') returning id into nid;
  perform roster_ping(t.id);
  return nid;
end $$;

-- Ta bort en plats som ingen telefon har tagit
create or replace function drop_seat(p_member uuid) returns void
language plpgsql security definer set search_path = public as $$
declare m members;
begin
  select * into m from members where id = p_member for update;
  if not found then return; end if;
  if not can_control((select quiz_id from teams where id = m.team_id)) then raise exception 'Bara värdarna kan ta bort platsen'; end if;
  if m.user_id is not null then raise exception '% har redan gått med med sin mobil', m.name; end if;
  delete from members where id = m.id;
  perform roster_ping(m.team_id);
end $$;

-- 8. Ta bort ett lag. Allt laget har gjort sparas, så att det går att ta tillbaka.
create or replace function team_parts() returns table (nr int, tab text)
language sql immutable set search_path = public as $$
  values (1, 'teams'), (2, 'members'), (3, 'answers'), (4, 'votes'), (5, 'proposals'), (6, 'grades'), (7, 'bonuses'), (8, 'buzzes')
$$;

create or replace function team_remove(p_team uuid) returns void
language plpgsql security definer set search_path = public as $$
declare t teams; p record; rows_ jsonb; d jsonb := '{}';
begin
  select * into t from teams where id = p_team for update;
  if not found then return; end if;   -- redan borttaget, t.ex. av den andra värden
  if not can_control(t.quiz_id) then raise exception 'Bara värdarna kan ta bort lag'; end if;
  for p in select * from team_parts() order by nr loop
    execute format('select coalesce(jsonb_agg(to_jsonb(x)), ''[]'') from %I x where %I = $1', p.tab, case p.tab when 'teams' then 'id' else 'team_id' end)
      into rows_ using p_team;
    d := d || jsonb_build_object(p.tab, rows_);
  end loop;
  insert into team_trash (team_id, quiz_id, name, data) values (t.id, t.quiz_id, t.name, d)
    on conflict (team_id) do update set name = excluded.name, data = excluded.data, deleted_at = now();
  delete from teams where id = t.id;
  update quizzes set teams_rev = teams_rev + 1 where id = t.quiz_id;
end $$;

create or replace function team_restore(p_team uuid) returns void
language plpgsql security definer set search_path = public as $$
declare g team_trash; p record; rows_ jsonb; cols text; rd uuid;
begin
  select * into g from team_trash where team_id = p_team for update;
  if not found then return; end if;
  if not can_control(g.quiz_id) then raise exception 'Bara värdarna kan ta tillbaka lag'; end if;
  if exists (select 1 from teams where quiz_id = g.quiz_id and lower(trim(name)) = lower(trim(g.name))) then
    raise exception 'Det finns redan ett nytt lag som heter %', g.name;
  end if;
  for p in select * from team_parts() order by nr loop
    rows_ := coalesce(g.data -> p.tab, '[]');
    -- Den som har hunnit gå med i ett annat lag stannar där. Platsen i det här laget väntar på en ny telefon.
    if p.tab = 'members' then
      select coalesce(jsonb_agg(case when exists (select 1 from members m join teams t on t.id = m.team_id
          where t.quiz_id = g.quiz_id and m.user_id = (r ->> 'user_id')::uuid) then r || '{"user_id": null}' else r end), '[]')
        into rows_ from jsonb_array_elements(rows_) r;
    end if;
    -- Frågor som har tagits bort sedan dess har inga svar att lägga tillbaka
    if p.tab not in ('teams', 'members') then
      select coalesce(jsonb_agg(r), '[]') into rows_ from jsonb_array_elements(rows_) r
        where r ->> 'question_id' is null or exists (select 1 from questions q where q.id = (r ->> 'question_id')::uuid);
    end if;
    if jsonb_array_length(rows_) = 0 then continue; end if;
    select string_agg(quote_ident(a.attname), ', ' order by a.attnum) into cols from pg_attribute a
      where a.attrelid = p.tab::regclass and a.attnum > 0 and not a.attisdropped and a.attgenerated = '' and rows_ -> 0 ? a.attname::text;
    execute format('insert into %I (%s) select %s from jsonb_populate_recordset(null::%I, $1)', p.tab, cols, cols, p.tab) using rows_;
  end loop;
  delete from team_trash where team_id = p_team;
  -- Stängdes en runda medan laget var borta? Då sammanställs lagets svar nu, så att det går att rätta.
  for rd in select r.id from rounds r where r.quiz_id = g.quiz_id and r.status = 'closed' and exists (
      select 1 from questions q where q.round_id = r.id and (q.live is null or q.live ? 'sent')
        and not exists (select 1 from grades x where x.team_id = p_team and x.question_id = q.id)) loop
    perform finalize_round(rd);
  end loop;
  update quizzes set teams_rev = teams_rev + 1 where id = g.quiz_id;
end $$;

-- Nollställning: som förut, men borttagna lag och förfrågningar försvinner också
create or replace function reset_quiz(p_quiz uuid, p_teams boolean)
returns void
language plpgsql security definer set search_path = public
AS $$
begin
  if not can_control(p_quiz) then raise exception 'Bara värdarna kan nollställa'; end if;
  delete from answers where question_id in (select q.id from questions q join rounds r on r.id = q.round_id where r.quiz_id = p_quiz);
  delete from votes   where question_id in (select q.id from questions q join rounds r on r.id = q.round_id where r.quiz_id = p_quiz);
  delete from proposals where question_id in (select q.id from questions q join rounds r on r.id = q.round_id where r.quiz_id = p_quiz);
  delete from grades  where question_id in (select q.id from questions q join rounds r on r.id = q.round_id where r.quiz_id = p_quiz);
  delete from buzzes where quiz_id = p_quiz;
  update buzz_state set open_at = null, rev = rev + 1 where quiz_id = p_quiz;
  update rounds set status = 'draft' where quiz_id = p_quiz;
  delete from bonuses where quiz_id = p_quiz;
  delete from live_state where quiz_id = p_quiz;
  update questions set kind = 'text', label = live ->> 'title', options = '{}', fields = '{Svar}', facit = '[""]', live = live - 'sent'
    where live is not null and round_id in (select id from rounds where quiz_id = p_quiz);
  update questions set revealed_at = null, timer_total = null, closes_at = null, paused_left = null, expired_at = null
    where round_id in (select id from rounds where quiz_id = p_quiz);
  update members set ashore = false where team_id in (select id from teams where quiz_id = p_quiz);
  update teams set flag_ready = null, flag_open = false where quiz_id = p_quiz;
  if p_teams then
    delete from teams where quiz_id = p_quiz;
  end if;
  delete from team_trash where quiz_id = p_quiz;
  delete from join_requests where quiz_id = p_quiz;
  update quizzes set display = '{"mode":"lobby"}', display_rev = display_rev + 1, test_mode = false where id = p_quiz;
end $$;


-- 9. Behörigheter
do $$
declare f text;
begin
  foreach f in array array['team_by_code(text)', 'team_code(uuid)', 'my_seat(uuid)', 'question_slots(uuid)', 'ask_join(uuid, text, uuid)',
                           'join_status(text)', 'cancel_join(text)', 'team_requests(uuid)', 'quiz_requests(uuid)', 'answer_join(uuid, boolean, uuid)',
                           'add_seat(uuid, text)', 'drop_seat(uuid)', 'team_remove(uuid)', 'team_restore(uuid)', 'reset_quiz(uuid, boolean)'] loop
    execute format('revoke all on function %s from public', f);
    execute format('grant execute on function %s to anon, authenticated', f);
  end loop;
end $$;
revoke all on function roster_ping(uuid) from public, anon, authenticated;
revoke all on function team_parts() from public, anon, authenticated;
revoke all on function seat_changed() from public, anon, authenticated;
notify pgrst, 'reload schema';
