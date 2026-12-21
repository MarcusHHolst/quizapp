-- 029: Snabbhetsfrågan med kaptenens spak (Simons idé).
-- Kör hela filen i Supabase SQL Editor. Den går att köra flera gånger.
--
-- Värdarna ställer frågan och släpper spaken. Bara kaptenen kan dra. Servern sätter tiden i samma
-- ögonblick som draget kommer fram, så alla lag mäts med samma klocka, och kön visas för alla.
-- Två lägen per fråga, i layout {"buzz": {mode, pts}}:
--   shout = Ropa ut: laget ropar svaret, värdarna trycker Rätt eller Fel.
--   write = Skriv först: laget skriver och låser svaret som vanligt (godkänn/veto), sedan drar kaptenen.
--           Appen rättar i dragordning och går vidare till nästa lag vid fel.
-- Fel svar ger alltid noll. pts = poängen för rätt svar (standard 1). Värdarna kan skriva egna poäng i rättningen.

-- 1. Spaken per fråga, och lagens drag
create table if not exists buzz_state (
  question_id uuid primary key references questions on delete cascade,
  quiz_id uuid not null references quizzes on delete cascade,
  open_at timestamptz,                 -- när spaken släpptes (null = låst)
  rev int not null default 0           -- ökar vid varje ändring, så att alla skärmar hämtar om
);
create table if not exists buzzes (
  question_id uuid not null references questions on delete cascade,
  team_id uuid not null references teams on delete cascade,
  quiz_id uuid not null references quizzes on delete cascade,
  member_id uuid references members on delete set null,
  at timestamptz not null default clock_timestamp(),   -- serverns tid när draget kom fram
  ms int not null,                                     -- millisekunder efter att spaken släpptes
  result text check (result in ('right', 'wrong')),    -- null = inte bedömt än
  judged_at timestamptz,
  primary key (question_id, team_id)
);
create index if not exists buzzes_quiz on buzzes (quiz_id);
create index if not exists buzz_state_quiz on buzz_state (quiz_id);

-- Alla får se spaken och kön (det är ju det som visas på storbilden). Ändringar går bara via funktionerna nedan.
alter table buzz_state enable row level security;
alter table buzzes enable row level security;
drop policy if exists "alla kan läsa" on buzz_state;
create policy "alla kan läsa" on buzz_state for select using (true);
drop policy if exists "alla kan läsa" on buzzes;
create policy "alla kan läsa" on buzzes for select using (true);
grant select on buzz_state, buzzes to anon, authenticated;
do $$
declare t text;
begin
  foreach t in array array['buzz_state', 'buzzes'] loop
    begin
      execute format('alter publication supabase_realtime add table %I', t);
    exception when duplicate_object or undefined_object then null;
    end;
  end loop;
end $$;

-- 2. Spara quiz: ny gren för snabbhetsfrågan
create or replace function save_quiz(p_quiz uuid, p_rounds jsonb) returns int
language plpgsql security definer set search_path = public as $$
declare r jsonb; q jsonb; rid uuid; rp int := 0; qp int; n int := 0;
        f text[]; o text[]; fac jsonb; lbl text; lay jsonb; nc int; nr int;
        s jsonb; smin numeric; smax numeric; sstep numeric; bmax int; bbon numeric; lbl2 text;
begin
  if not is_host() then raise exception 'Bara värdarna kan ändra quiz'; end if;
  if not exists (select 1 from quizzes where id = p_quiz) then raise exception 'Hittar inte quizet'; end if;
  if exists (select 1 from rounds where quiz_id = p_quiz and status <> 'draft') then
    raise exception 'Quizet har redan börjat. Nollställ det först i värdvyn om du vill ändra frågorna.';
  end if;
  if jsonb_typeof(p_rounds) <> 'array' then raise exception 'Fel format på rundorna'; end if;

  delete from rounds where quiz_id = p_quiz;
  for r in select * from jsonb_array_elements(p_rounds) loop
    rp := rp + 1;
    if coalesce(trim(r ->> 'title'), '') = '' then raise exception 'Runda % saknar namn', rp; end if;
    insert into rounds (quiz_id, position, title) values (p_quiz, rp, trim(r ->> 'title')) returning id into rid;
    qp := 0;
    for q in select * from jsonb_array_elements(coalesce(r -> 'questions', '[]')) loop
      qp := qp + 1;
      lbl := trim(coalesce(q ->> 'label', ''));
      if lbl = '' then raise exception 'Runda %, fråga % saknar frågetext', rp, qp; end if;
      if q ->> 'kind' = 'text' and jsonb_typeof(q -> 'layout' -> 'slider') = 'object' then
        -- Reglage: ett tal mellan min och max. Facit = [rätt värde, ± för full poäng, ± för halv poäng]
        s := q -> 'layout' -> 'slider'; fac := q -> 'facit';
        smin := (s ->> 'min')::numeric; smax := (s ->> 'max')::numeric; sstep := (s ->> 'step')::numeric;
        if smin is null or smax is null or sstep is null or smin >= smax or sstep <= 0 or (smax - smin) / sstep > 100000 then
          raise exception 'Runda %, fråga %: reglaget behöver min, max och steg', rp, qp;
        end if;
        if jsonb_typeof(fac) <> 'array' or jsonb_array_length(fac) <> 3
           or not coalesce((fac ->> 0)::numeric between smin and smax and (fac ->> 1)::numeric >= 0 and (fac ->> 2)::numeric >= (fac ->> 1)::numeric, false) then
          raise exception 'Runda %, fråga %: rätt svar måste ligga mellan min och max', rp, qp;
        end if;
        insert into questions (round_id, position, kind, label, fields, options, facit, layout)
          values (rid, qp, 'text', lbl, '{Svar}', '{}',
            jsonb_build_array((fac ->> 0)::numeric, (fac ->> 1)::numeric, (fac ->> 2)::numeric),
            jsonb_build_object('slider', jsonb_build_object('min', smin, 'max', smax, 'step', sstep, 'unit', left(trim(coalesce(s ->> 'unit', '')), 12))));
      elsif q ->> 'kind' = 'text' and jsonb_typeof(q -> 'layout' -> 'pin') = 'object' then
        -- Fäst svar: en punkt på en bild. Facit = [x, y, radie hel poäng, radie halv poäng] i procent av bildens bredd
        s := q -> 'layout' -> 'pin'; fac := q -> 'facit';
        if coalesce(s ->> 'img', '') !~ '^https://' or coalesce((s ->> 'ar')::numeric, 0) not between 0.05 and 20 then
          raise exception 'Runda %, fråga %: fäst svar behöver en bild', rp, qp;
        end if;
        if jsonb_typeof(fac) <> 'array' or jsonb_array_length(fac) <> 4
           or not coalesce((fac ->> 0)::numeric between 0 and 100 and (fac ->> 1)::numeric between 0 and 100
                           and (fac ->> 2)::numeric >= 0 and (fac ->> 3)::numeric >= (fac ->> 2)::numeric, false) then
          raise exception 'Runda %, fråga %: sätt ut rätt punkt på bilden', rp, qp;
        end if;
        insert into questions (round_id, position, kind, label, fields, options, facit, layout)
          values (rid, qp, 'text', lbl, '{x,y}', '{}',
            jsonb_build_array((fac ->> 0)::numeric, (fac ->> 1)::numeric, (fac ->> 2)::numeric, (fac ->> 3)::numeric),
            jsonb_build_object('pin', jsonb_build_object('img', s ->> 'img', 'ar', (s ->> 'ar')::numeric)));
      elsif q ->> 'kind' = 'text' and jsonb_typeof(q -> 'layout' -> 'brain') = 'object' then
        -- Kasta in: laget kastar in hur många förslag som helst. Facit = listan med alla rätta svar.
        s := q -> 'layout' -> 'brain'; fac := q -> 'facit';
        if jsonb_typeof(fac) <> 'array' then raise exception 'Runda %, fråga %: facit ska vara en lista', rp, qp; end if;
        o := array(select trim(x) from jsonb_array_elements_text(fac) x where trim(x) <> '');
        if coalesce(array_length(o, 1), 0) not between 1 and 50 then raise exception 'Runda %, fråga %: skriv 1–50 rätta svar i listan', rp, qp; end if;
        if (select count(distinct lower(x)) from unnest(o) x) <> array_length(o, 1) then raise exception 'Runda %, fråga %: två rätta svar är likadana', rp, qp; end if;
        bmax := nullif(trim(coalesce(s ->> 'max', '')), '')::int;
        if bmax is not null and bmax not between 1 and 200 then raise exception 'Runda %, fråga %: spärren ska vara 1–200 förslag', rp, qp; end if;
        bbon := coalesce(nullif(trim(coalesce(s ->> 'bonus', '')), '')::numeric, 0);
        if bbon < 0 or bbon > 10 or bbon * 2 <> floor(bbon * 2) then raise exception 'Runda %, fråga %: bonusen ska vara 0–10 poäng', rp, qp; end if;
        insert into questions (round_id, position, kind, label, fields, options, facit, layout)
          values (rid, qp, 'text', lbl, '{Svar}', '{}', to_jsonb(o),
            jsonb_build_object('brain', jsonb_build_object('max', bmax, 'bonus', bbon)));
      elsif q ->> 'kind' = 'text' and jsonb_typeof(q -> 'layout' -> 'buzz') = 'object' then
        -- Snabbhetsfråga: kaptenen drar i spaken. Läget är 'shout' (Ropa ut) eller 'write' (Skriv först).
        -- Facit = [rätt svar]. I Ropa ut är facit bara en lapp till värdarna och får vara tomt.
        s := q -> 'layout' -> 'buzz';
        if coalesce(s ->> 'mode', '') not in ('shout', 'write') then raise exception 'Runda %, fråga %: välj Ropa ut eller Skriv först', rp, qp; end if;
        bbon := coalesce(nullif(trim(coalesce(s ->> 'pts', '')), '')::numeric, 1);
        if bbon < 0.5 or bbon > 10 or bbon * 2 <> floor(bbon * 2) then raise exception 'Runda %, fråga %: poängen för rätt svar ska vara ½–10', rp, qp; end if;
        lbl2 := trim(coalesce(q -> 'facit' ->> 0, ''));
        if s ->> 'mode' = 'write' and lbl2 = '' then raise exception 'Runda %, fråga %: skriv rätt svar', rp, qp; end if;
        insert into questions (round_id, position, kind, label, fields, options, facit, layout)
          values (rid, qp, 'text', lbl, '{Svar}', '{}', jsonb_build_array(left(lbl2, 200)),
            jsonb_build_object('buzz', jsonb_build_object('mode', s ->> 'mode', 'pts', bbon)));
      elsif q ->> 'kind' = 'text' then
        f := array(select trim(x) from jsonb_array_elements_text(q -> 'fields') x);
        fac := q -> 'facit';
        lay := null; o := '{}';
        if jsonb_typeof(q -> 'layout') = 'object' and coalesce((q -> 'layout' ->> 'order')::boolean, false) then
          -- Ordning: sakerna i options (i den blandade ordning lagen ser), facit = rätt ordning, ett fält per plats
          o := array(select trim(x) from jsonb_array_elements_text(q -> 'options') x);
          if coalesce(array_length(o, 1), 0) not between 2 and 10 then raise exception 'Runda %, fråga %: 2–10 saker att sortera', rp, qp; end if;
          if (select count(distinct lower(x)) from unnest(o) x) <> array_length(o, 1) then raise exception 'Runda %, fråga %: två saker är likadana', rp, qp; end if;
          if coalesce(array_length(f, 1), 0) <> array_length(o, 1) or jsonb_typeof(fac) <> 'array'
             or (select array_agg(x order by x) from jsonb_array_elements_text(fac) x) <> (select array_agg(x order by x) from unnest(o) x) then
            raise exception 'Runda %, fråga %: facit måste innehålla samma saker', rp, qp;
          end if;
          lay := jsonb_build_object('order', true, 'all', coalesce((q -> 'layout' ->> 'all')::boolean, false));
        elsif jsonb_typeof(q -> 'layout') = 'object' then
          -- Segment: ett rutnät med kolumner (t.ex. Artist, Låt) och rader. Fälten är rutorna i ordning, rad för rad.
          nc := jsonb_array_length(coalesce(q -> 'layout' -> 'cols', '[]'));
          nr := coalesce((q -> 'layout' ->> 'rows')::int, 0);
          if nc not between 1 and 4 or nr not between 1 and 10 then raise exception 'Runda %, fråga %: 1–4 kolumner och 1–10 rader', rp, qp; end if;
          if coalesce(array_length(f, 1), 0) <> nc * nr then raise exception 'Runda %, fråga %: rutnätet stämmer inte', rp, qp; end if;
          lay := jsonb_build_object('cols', q -> 'layout' -> 'cols', 'rows', nr, 'any', coalesce((q -> 'layout' ->> 'any')::boolean, false));
        elsif coalesce(array_length(f, 1), 0) not between 1 and 4 then raise exception 'Runda %, fråga %: 1–4 svarsfält', rp, qp; end if;
        if jsonb_typeof(fac) <> 'array' or jsonb_array_length(fac) <> array_length(f, 1) then
          raise exception 'Runda %, fråga %: facit saknas för något fält', rp, qp;
        end if;
        insert into questions (round_id, position, kind, label, fields, options, facit, layout)
          values (rid, qp, 'text', lbl, f, o, fac, lay);
      elsif q ->> 'kind' = 'mc' then
        o := array(select trim(x) from jsonb_array_elements_text(q -> 'options') x);
        if coalesce(array_length(o, 1), 0) not between 2 and 6 then raise exception 'Runda %, fråga %: 2–6 alternativ', rp, qp; end if;
        if not ((q ->> 'facit') = any (o)) then raise exception 'Runda %, fråga %: rätt svar finns inte bland alternativen', rp, qp; end if;
        insert into questions (round_id, position, kind, label, fields, options, facit)
          values (rid, qp, 'mc', lbl, '{}', o, to_jsonb(q ->> 'facit'));
      else
        raise exception 'Runda %, fråga %: okänd frågetyp', rp, qp;
      end if;
      n := n + 1;
    end loop;
  end loop;
  return n;
end $$;

-- 3. Värdarna släpper spaken
create or replace function buzz_release(p_question uuid) returns void
language plpgsql security definer set search_path = public as $$
declare qq questions; rr rounds;
begin
  if not is_host() then raise exception 'Bara värdarna styr spaken'; end if;
  select * into qq from questions where id = p_question;
  if not coalesce(qq.layout ? 'buzz', false) then raise exception 'Det är ingen snabbhetsfråga'; end if;
  select * into rr from rounds where id = qq.round_id;
  if rr.status <> 'open' then raise exception 'Öppna rundan först'; end if;
  insert into buzz_state (question_id, quiz_id, open_at, rev) values (p_question, rr.quiz_id, clock_timestamp(), 1)
    on conflict (question_id) do update set open_at = coalesce(buzz_state.open_at, excluded.open_at), rev = buzz_state.rev + 1;
end $$;

-- Börja om med spaken: låst igen och kön tom (om ni släppte den för tidigt)
create or replace function buzz_reset(p_question uuid) returns void
language plpgsql security definer set search_path = public as $$
declare z uuid;
begin
  if not is_host() then raise exception 'Bara värdarna styr spaken'; end if;
  select r.quiz_id into z from questions q join rounds r on r.id = q.round_id where q.id = p_question;
  if z is null then raise exception 'Frågan finns inte'; end if;
  delete from buzzes where question_id = p_question;
  insert into buzz_state (question_id, quiz_id, open_at, rev) values (p_question, z, null, 1)
    on conflict (question_id) do update set open_at = null, rev = buzz_state.rev + 1;
end $$;

-- 4. Kaptenen drar i spaken. Svarar med lagets tid i millisekunder.
create or replace function buzz_pull(p_question uuid) returns int
language plpgsql security definer set search_path = public as $$
declare me members; qq questions; st buzz_state; now_ts timestamptz; res int;
begin
  me := play_ctx(p_question);
  now_ts := clock_timestamp();
  select * into qq from questions where id = p_question;
  if not coalesce(qq.layout ? 'buzz', false) then raise exception 'Fel frågetyp'; end if;
  if me.id <> captain_of(me.team_id) then raise exception 'Bara kaptenen kan dra i spaken'; end if;
  select * into st from buzz_state where question_id = p_question;
  if st.open_at is null then raise exception 'Spaken är inte släppt än'; end if;
  select ms into res from buzzes where question_id = p_question and team_id = me.team_id;
  if res is not null then return res; end if;                 -- laget har redan dragit
  if exists (select 1 from buzzes where question_id = p_question and result = 'right') then raise exception 'Frågan är redan avgjord'; end if;
  if qq.layout -> 'buzz' ->> 'mode' = 'write'
     and not exists (select 1 from answers where team_id = me.team_id and question_id = p_question and locked_at is not null
                     and exists (select 1 from unnest(vals) v where trim(v) <> '')) then
    raise exception 'Lås ert svar först';
  end if;
  insert into buzzes (question_id, team_id, quiz_id, member_id, at, ms)
    values (p_question, me.team_id, st.quiz_id, me.id, now_ts, greatest(0, round(extract(epoch from now_ts - st.open_at) * 1000))::int)
    on conflict do nothing;
  select ms into res from buzzes where question_id = p_question and team_id = me.team_id;
  return res;
end $$;

-- 5. Rätt eller fel på laget som har turen (det första i kön som inte är bedömt)
create or replace function buzz_judge(p_question uuid, p_team uuid, p_result text) returns void
language plpgsql security definer set search_path = public as $$
declare cur uuid; was text;
begin
  if not is_host() then raise exception 'Bara värdarna rättar'; end if;
  if p_result not in ('right', 'wrong') then raise exception 'Rätt eller fel'; end if;
  select result into was from buzzes where question_id = p_question and team_id = p_team for update;
  if not found then raise exception 'Laget har inte dragit i spaken'; end if;
  if was = p_result then return; end if;                       -- redan gjort (t.ex. av den andra värden)
  if exists (select 1 from buzzes where question_id = p_question and result = 'right') then raise exception 'Frågan är redan avgjord'; end if;
  select team_id into cur from buzzes where question_id = p_question and result is null order by at, team_id limit 1;
  if cur is distinct from p_team then raise exception 'Det är inte det lagets tur'; end if;
  update buzzes set result = p_result, judged_at = clock_timestamp() where question_id = p_question and team_id = p_team;
  update buzz_state set rev = rev + 1 where question_id = p_question;
end $$;

-- Ångra det senaste Rätt eller Fel
create or replace function buzz_undo(p_question uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not is_host() then raise exception 'Bara värdarna rättar'; end if;
  update buzzes set result = null, judged_at = null
    where question_id = p_question and judged_at = (select max(judged_at) from buzzes where question_id = p_question);
  update buzz_state set rev = rev + 1 where question_id = p_question;
end $$;

-- 6. Högsta poäng: på snabbhetsfrågan får värdarna skriva egna poäng, upp till 10
create or replace function max_points(p_question uuid) returns numeric
language sql stable security definer set search_path = public as $$
  select case when coalesce(q.layout ? 'brain', false) then jsonb_array_length(q.facit) + coalesce((q.layout -> 'brain' ->> 'bonus')::numeric, 0)
              when coalesce(q.layout ? 'buzz', false) then 10
              when q.kind = 'text' then cardinality(q.fields) else 1 end
  from questions q where q.id = p_question
$$;

-- 7. Nollställ: spaken och kön töms också
create or replace function reset_quiz(p_quiz uuid, p_teams boolean) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not is_host() then raise exception 'Bara värdarna kan nollställa'; end if;
  delete from answers where question_id in (select q.id from questions q join rounds r on r.id = q.round_id where r.quiz_id = p_quiz);
  delete from votes   where question_id in (select q.id from questions q join rounds r on r.id = q.round_id where r.quiz_id = p_quiz);
  delete from proposals where question_id in (select q.id from questions q join rounds r on r.id = q.round_id where r.quiz_id = p_quiz);
  delete from grades  where question_id in (select q.id from questions q join rounds r on r.id = q.round_id where r.quiz_id = p_quiz);
  delete from buzzes where quiz_id = p_quiz;
  update buzz_state set open_at = null, rev = rev + 1 where quiz_id = p_quiz;
  update rounds set status = 'draft' where quiz_id = p_quiz;
  update questions set revealed_at = null, timer_total = null, closes_at = null, paused_left = null, expired_at = null
    where round_id in (select id from rounds where quiz_id = p_quiz);
  update members set ashore = false where team_id in (select id from teams where quiz_id = p_quiz);
  update teams set flag_ready = null, flag_open = false where quiz_id = p_quiz;
  if p_teams then delete from teams where quiz_id = p_quiz; end if;
  update quizzes set display = '{"mode":"lobby"}', display_rev = display_rev + 1, test_mode = false where id = p_quiz;
end $$;

-- 8. Behörigheter
do $$
declare f text;
begin
  foreach f in array array['save_quiz(uuid, jsonb)', 'buzz_release(uuid)', 'buzz_reset(uuid)', 'buzz_pull(uuid)',
                           'buzz_judge(uuid, uuid, text)', 'buzz_undo(uuid)', 'reset_quiz(uuid, boolean)'] loop
    execute format('revoke all on function %s from public', f);
    execute format('grant execute on function %s to anon, authenticated', f);
  end loop;
  execute 'revoke all on function max_points(uuid) from public, anon, authenticated';
end $$;
