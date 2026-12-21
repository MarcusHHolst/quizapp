-- 027: Testläge och flytta en lagmedlem.
-- Kör hela filen i Supabase SQL Editor. Den går att köra flera gånger.
--
-- Testläge: värdarna slår på det per quiz i Kör quiz. Då visar lagens mobiler
-- "Börja om på den här telefonen", och värdvy och storbild får en orange TESTLÄGE-rand.
-- Nollställ stänger alltid av testläget, så en riktig kväll börjar i skarpt läge.
--
-- Flytta: bara värdarna kan flytta en person till ett annat lag. Personen hamnar sist
-- i det nya laget (blir alltså inte kapten där av sig själv), och hens röster, förslag
-- och godkännanden i det gamla laget tas bort. Lagets svar finns kvar.

-- 1. Nya kolumner
alter table quizzes add column if not exists test_mode boolean not null default false;
alter table teams add column if not exists roster_rev int not null default 0;   -- ökar när någon flyttas, så mobilerna laddar om laget

-- 2. Testläget av och på
create or replace function set_test_mode(p_quiz uuid, p_on boolean) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not is_host() then raise exception 'Bara värdarna kan ändra testläget'; end if;
  update quizzes set test_mode = p_on where id = p_quiz;
end $$;

-- 3. Flytta en person till ett annat lag i samma quiz
create or replace function move_member(p_member uuid, p_team uuid) returns void
language plpgsql security definer set search_path = public as $$
declare m members; src teams; dst teams;
begin
  if not is_host() then raise exception 'Bara värdarna kan flytta lagmedlemmar'; end if;
  select * into m from members where id = p_member for update;
  if not found then raise exception 'Personen finns inte längre'; end if;
  select * into src from teams where id = m.team_id;
  select * into dst from teams where id = p_team for update;
  if not found then raise exception 'Laget finns inte längre'; end if;
  if dst.quiz_id <> src.quiz_id then raise exception 'Lagen är inte med i samma quiz'; end if;
  if dst.id = src.id then return; end if;
  if (select count(*) from members where team_id = dst.id) >= 5 then
    raise exception '% är fullt, max 5 personer', dst.name;
  end if;

  -- Det personen gjort i det gamla laget följer inte med
  delete from votes where member_id = m.id;
  delete from proposals where member_id = m.id;
  update answers set approved_by = array_remove(approved_by, m.id) where team_id = src.id and m.id = any(approved_by);

  update members set team_id = dst.id, joined_at = clock_timestamp(), ashore = false where id = m.id;
  update teams set roster_rev = roster_rev + 1 where id in (src.id, dst.id);

  -- Svar som bara väntade på personens godkännande låses nu i det gamla laget
  perform check_locks(src.id);
end $$;

-- 4. Nollställ quizet: som förut, och testläget stängs av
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
  update quizzes set display = '{"mode":"lobby"}', display_rev = display_rev + 1, test_mode = false where id = p_quiz;
end $$;

-- 5. Behörigheter
do $$
declare f text;
begin
  foreach f in array array['set_test_mode(uuid, boolean)', 'move_member(uuid, uuid)', 'reset_quiz(uuid, boolean)'] loop
    execute format('revoke all on function %s from public', f);
    execute format('grant execute on function %s to anon, authenticated', f);
  end loop;
end $$;
