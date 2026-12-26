-- 048: Åsikter. Omröstning och önskelåda, där var och en svarar för sig, anonymt och utan poäng.
-- Kör hela filen i Supabase SQL Editor INNAN den nya appen publiceras. Den går att köra flera gånger.
-- Inget som redan finns ändras. Appen som ligger ute påverkas inte.
--
-- Frågan och alternativen ligger på slajden, i en sak med poll (se src/poll.js). Här sparas bara svaren.
-- ANONYMT: en röst sparas aldrig ihop med den som röstade. poll_votes är bara en siffra per alternativ,
-- poll_wishes bara texten, och poll_done bara att telefonen har svarat (och hur många gånger).

-- 1. Tabellerna
create table if not exists polls (
  quiz_id uuid not null references quizzes on delete cascade,
  slide text not null,
  open boolean not null default true,
  rev int not null default 0,            -- ökar vid varje ändring, så att skärmarna hämtar om
  used_at timestamptz not null default now(),   -- senast öppnad eller stängd, för rensningen efter 30 dagar
  primary key (quiz_id, slide)
);
create table if not exists poll_votes (
  quiz_id uuid not null, slide text not null, choice text not null, n int not null default 0,
  primary key (quiz_id, slide, choice),
  foreign key (quiz_id, slide) references polls on delete cascade
);
create table if not exists poll_wishes (
  id uuid primary key default gen_random_uuid(),
  quiz_id uuid not null, slide text not null,
  nr int not null,                       -- ordningen i värdarnas lista
  txt text not null,
  n int not null default 1,              -- så många som har skickat samma sak
  shown int,                             -- ordningen på storbilden, tomt = syns bara för värdarna
  wheel boolean not null default false,  -- med i snurrhjulet
  foreign key (quiz_id, slide) references polls on delete cascade
);
create unique index if not exists poll_wishes_same on poll_wishes (quiz_id, slide, lower(txt));
create table if not exists poll_done (
  quiz_id uuid not null, slide text not null, user_id uuid not null, n int not null default 1,
  primary key (quiz_id, slide, user_id),
  foreign key (quiz_id, slide) references polls on delete cascade
);

-- Alla får se om en omröstning är öppen. Röster och förslag lämnas bara ut av funktionerna nedan.
alter table polls enable row level security;
alter table poll_votes enable row level security;
alter table poll_wishes enable row level security;
alter table poll_done enable row level security;
revoke all on polls, poll_votes, poll_wishes, poll_done from public, anon, authenticated;
grant select on polls to anon, authenticated;
drop policy if exists "alla kan läsa" on polls;
create policy "alla kan läsa" on polls for select using (true);
do $$ begin
  alter publication supabase_realtime add table polls;
exception when duplicate_object or undefined_object then null;
end $$;

-- 2. Frågan på slajden, så som den ser ut i presentationen
create or replace function poll_conf(p_quiz uuid, p_slide text) returns jsonb
language sql stable security definer set search_path = public as $$
  select it -> 'poll' from presentations p, jsonb_array_elements(p.deck -> 'slides') s, jsonb_array_elements(coalesce(s -> 'items', '[]')) it
  where p.quiz_id = p_quiz and s ->> 'id' = p_slide and jsonb_typeof(it -> 'poll') = 'object' limit 1;
$$;

-- 3. Läget. Storbilden och mobilerna får resultatet om staplarna visas live eller när det är stängt, och bara förslagen som värdarna har valt.
--    Värdarna får allt, men aldrig vem som svarade vad, för det finns inte sparat.
create or replace function poll_state(p polls, p_host boolean) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('slide', p.slide, 'open', p.open,
    'mine', coalesce((select d.n from poll_done d where d.quiz_id = p.quiz_id and d.slide = p.slide and d.user_id = auth.uid()), 0),
    'people', x.people, 'sent', (select coalesce(sum(d.n), 0) from poll_done d where d.quiz_id = p.quiz_id and d.slide = p.slide),
    'of', greatest(x.people, (select count(*) from members m join teams t on t.id = m.team_id where t.quiz_id = p.quiz_id and not m.ashore and m.user_id is not null)),
    'votes', case when p_host or not p.open or coalesce(poll_conf(p.quiz_id, p.slide) -> 'live', 'true') <> 'false' then
      (select coalesce(jsonb_object_agg(v.choice, v.n), '{}') from poll_votes v where v.quiz_id = p.quiz_id and v.slide = p.slide) end,
    'wishes', (select coalesce(jsonb_agg(case when p_host then jsonb_build_object('id', w.id, 't', w.txt, 'n', w.n, 'shown', w.shown, 'wheel', w.wheel)
        else jsonb_build_object('id', w.id, 't', w.txt) end order by case when p_host then w.nr else w.shown end), '[]')
      from poll_wishes w where w.quiz_id = p.quiz_id and w.slide = p.slide and (p_host or w.shown is not null)))
  from (select count(*) people from poll_done d where d.quiz_id = p.quiz_id and d.slide = p.slide) x;
$$;
create or replace function poll_info(p_quiz uuid, p_slide text) returns jsonb
language sql stable security definer set search_path = public as $$
  select poll_state(p, false) from polls p where p.quiz_id = p_quiz and p.slide = p_slide;
$$;
create or replace function poll_all(p_quiz uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not can_control(p_quiz) then raise exception 'Bara värdarna ser alla förslag'; end if;
  return coalesce((select jsonb_agg(poll_state(p, true)) from polls p where p.quiz_id = p_quiz), '[]');
end $$;

-- 4. Värdarna öppnar och stänger. p_new = öppna bara om den aldrig har varit öppen (när slajden visas).
create or replace function poll_open(p_quiz uuid, p_slide text, p_open boolean, p_new boolean default false) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not can_control(p_quiz) then raise exception 'Bara värdarna öppnar och stänger'; end if;
  if poll_conf(p_quiz, p_slide) is null then raise exception 'Slajden finns inte längre'; end if;
  insert into polls (quiz_id, slide, open) values (p_quiz, p_slide, p_open)
    on conflict (quiz_id, slide) do update set open = excluded.open, rev = polls.rev + 1, used_at = now()
    where not p_new and polls.open <> excluded.open;
end $$;

-- 5. En deltagare svarar. Svarar med läget efteråt.
create or replace function poll_ctx(p_quiz uuid, p_slide text, p_kind text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare c jsonb; ok boolean;
begin
  if not exists (select 1 from members m join teams t on t.id = m.team_id where t.quiz_id = p_quiz and m.user_id = auth.uid()) then
    raise exception 'Du är inte med i något lag';
  end if;
  c := poll_conf(p_quiz, p_slide);
  if c is null or c ->> 'k' is distinct from p_kind then raise exception 'Frågan finns inte längre'; end if;
  select open into ok from polls where quiz_id = p_quiz and slide = p_slide for update;   -- väntar in en värd som stänger just nu
  if not coalesce(ok, false) then raise exception 'Det är stängt nu'; end if;
  return c;
end $$;

create or replace function poll_vote(p_quiz uuid, p_slide text, p_choice text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare c jsonb;
begin
  c := poll_ctx(p_quiz, p_slide, 'poll');
  if not exists (select 1 from jsonb_array_elements(c -> 'a') a where a ->> 'i' = p_choice) then raise exception 'Alternativet finns inte längre'; end if;
  insert into poll_done (quiz_id, slide, user_id) values (p_quiz, p_slide, auth.uid()) on conflict do nothing;
  if found then   -- har telefonen redan röstat räknas inget en gång till
    insert into poll_votes (quiz_id, slide, choice, n) values (p_quiz, p_slide, p_choice, 1)
      on conflict (quiz_id, slide, choice) do update set n = poll_votes.n + 1;
    update polls set rev = rev + 1 where quiz_id = p_quiz and slide = p_slide;
  end if;
  return poll_info(p_quiz, p_slide);
end $$;

create or replace function poll_wish(p_quiz uuid, p_slide text, p_text text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare c jsonb; mx int; t text := left(trim(regexp_replace(coalesce(p_text, ''), '\s+', ' ', 'g')), 40);
begin
  c := poll_ctx(p_quiz, p_slide, 'box');
  if t = '' then raise exception 'Skriv något först'; end if;
  mx := case when c ->> 'max' ~ '^[1-5]$' then (c ->> 'max')::int else 3 end;
  insert into poll_done (quiz_id, slide, user_id) values (p_quiz, p_slide, auth.uid())
    on conflict (quiz_id, slide, user_id) do update set n = poll_done.n + 1 where poll_done.n < mx;
  if not found then raise exception 'Du har redan skickat så många förslag du får'; end if;
  insert into poll_wishes (quiz_id, slide, nr, txt)
    values (p_quiz, p_slide, (select count(*) + 1 from poll_wishes where quiz_id = p_quiz and slide = p_slide), t)
    on conflict (quiz_id, slide, lower(txt)) do update set n = poll_wishes.n + 1;
  update polls set rev = rev + 1 where quiz_id = p_quiz and slide = p_slide;
  return poll_info(p_quiz, p_slide);
end $$;

-- 6. Värdarna väljer vilka förslag som syns, och vilka av dem som går till hjulet (högst 12)
create or replace function poll_pick(p_wish uuid, p_show boolean, p_wheel boolean) returns void
language plpgsql security definer set search_path = public as $$
declare w poll_wishes;
begin
  select * into w from poll_wishes where id = p_wish;
  if w.id is null then raise exception 'Förslaget finns inte längre'; end if;
  if not can_control(w.quiz_id) then raise exception 'Bara värdarna väljer förslag'; end if;
  perform 1 from polls where quiz_id = w.quiz_id and slide = w.slide for update;
  update poll_wishes set
      shown = case when not p_show then null else coalesce(shown, (select coalesce(max(shown), 0) + 1 from poll_wishes where quiz_id = w.quiz_id and slide = w.slide)) end,
      wheel = p_show and p_wheel and (select count(*) from poll_wishes where quiz_id = w.quiz_id and slide = w.slide and wheel and id <> w.id) < 12
    where id = p_wish;
  update polls set rev = rev + 1 where quiz_id = w.quiz_id and slide = w.slide;
end $$;

-- 7. Små tillägg i funktioner som redan finns. Resten av varje funktion är exakt som förut.
do $$
declare x record; src text;
begin
  for x in select * from (values
    ('reset_quiz(uuid, boolean)', 'delete from bonuses where quiz_id = p_quiz;', 'delete from bonuses where quiz_id = p_quiz;
  delete from polls where quiz_id = p_quiz;'),
    -- Papperskorgen
    ('quiz_parts()', '(15, ''live_state'',', '(20, ''polls'', ''x.quiz_id = $1''),
    (21, ''poll_votes'', ''x.quiz_id = $1''),
    (22, ''poll_wishes'', ''x.quiz_id = $1''),
    (23, ''poll_done'', ''x.quiz_id = $1''),
    (15, ''live_state'','),
    -- Rensningen efter 30 dagar
    ('people_purge()', 'delete from team_trash where deleted_at < lim;', 'delete from team_trash where deleted_at < lim;
  delete from polls where used_at < lim;'),
    ('people_purge()', '''proposals'', ''bets'']', '''proposals'', ''bets'', ''polls'', ''poll_votes'', ''poll_wishes'', ''poll_done'']'),
    ('people_purge()', 'jsonb_array_length(coalesce(q.data -> ''answers'', ''[]'')) > 0', 'jsonb_array_length(coalesce(q.data -> ''answers'', ''[]'')) + jsonb_array_length(coalesce(q.data -> ''polls'', ''[]'')) > 0')
  ) v(fn, was, now_) loop
    -- Körs filen från Windows får raderna ett extra tecken på slutet (chr 13). Raderna i quiz_parts är justerade med mellanslag.
    src := regexp_replace(replace(pg_get_functiondef(x.fn::regprocedure), chr(13), ''), '\((\d+),\s+''', '(\1, ''', 'g');
    x.was := replace(x.was, chr(13), ''); x.now_ := replace(x.now_, chr(13), '');
    if position(x.now_ in src) > 0 then continue; end if;   -- redan tillagt
    if position(x.was in src) = 0 then raise exception 'Hittar inte rätt ställe i %', x.fn; end if;
    execute replace(src, x.was, x.now_);
  end loop;
end $$;

-- 8. Behörigheter
do $$
declare f text;
begin
  foreach f in array array['poll_info(uuid, text)', 'poll_all(uuid)', 'poll_open(uuid, text, boolean, boolean)', 'poll_vote(uuid, text, text)',
                           'poll_wish(uuid, text, text)', 'poll_pick(uuid, boolean, boolean)'] loop
    execute format('revoke all on function %s from public', f);
    execute format('grant execute on function %s to anon, authenticated', f);
  end loop;
  foreach f in array array['poll_conf(uuid, text)', 'poll_state(polls, boolean)', 'poll_ctx(uuid, text, text)'] loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
  end loop;
end $$;
notify pgrst, 'reload schema';
