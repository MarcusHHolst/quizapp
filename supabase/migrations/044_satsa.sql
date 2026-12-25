-- 044: Satsa. Laget satsar poäng på en kategori innan frågan visas.
-- Kör hela filen i Supabase SQL Editor, efter 043. Den går att köra flera gånger, och befintliga frågor och svar ändras inte.
--
-- Satsa är ett tillägg på en vanlig fråga (skriv svar eller flerval): questions.bet = {"cat": "Svenskt 90-tal", "max": 5}.
-- Lagen ser bara kategorin och taket tills värdarna trycker "Visa frågan". Då låses insatserna, "shown" läggs till i bet
-- och frågan blir en helt vanlig fråga. Innan dess kan ingen mobil läsa den, varken i questions eller på slajden.
--
-- Var och en i laget röstar på en insats (0 = avstå). Flest röster vinner, vid lika gäller kaptenens röst.
-- Kaptenen kan också lägga veto: då gäller kaptenens insats direkt.
--
-- Rättningen är oförändrad: grades.points är frågans vanliga poäng. Insatsen räknas ut ovanpå (bet_delta):
-- helt rätt = + insatsen, noll poäng eller blankt = - insatsen, halvt rätt = varken eller.

-- 1. Kolumn och tabeller
alter table questions add column if not exists bet jsonb;
grant select (bet) on questions to anon, authenticated;

create table if not exists bets (            -- en röst per person
  question_id uuid not null references questions on delete cascade,
  member_id uuid not null references members on delete cascade,
  team_id uuid not null references teams on delete cascade,
  stake int not null check (stake between 0 and 10),
  voted_at timestamptz not null default clock_timestamp(),
  primary key (question_id, member_id)
);
create index if not exists bets_team on bets (team_id, question_id);
create table if not exists stakes (          -- lagets insats: kaptenens veto, och facit när frågan har visats
  question_id uuid not null references questions on delete cascade,
  team_id uuid not null references teams on delete cascade,
  stake int not null check (stake between 0 and 10),
  reason text,
  locked_at timestamptz,                     -- null = kaptenen har låst upp igen
  primary key (question_id, team_id)
);
alter table bets enable row level security;
alter table stakes enable row level security;
revoke all on bets, stakes from public, anon, authenticated;
grant select on bets, stakes to anon, authenticated;
do $$ declare t text; begin
  foreach t in array array['bets', 'stakes'] loop
    -- Insatserna är hemliga för de andra lagen fram till avslöjandet
    execute format('drop policy if exists "eget lag eller värd" on %I', t);
    execute format('create policy "eget lag eller värd" on %I for select using ((select is_host()) or team_id in (select my_team_ids()))', t);
    execute format('drop policy if exists "kopplad platta" on %I', t);
    execute format('create policy "kopplad platta" on %I for select using (question_id in (select device_questions()))', t);
    if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = t) then
      execute format('alter publication supabase_realtime add table %I', t);
    end if;
  end loop;
end $$;

-- 2. Frågan är hemlig tills den visas, även när rundan är öppen
drop policy if exists "när rundan har öppnats" on questions;
create policy "när rundan har öppnats" on questions for select
  using (exists (select 1 from rounds r where r.id = round_id and (r.status = 'closed' or (r.status = 'open' and (bet is null or bet ? 'shown')))));

-- Det lagen får veta innan dess: kategorin, taket och hur många lag som har börjat satsa
create or replace function quiz_bets(p_quiz uuid) returns json
language sql stable security definer set search_path = public as $$
  select coalesce(json_agg(json_build_object('id', q.id, 'round_id', q.round_id, 'position', q.position,
      'cat', q.bet ->> 'cat', 'max', (q.bet ->> 'max')::int,
      'teams', (select count(*) from teams t where t.quiz_id = p_quiz),
      'n', (select count(*) from teams t where t.quiz_id = p_quiz and (exists (select 1 from bets b where b.team_id = t.id and b.question_id = q.id)
            or exists (select 1 from stakes s where s.team_id = t.id and s.question_id = q.id and s.locked_at is not null))))), '[]')
  from questions q join rounds r on r.id = q.round_id
  where r.quiz_id = p_quiz and r.status = 'open' and q.bet is not null and not q.bet ? 'shown';
$$;

-- 3. Satsa
create or replace function bet_ctx(p_question uuid) returns members
language plpgsql security definer set search_path = public as $$
declare me members; b jsonb; st text;
begin
  -- Låser frågan så länge, så att en insats aldrig smiter in efter att frågan har visats
  select bet into b from questions where id = p_question for share;
  select r.status into st from questions q join rounds r on r.id = q.round_id where q.id = p_question;
  if b is null then raise exception 'Det går inte att satsa på den här frågan'; end if;
  if st <> 'open' then raise exception 'Frågan är inte öppen'; end if;
  if b ? 'shown' then raise exception 'Frågan har visats, så insatsen är låst'; end if;
  me := me_for(p_question);
  if me.id is null then raise exception 'Du är inte med i något lag'; end if;
  update members set last_seen = now() where id = me.id and not ashore;
  return me;
end $$;

create or replace function bet_check(p_question uuid, p_stake int) returns void
language plpgsql stable security definer set search_path = public as $$
declare mx int;
begin
  select (bet ->> 'max')::int into mx from questions where id = p_question;
  if p_stake is null or p_stake < 0 or p_stake > mx then raise exception 'Ni kan satsa högst % poäng', mx; end if;
end $$;

create or replace function bet_vote(p_question uuid, p_stake int) returns void
language plpgsql security definer set search_path = public as $$
declare me members;
begin
  me := bet_ctx(p_question);
  perform bet_check(p_question, p_stake);
  if exists (select 1 from stakes where question_id = p_question and team_id = me.team_id and locked_at is not null) then
    raise exception 'Kaptenen har låst insatsen';
  end if;
  insert into bets (question_id, member_id, team_id, stake) values (p_question, me.id, me.team_id, p_stake)
    on conflict (question_id, member_id) do update set stake = excluded.stake, team_id = excluded.team_id, voted_at = clock_timestamp();
end $$;

-- Kaptenens veto. p_stake = null låser upp igen.
create or replace function bet_veto(p_question uuid, p_stake int) returns void
language plpgsql security definer set search_path = public as $$
declare me members;
begin
  me := bet_ctx(p_question);
  if me.id <> captain_of(me.team_id) then raise exception 'Bara kaptenen kan lägga veto'; end if;
  if p_stake is null then
    update stakes set locked_at = null where question_id = p_question and team_id = me.team_id;
    return;
  end if;
  perform bet_check(p_question, p_stake);
  insert into stakes (question_id, team_id, stake, reason, locked_at) values (p_question, me.team_id, p_stake, 'kaptenen ' || me.name || ' lade veto', now())
    on conflict (question_id, team_id) do update set stake = excluded.stake, reason = excluded.reason, locked_at = excluded.locked_at;
end $$;

-- Lagets insats av rösterna: flest röster, vid lika kaptenens, sedan styrmannens, sedan den som lades först.
-- Samma uträkning finns i betTally i src/bet.js. Har ingen röstat avstår laget.
create or replace function bet_result(p_team uuid, p_question uuid, out stake int, out reason text)
language plpgsql stable security definer set search_path = public as $$
declare crew uuid[]; tied int[];
begin
  crew := crew_of(p_team);
  with c as (select b.stake s, count(*) n, min(b.voted_at) first from bets b where b.question_id = p_question and b.team_id = p_team group by b.stake)
  select array_agg(s order by first) into tied from c where n = (select max(n) from c);
  if tied is null then stake := 0; reason := 'ingen satsade'; return; end if;
  if cardinality(tied) = 1 then stake := tied[1]; reason := 'majoriteten'; return; end if;
  select b.stake into stake from bets b where b.question_id = p_question and b.member_id = any(crew[1:2]) and b.stake = any(tied)
    order by b.member_id = crew[1] desc limit 1;
  reason := 'lika, kaptenens röst avgjorde';
  if stake is null then stake := tied[1]; reason := 'lika, det som valdes först'; end if;
end $$;

-- 4. Värdarna visar frågan: alla insatser låses och frågan blir synlig, i samma ögonblick
create or replace function bet_show(p_question uuid) returns void
language plpgsql security definer set search_path = public as $$
declare qq questions; rr rounds;
begin
  select * into qq from questions where id = p_question for update;
  select * into rr from rounds where id = qq.round_id;
  if not coalesce(can_control(rr.quiz_id), false) then raise exception 'Bara värdarna kan visa frågan'; end if;
  if qq.bet is null then raise exception 'Det är ingen Satsa-fråga'; end if;
  if qq.bet ? 'shown' then return; end if;   -- den andra värden hann före
  if rr.status <> 'open' then raise exception 'Öppna frågan först'; end if;
  insert into stakes (question_id, team_id, stake, reason, locked_at)
    select p_question, t.id, x.stake, x.reason, now() from teams t, bet_result(t.id, p_question) x where t.quiz_id = rr.quiz_id
    on conflict (question_id, team_id) do update set stake = excluded.stake, reason = excluded.reason, locked_at = excluded.locked_at
      where stakes.locked_at is null;   -- kaptenens veto står kvar
  update questions set bet = bet || jsonb_build_object('shown', now()) where id = p_question;
  perform live_bump(p_question);
end $$;

-- 5. Vad insatsen gör med poängen. Full poäng räknas som i fullPoints i src/facit.js.
create or replace function bet_delta(p_team uuid, p_question uuid, p_points numeric) returns numeric
language sql stable security definer set search_path = public as $$
  select coalesce((
    select case when p_points <= 0 then -s.stake
                when p_points >= case when mc_multi(q.layout) then greatest(1, least(jsonb_array_length(q.facit), (q.layout -> 'mc' ->> 'pick')::int)) else max_points(q.id) end then s.stake
                else 0 end
    from stakes s join questions q on q.id = s.question_id
    where s.question_id = p_question and s.team_id = p_team and s.locked_at is not null and q.bet ? 'shown'), 0);
$$;

-- Slajden medan lagen satsar: bara numret, kategorin och bakgrunden. Allt annat på slajden kan avslöja frågan.
create or replace function bet_on_slide(p_quiz uuid, p_deck jsonb, p_slide text, p_out jsonb) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare q questions; lab jsonb; items jsonb; b jsonb;
begin
  select x.* into q from jsonb_array_elements(p_deck) s
    join rounds r on r.quiz_id = p_quiz and r.position = (s -> 'ref' ->> 'r')::int
    join questions x on x.round_id = r.id and x.position = (s -> 'ref' ->> 'q')::int
    where s ->> 'id' = p_slide and s ->> 'kind' = 'question' and x.bet is not null limit 1;
  if q.id is null then return '{}'; end if;
  b := jsonb_build_object('q', q.id, 'cat', q.bet ->> 'cat', 'max', (q.bet ->> 'max')::int, 'shown', q.bet ? 'shown');
  if q.bet ? 'shown' then return jsonb_build_object('bet', b); end if;
  select coalesce(jsonb_agg(i - 'runs' - 'text' || jsonb_build_object('text', case when i ->> 'bind' = 'label' then q.bet ->> 'cat' else i ->> 'text' end)), '[]') into items
    from jsonb_array_elements(coalesce(p_out -> 'items', '[]')) i where i ->> 'bind' in ('nr', 'label');
  return jsonb_build_object('bet', b, 'slide', (p_out - 'items' - 'anim') || jsonb_build_object('items', items));
end $$;

-- 6. Små tillägg i funktioner som redan finns. Resten av varje funktion är exakt som förut.
do $$
declare x record; src text;
begin
  for x in select * from (values
    -- Spara quiz: kategorin och taket läggs på frågorna när de har sparats
    ('save_quiz(uuid, jsonb)', 'return n;',
     'for r in select value from jsonb_array_elements(p_rounds) loop
    if exists (select 1 from jsonb_array_elements(coalesce(r -> ''questions'', ''[]'')) y where jsonb_typeof(y -> ''bet'') = ''object''
      and (trim(coalesce(y -> ''bet'' ->> ''cat'', '''')) = '''' or not coalesce(y -> ''bet'' ->> ''max'', '''') ~ ''^([1-9]|10)$''
        or jsonb_typeof(y -> ''live'') = ''object'' or (y ->> ''kind'' = ''text'' and jsonb_typeof(y -> ''layout'') = ''object''))) then
      raise exception ''Satsa behöver en kategori och en högsta insats på 1–10 poäng'';
    end if;
  end loop;
  update questions qq set bet = jsonb_build_object(''cat'', left(trim(y.v -> ''bet'' ->> ''cat''), 100), ''max'', (y.v -> ''bet'' ->> ''max'')::int)
    from rounds rr, jsonb_array_elements(p_rounds) with ordinality w(v, i), jsonb_array_elements(coalesce(w.v -> ''questions'', ''[]'')) with ordinality y(v, i)
    where rr.quiz_id = p_quiz and rr.position = w.i and qq.round_id = rr.id and qq.position = y.i and jsonb_typeof(y.v -> ''bet'') = ''object'';
  return n;'),
    ('quiz_source(uuid)', '''live'', q.live)', '''live'', q.live, ''bet'', q.bet - ''shown'')'),
    ('quiz_copies()', '''live'', q.live - ''sent'')', '''live'', q.live - ''sent'', ''bet'', q.bet - ''shown'')'),
    ('copy_restore(jsonb, text)', 'options, facit, layout, live)', 'options, facit, layout, live, bet)'),
    ('copy_restore(jsonb, text)', 'nullif(e.q -> ''live'', ''null'') - ''sent''', 'nullif(e.q -> ''live'', ''null'') - ''sent'', nullif(e.q -> ''bet'', ''null'')'),
    ('duplicate_quiz(uuid)', 'options, facit, layout, live)', 'options, facit, layout, live, bet)'),
    ('duplicate_quiz(uuid)', 'layout, live - ''sent'' from questions', 'layout, live - ''sent'', bet - ''shown'' from questions'),
    -- Lagen kan inte svara innan frågan är visad, och timern kan inte gå
    ('play_ctx(uuid)', 'if qq.expired_at is not null',
     'if qq.bet is not null and not (qq.bet ? ''shown'') then raise exception ''Frågan har inte visats än''; end if;
  if qq.expired_at is not null'),
    ('start_timer(uuid, integer)', 'if qq.expired_at is not null', 'if qq.bet is not null and not (qq.bet ? ''shown'') then raise exception ''Visa frågan först''; end if;
  if qq.expired_at is not null'),
    -- Byter någon lag följer rösten inte med
    ('move_member(uuid, uuid)', 'delete from proposals where member_id = m.id;', 'delete from proposals where member_id = m.id;
  delete from bets where member_id = m.id;'),
    ('reset_quiz(uuid, boolean)', 'update rounds set status = ''draft'' where quiz_id = p_quiz;',
     'update rounds set status = ''draft'' where quiz_id = p_quiz;
  delete from bets where question_id in (select q.id from questions q join rounds r on r.id = q.round_id where r.quiz_id = p_quiz);
  delete from stakes where question_id in (select q.id from questions q join rounds r on r.id = q.round_id where r.quiz_id = p_quiz);
  update questions set bet = bet - ''shown'' where bet ? ''shown'' and round_id in (select id from rounds where quiz_id = p_quiz);'),
    -- Papperskorgen, för quiz och för lag
    ('quiz_parts()', '(15, ''live_state'',', '(17, ''bets'', ''x.team_id in (select id from teams where quiz_id = $1)''),
    (18, ''stakes'', ''x.team_id in (select id from teams where quiz_id = $1)''),
    (15, ''live_state'','),
    ('team_parts()', '(8, ''buzzes'')', '(8, ''buzzes''), (17, ''bets''), (18, ''stakes'')'),
    -- Ställningen och prispallen räknar med insatserna, och avslöjandet visar dem
    ('public_display(text)', 'coalesce((select sum(g.points) from grades g', 'coalesce((select sum(g.points + bet_delta(g.team_id, g.question_id, g.points)) from grades g'),
    ('public_display(text)', '''team_id'', t.id, ''final'', g.final,', '''team_id'', t.id, ''stake'', case when q.bet ? ''shown'' then (select s.stake from stakes s where s.question_id = q.id and s.team_id = t.id and s.locked_at is not null) end, ''final'', g.final,'),
    ('public_display(text)', '''layout'', q.layout, ''options'', q.options,', '''layout'', q.layout, ''bet'', q.bet, ''options'', q.options,'),
    ('public_display(text)', 'where e.s ->> ''id'' = d ->> ''slide'' limit 1));', 'where e.s ->> ''id'' = d ->> ''slide'' limit 1));
    res := res || bet_on_slide(z.id, dk, d ->> ''slide'', res -> ''slide'');')
  ) v(fn, was, now_) loop
    src := regexp_replace(pg_get_functiondef(x.fn::regprocedure), '\((\d+),\s+''', '(\1, ''', 'g');   -- raderna i quiz_parts är justerade med mellanslag
    if position(x.now_ in src) > 0 then continue; end if;   -- redan tillagt
    if position(x.was in src) = 0 then raise exception 'Hittar inte rätt ställe i %', x.fn; end if;
    execute replace(src, x.was, x.now_);
  end loop;
end $$;

-- 7. Behörigheter
do $$
declare f text;
begin
  foreach f in array array['quiz_bets(uuid)', 'bet_vote(uuid, int)', 'bet_veto(uuid, int)', 'bet_show(uuid)'] loop
    execute format('revoke all on function %s from public', f);
    execute format('grant execute on function %s to anon, authenticated', f);
  end loop;
  foreach f in array array['bet_ctx(uuid)', 'bet_check(uuid, int)', 'bet_result(uuid, uuid)', 'bet_delta(uuid, uuid, numeric)', 'bet_on_slide(uuid, jsonb, text, jsonb)'] loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
  end loop;
end $$;
notify pgrst, 'reload schema';
