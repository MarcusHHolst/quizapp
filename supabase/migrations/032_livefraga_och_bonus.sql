-- 032: Livefrågan och bonuspoäng.
-- Kör hela filen i Supabase SQL Editor. Den går att köra flera gånger. Inga svar, poäng eller frågor ändras.
--
-- Livefrågan läggs in hemma med en rubrik ("Karaoke") och en bonus. Själva frågan skriver värdarna under
-- kvällen, från datorn eller en kopplad platta. Utkastet ligger i en egen tabell som ingen kan läsa direkt.
-- Först när värdarna trycker "Skicka frågan" kopieras den till questions, och då blir den en vanlig fråga
-- (skriv svar eller flerval) som svaras och rättas som alla andra. Facit går att fylla i senare.
-- Skickas ingen fråga räknas den som "bara poäng" och behöver inte rättas.
--
-- Bonuspoäng kan ges till vilket lag som helst, när som helst, och räknas in i ställningen direkt.

-- 1. Nya kolumner och tabeller
-- live: {"title": "Karaoke", "bonus": 2, "sent": tid}. Finns inte "sent" är frågan inte skickad än.
alter table questions add column if not exists live jsonb;
grant select (live) on questions to anon, authenticated;
alter table rounds add column if not exists rev int not null default 0;   -- ökar när en livefråga skickas, så att mobilerna hämtar den

create table if not exists live_state (
  question_id uuid primary key references questions on delete cascade,
  quiz_id uuid not null references quizzes on delete cascade,
  data jsonb not null default '{}',      -- utkastet: ask, label, facit, o0–o5, right
  up uuid[] not null default '{}'        -- lagen som är uppe på scenen
);
alter table live_state enable row level security;
revoke all on live_state from public, anon, authenticated;

create table if not exists bonuses (
  id uuid primary key default gen_random_uuid(),
  batch uuid not null,                   -- ett tryck på knappen, som kan gälla flera lag
  quiz_id uuid not null references quizzes on delete cascade,
  team_id uuid not null references teams on delete cascade,
  question_id uuid references questions on delete set null,   -- livefrågan den hör till, annars tom
  points numeric(3,1) not null check (points between 0.5 and 10 and points * 2 = floor(points * 2)),
  at timestamptz not null default clock_timestamp(),
  unique (batch, team_id)
);
create index if not exists bonuses_quiz on bonuses (quiz_id);
-- En livefrågas bonus kan bara ges en gång per lag, även om båda värdarna trycker
create unique index if not exists bonuses_live on bonuses (question_id, team_id) where question_id is not null;
alter table bonuses enable row level security;
drop policy if exists "alla kan läsa" on bonuses;
create policy "alla kan läsa" on bonuses for select using (true);
revoke all on bonuses from anon, authenticated;
grant select on bonuses to anon, authenticated;

-- 2. Hjälp: vilket quiz frågan hör till, efter kontroll av att jag får styra det och att det är en livefråga
create or replace function live_ctx(p_question uuid) returns uuid
language plpgsql stable security definer set search_path = public as $$
declare z uuid; l jsonb;
begin
  select r.quiz_id, q.live into z, l from questions q join rounds r on r.id = q.round_id where q.id = p_question;
  if not coalesce(can_control(z), false) then raise exception 'Bara värdarna styr livefrågan'; end if;
  if l is null then raise exception 'Det är ingen livefråga'; end if;
  return z;
end $$;

-- Säg till lagens mobiler, storbilden och de andra värdarna att hämta frågan på nytt
create or replace function live_bump(p_question uuid) returns void
language sql security definer set search_path = public as $$
  update rounds set rev = rev + 1 where id = (select round_id from questions where id = p_question);
  update quizzes set display_rev = display_rev + 1
    where id = (select r.quiz_id from questions q join rounds r on r.id = q.round_id where q.id = p_question);
$$;

-- Frågan som utkastet beskriver. right är platsen för rätt alternativ (0–5), eller null.
create or replace function live_build(p_data jsonb, out kind text, out label text, out options text[], out facit jsonb)
language plpgsql immutable set search_path = public as $$
declare o text;
begin
  label := trim(coalesce(p_data ->> 'label', ''));
  options := '{}';
  if p_data ->> 'ask' = 'mc' then
    kind := 'mc'; facit := '""';
    for i in 0..5 loop
      o := trim(coalesce(p_data ->> ('o' || i), ''));
      if o = '' then continue; end if;
      options := options || o;
      if p_data ->> 'right' = i::text then facit := to_jsonb(o); end if;
    end loop;
  else
    kind := 'text'; facit := jsonb_build_array(trim(coalesce(p_data ->> 'facit', '')));
  end if;
end $$;

-- 3. Utkasten, bara för värdarna och deras kopplade plattor
create or replace function live_get(p_quiz uuid) returns json
language plpgsql stable security definer set search_path = public as $$
begin
  if not can_control(p_quiz) then raise exception 'Bara värdarna ser livefrågorna'; end if;
  return coalesce((select json_agg(json_build_object('q', question_id, 'data', data, 'up', up)) from live_state where quiz_id = p_quiz), '[]');
end $$;

-- Spara det som har ändrats i utkastet. Bara de fält som skickas med byts ut, så att den ena värden
-- kan skriva frågan medan den andra skriver facit.
create or replace function live_save(p_question uuid, p_patch jsonb) returns void
language plpgsql security definer set search_path = public as $$
declare z uuid; k text; v jsonb; sent boolean; b record; d jsonb;
begin
  z := live_ctx(p_question);
  if jsonb_typeof(p_patch) is distinct from 'object' then raise exception 'Fel format på livefrågan'; end if;
  select q.live ? 'sent' into sent from questions q where q.id = p_question for update;
  for k, v in select * from jsonb_each(p_patch) loop
    if k not in ('ask', 'label', 'facit', 'o0', 'o1', 'o2', 'o3', 'o4', 'o5', 'right') or jsonb_typeof(v) not in ('string', 'null')
       or length(p_patch ->> k) > 300 or (k = 'ask' and p_patch ->> k not in ('text', 'mc', 'none'))
       or (k = 'right' and p_patch ->> k !~ '^[0-5]$') then
      raise exception 'Fel format på livefrågan';
    end if;
    if sent and (k = 'ask' or k ~ '^o[0-5]$') then raise exception 'Frågan är redan skickad. Ta tillbaka den om du vill ändra alternativen.'; end if;
  end loop;
  insert into live_state (question_id, quiz_id, data) values (p_question, z, p_patch)
    on conflict (question_id) do update set data = live_state.data || excluded.data
    returning data into d;
  if sent then   -- ett stavfel i frågan, eller facit som fylls i efteråt
    b := live_build(d);
    if b.label = '' then raise exception 'Frågan kan inte vara tom'; end if;
    update questions set label = b.label, facit = b.facit where id = p_question;
    if p_patch ? 'label' then perform live_bump(p_question); end if;
  end if;
end $$;

-- Vilka lag som är uppe
create or replace function live_up(p_question uuid, p_team uuid, p_on boolean) returns void
language plpgsql security definer set search_path = public as $$
declare z uuid;
begin
  z := live_ctx(p_question);
  if not exists (select 1 from teams where id = p_team and quiz_id = z) then raise exception 'Laget finns inte längre'; end if;
  insert into live_state (question_id, quiz_id) values (p_question, z) on conflict do nothing;
  update live_state set up = case when p_on then array_append(array_remove(up, p_team), p_team) else array_remove(up, p_team) end
    where question_id = p_question;
end $$;

-- 4. Skicka frågan till lagen, eller ta tillbaka den
create or replace function live_send(p_question uuid) returns void
language plpgsql security definer set search_path = public as $$
declare qq questions; d jsonb; b record;
begin
  perform live_ctx(p_question);
  select * into qq from questions where id = p_question for update;
  if qq.live ? 'sent' then return; end if;   -- redan skickad, t.ex. av den andra värden
  if (select status from rounds where id = qq.round_id) <> 'open' then raise exception 'Öppna frågan först'; end if;
  select data into d from live_state where question_id = p_question;
  if d ->> 'ask' = 'none' then raise exception 'Livefrågan är inställd på Bara poäng'; end if;
  b := live_build(d);
  if b.label = '' then raise exception 'Skriv frågan först'; end if;
  if b.kind = 'mc' then
    if cardinality(b.options) < 2 then raise exception 'Skriv minst två alternativ'; end if;
    if (select count(distinct lower(x)) from unnest(b.options) x) <> cardinality(b.options) then raise exception 'Två alternativ är likadana'; end if;
  end if;
  update questions set kind = b.kind, label = b.label, options = b.options, facit = b.facit,
      fields = case when b.kind = 'mc' then '{}'::text[] else '{Svar}'::text[] end,
      live = live || jsonb_build_object('sent', now())
    where id = p_question;
  perform live_bump(p_question);
end $$;

create or replace function live_unsend(p_question uuid) returns void
language plpgsql security definer set search_path = public as $$
declare qq questions;
begin
  perform live_ctx(p_question);
  select * into qq from questions where id = p_question for update;
  if not qq.live ? 'sent' then return; end if;
  if (select status from rounds where id = qq.round_id) <> 'open' then raise exception 'Frågan är stängd. Öppna den igen först.'; end if;
  delete from answers where question_id = p_question;
  delete from votes where question_id = p_question;
  delete from grades where question_id = p_question;
  update questions set kind = 'text', label = live ->> 'title', options = '{}', fields = '{Svar}', facit = '[""]', live = live - 'sent',
      revealed_at = null, timer_total = null, closes_at = null, paused_left = null, expired_at = null
    where id = p_question;
  perform live_bump(p_question);
end $$;

-- 5. Bonuspoäng. p_batch kommer från knappen, så att samma tryck aldrig räknas två gånger på ett segt nät.
create or replace function give_bonus(p_quiz uuid, p_batch uuid, p_teams uuid[], p_points numeric, p_question uuid default null) returns int
language plpgsql security definer set search_path = public as $$
declare n int;
begin
  if not can_control(p_quiz) then raise exception 'Bara värdarna delar ut bonus'; end if;
  if p_points is null or p_points < 0.5 or p_points > 10 or p_points * 2 <> floor(p_points * 2) then raise exception 'Bonusen ska vara ½–10 poäng'; end if;
  if p_question is not null and live_ctx(p_question) <> p_quiz then raise exception 'Frågan hör till ett annat quiz'; end if;
  if exists (select 1 from bonuses where batch = p_batch) then return 0; end if;   -- samma tryck en gång till
  insert into bonuses (batch, quiz_id, team_id, question_id, points)
    select p_batch, p_quiz, t.id, p_question, p_points from teams t where t.quiz_id = p_quiz and t.id = any(p_teams)
    on conflict do nothing;
  get diagnostics n = row_count;
  if n = 0 then raise exception 'Laget har redan fått den bonusen'; end if;
  perform bump_display(p_quiz);
  return n;
end $$;

-- Ångra: hela trycket, eller bara ett av lagen
create or replace function drop_bonus(p_quiz uuid, p_batch uuid, p_team uuid default null) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not can_control(p_quiz) then raise exception 'Bara värdarna delar ut bonus'; end if;
  delete from bonuses where quiz_id = p_quiz and batch = p_batch and (p_team is null or team_id = p_team);
  perform bump_display(p_quiz);
end $$;

-- Den skickade frågan för slajden som visas, så att storbilden och mobilerna kan byta rubriken mot frågan
create or replace function live_on_slide(p_quiz uuid, p_deck jsonb, p_slide text) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('label', q.label, 'options', to_jsonb(q.options))
  from jsonb_array_elements(p_deck) s
  join rounds r on r.quiz_id = p_quiz and r.position = (s -> 'ref' ->> 'r')::int
  join questions q on q.round_id = r.id and q.position = (s -> 'ref' ->> 'q')::int
  where s ->> 'id' = p_slide and s ->> 'kind' = 'question' and q.live ? 'sent' limit 1;
$$;

-- 6. Små tillägg i funktioner som redan finns. Resten av varje funktion är exakt som förut.
do $$
declare x record; src text;
begin
  for x in select * from (values
    -- Spara quiz: livefrågan har bara en rubrik och en bonus
    ('save_quiz(uuid, jsonb)',
     'if q ->> ''kind'' = ''text'' and jsonb_typeof(q -> ''layout'' -> ''slider'') = ''object'' then',
     'if jsonb_typeof(q -> ''live'') = ''object'' then
        bbon := coalesce(nullif(trim(coalesce(q -> ''live'' ->> ''bonus'', '''')), '''')::numeric, 0);
        if bbon < 0 or bbon > 10 or bbon * 2 <> floor(bbon * 2) then raise exception ''Runda %, fråga %: bonusen ska vara 0–10 poäng'', rp, qp; end if;
        insert into questions (round_id, position, kind, label, fields, options, facit, live)
          values (rid, qp, ''text'', lbl, ''{Svar}'', ''{}'', ''[""]'', jsonb_build_object(''title'', lbl, ''bonus'', bbon));
      elsif q ->> ''kind'' = ''text'' and jsonb_typeof(q -> ''layout'' -> ''slider'') = ''object'' then'),
    ('quiz_source(uuid)', '''layout'', q.layout)', '''layout'', q.layout, ''live'', q.live)'),
    -- Kopian av ett quiz får livefrågan tom igen
    ('duplicate_quiz(uuid)', 'options, facit, layout)', 'options, facit, layout, live)'),
    ('duplicate_quiz(uuid)', 'select rid, position, kind, label, fields, options, facit, layout from questions',
     'select rid, position, case when live is null then kind else ''text'' end, coalesce(live ->> ''title'', label), case when live is null then fields else ''{Svar}'' end,
        case when live is null then options else ''{}'' end, case when live is null then facit else ''[""]'' end, layout, live - ''sent'' from questions'),
    -- Lagen kan inte svara innan frågan är skickad
    ('play_ctx(uuid)', 'if qq.expired_at is not null',
     'if qq.live is not null and not (qq.live ? ''sent'') then raise exception ''Frågan är inte skickad än''; end if;
  if qq.expired_at is not null'),
    -- En livefråga utan fråga ger inget att rätta
    ('finalize_round(uuid)', 'for q in select * from questions where round_id = p_round loop',
     'for q in select * from questions where round_id = p_round and (live is null or live ? ''sent'') loop'),
    -- Nollställ tar bort bonusen och det som skrevs i livefrågorna
    ('reset_quiz(uuid, boolean)', 'update rounds set status = ''draft'' where quiz_id = p_quiz;',
     'update rounds set status = ''draft'' where quiz_id = p_quiz;
  delete from bonuses where quiz_id = p_quiz;
  delete from live_state where quiz_id = p_quiz;
  update questions set kind = ''text'', label = live ->> ''title'', options = ''{}'', fields = ''{Svar}'', facit = ''[""]'', live = live - ''sent''
    where live is not null and round_id in (select id from rounds where quiz_id = p_quiz);'),
    -- Ställningen och prispallen räknar med bonusen
    ('public_display(text)', 'coalesce((select sum(g.points) from grades g where g.team_id = t.id and g.graded), 0)',
     'coalesce((select sum(g.points) from grades g where g.team_id = t.id and g.graded), 0) + coalesce((select sum(b.points) from bonuses b where b.team_id = t.id), 0)'),
    ('public_display(text)', '''media'', d -> ''media'',', '''media'', d -> ''media'', ''live'', live_on_slide(z.id, dk, d ->> ''slide''),')
  ) v(fn, was, now_) loop
    src := pg_get_functiondef(x.fn::regprocedure);
    if position(x.now_ in src) > 0 then continue; end if;   -- redan tillagt
    if position(x.was in src) = 0 then raise exception 'Hittar inte rätt ställe i %', x.fn; end if;
    execute replace(src, x.was, x.now_);
  end loop;
end $$;

-- 7. Behörigheter
do $$
declare f text;
begin
  foreach f in array array['live_get(uuid)', 'live_save(uuid, jsonb)', 'live_up(uuid, uuid, boolean)', 'live_send(uuid)', 'live_unsend(uuid)',
                           'give_bonus(uuid, uuid, uuid[], numeric, uuid)', 'drop_bonus(uuid, uuid, uuid)'] loop
    execute format('revoke all on function %s from public', f);
    execute format('grant execute on function %s to anon, authenticated', f);
  end loop;
  foreach f in array array['live_ctx(uuid)', 'live_bump(uuid)', 'live_build(jsonb)', 'live_on_slide(uuid, jsonb, text)'] loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
  end loop;
end $$;
