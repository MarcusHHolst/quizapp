-- 025: Friare flaggor, "Hissa flaggan" och reaktioner.
-- Kör hela filen i Supabase SQL Editor. Den går att köra flera gånger.
--
-- Flaggor: fritt färgval, fler mönster (hjärta, sicksack), mönster som kan upprepas och skalas,
-- större symboler och en ljus eller mörk ring bakom symbolen.
-- Hissa flaggan: kaptenen låser flaggan och markerar laget som redo innan quizet börjar.
-- Flaggan låses fortfarande av sig själv när första rundan öppnas.
-- Reaktioner: själva reaktionerna går direkt mellan telefonerna och storbilden (sparas inte),
-- här finns bara värdarnas av/på-knapp.

-- 1. Nya kolumner
alter table teams add column if not exists flag_ready timestamptz;                    -- när flaggan hissades (null = inte redo)
alter table quizzes add column if not exists reactions_on boolean not null default true;

-- 2. Kaptenen ändrar flaggan. Nytt: fler mönster och värden, och stopp när flaggan är hissad.
create or replace function set_flag(p_team uuid, p_flag jsonb) returns void
language plpgsql security definer set search_path = public as $$
declare me members; t teams; e text; s int; es int;
begin
  select * into me from members where team_id = p_team and user_id = auth.uid();
  if not found then raise exception 'Du är inte med i laget'; end if;
  update members set last_seen = now() where id = me.id;
  if me.id <> captain_of(p_team) then raise exception 'Bara kaptenen kan ändra flaggan'; end if;
  select * into t from teams where id = p_team;
  if t.flag_ready is not null then raise exception 'Flaggan är hissad. Be värdarna låsa upp den om ni vill ändra.'; end if;
  if not t.flag_open and exists (select 1 from rounds where quiz_id = t.quiz_id and status <> 'draft') then
    raise exception 'Flaggan är låst nu när quizet har börjat';
  end if;
  e := left(coalesce(p_flag ->> 'e', ''), 16);
  s := least(100, greatest(0, coalesce((p_flag ->> 's')::numeric, 50)::int));
  es := least(100, greatest(0, coalesce((p_flag ->> 'es')::numeric, 50)::int));
  if coalesce(p_flag ->> 'c1', '') !~ '^#[0-9a-fA-F]{6}$' or coalesce(p_flag ->> 'c2', '') !~ '^#[0-9a-fA-F]{6}$'
     or coalesce(p_flag ->> 'p', '') not in ('plain','hrand','vrand','kors','diag','kvad','cirkel','stjarna','kil','hjarta','sicksack') then
    raise exception 'Ogiltig flagga';
  end if;
  update teams set flag = jsonb_build_object('c1', lower(p_flag ->> 'c1'), 'c2', lower(p_flag ->> 'c2'), 'p', p_flag ->> 'p',
      'm', case when p_flag ->> 'm' = 'tile' then 'tile' else 'one' end, 's', s,
      'e', e, 'es', es, 'r', case when p_flag ->> 'r' in ('l','d') then p_flag ->> 'r' else '' end)
    where id = p_team;
end $$;

-- 3. Hissa flaggan: kaptenen sparar flaggan, låser den och markerar laget som redo
create or replace function raise_flag(p_team uuid, p_flag jsonb) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform set_flag(p_team, p_flag);
  update teams set flag_ready = now(), flag_open = false where id = p_team;
end $$;

-- 4. Värdarna: lås upp (då kan kaptenen ändra och hissa igen), lås igen eller nollställ
create or replace function host_flag(p_team uuid, p_action text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not is_host() then raise exception 'Bara värdarna kan ändra lagens flaggor'; end if;
  if p_action = 'unlock' then update teams set flag_open = true, flag_ready = null where id = p_team;
  elsif p_action = 'lock' then update teams set flag_open = false where id = p_team;
  elsif p_action = 'reset' then update teams set flag = null, flag_open = true, flag_ready = null where id = p_team;
  else raise exception 'Okänt val'; end if;
end $$;

-- 5. Värdarnas av/på-knapp för reaktionerna
create or replace function set_reactions(p_quiz uuid, p_on boolean) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not is_host() then raise exception 'Bara värdarna kan stänga av reaktionerna'; end if;
  update quizzes set reactions_on = p_on where id = p_quiz;
end $$;

-- 6. Nollställ quizet: som förut, och lagen får hissa sina flaggor igen
create or replace function reset_quiz(p_quiz uuid, p_teams boolean) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not is_host() then raise exception 'Bara värdarna kan nollställa'; end if;
  delete from answers where question_id in (select q.id from questions q join rounds r on r.id = q.round_id where r.quiz_id = p_quiz);
  delete from votes   where question_id in (select q.id from questions q join rounds r on r.id = q.round_id where r.quiz_id = p_quiz);
  delete from proposals where question_id in (select q.id from questions q join rounds r on r.id = q.round_id where r.quiz_id = p_quiz);
  delete from grades  where question_id in (select q.id from questions q join rounds r on r.id = q.round_id where r.quiz_id = p_quiz);
  update rounds set status = 'draft' where quiz_id = p_quiz;
  update questions set revealed_at = null, timer_total = null, closes_at = null, paused_left = null, expired_at = null
    where round_id in (select id from rounds where quiz_id = p_quiz);
  update members set ashore = false where team_id in (select id from teams where quiz_id = p_quiz);
  update teams set flag_ready = null, flag_open = false where quiz_id = p_quiz;
  if p_teams then delete from teams where quiz_id = p_quiz; end if;
  update quizzes set display = '{"mode":"lobby"}', display_rev = display_rev + 1 where id = p_quiz;
end $$;

-- 7. Behörigheter
do $$
declare f text;
begin
  foreach f in array array['set_flag(uuid, jsonb)', 'raise_flag(uuid, jsonb)', 'host_flag(uuid, text)', 'set_reactions(uuid, boolean)', 'reset_quiz(uuid, boolean)'] loop
    execute format('revoke all on function %s from public', f);
    execute format('grant execute on function %s to anon, authenticated', f);
  end loop;
end $$;
