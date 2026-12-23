-- 038: Max antal per lag, per quiz.
-- Kör hela filen i Supabase SQL Editor. Den går att köra flera gånger.
--
-- Värdarna väljer 1–10 i menyn i Kör quiz. Standard är 5, som tidigare.
-- Fungerar även från en kopplad platta (can_control, se 031).
-- Sänks gränsen under kvällen får alla som redan är med vara kvar, men ingen ny släpps in.

-- 1. Ny kolumn
alter table quizzes add column if not exists team_max int not null default 5;
alter table quizzes drop constraint if exists quizzes_team_max_check;
alter table quizzes add constraint quizzes_team_max_check check (team_max between 1 and 10);

-- 2. Ändra gränsen
create or replace function set_team_max(p_quiz uuid, p_max int) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not can_control(p_quiz) then raise exception 'Bara värdarna kan ändra antalet per lag'; end if;
  if p_max is null or p_max < 1 or p_max > 10 then raise exception 'Välj mellan 1 och 10 per lag'; end if;
  update quizzes set team_max = p_max where id = p_quiz;
end $$;

-- 3. Gå med i laget: som förut, men med quizets egen gräns
create or replace function join_team(p_team_code text, p_member_name text)
returns json language plpgsql security definer set search_path = public as $$
declare t teams; m members; mx int;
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
  select team_max into mx from quizzes where id = t.quiz_id;
  if (select count(*) from members where team_id = t.id) >= mx then
    raise exception 'Laget är fullt, max % i varje lag', mx;
  end if;
  insert into members (team_id, name, user_id) values (t.id, trim(p_member_name), auth.uid()) returning * into m;
  return json_build_object('team_id', t.id, 'member_id', m.id);
end $$;

-- 4. Flytta en person: som förut, men med quizets egen gräns
create or replace function move_member(p_member uuid, p_team uuid) returns void
language plpgsql security definer set search_path = public as $$
declare m members; src teams; dst teams; mx int;
begin
  if not can_control((select t_.quiz_id from teams t_ where t_.id = p_team)) then raise exception 'Bara värdarna kan flytta lagmedlemmar'; end if;
  select * into m from members where id = p_member for update;
  if not found then raise exception 'Personen finns inte längre'; end if;
  select * into src from teams where id = m.team_id;
  select * into dst from teams where id = p_team for update;
  if not found then raise exception 'Laget finns inte längre'; end if;
  if dst.quiz_id <> src.quiz_id then raise exception 'Lagen är inte med i samma quiz'; end if;
  if dst.id = src.id then return; end if;
  select team_max into mx from quizzes where id = dst.quiz_id;
  if (select count(*) from members where team_id = dst.id) >= mx then
    raise exception '% är fullt, max % i varje lag', dst.name, mx;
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

-- 5. Behörigheter
do $$
declare f text;
begin
  foreach f in array array['set_team_max(uuid, int)', 'join_team(text, text)', 'move_member(uuid, uuid)'] loop
    execute format('revoke all on function %s from public', f);
    execute format('grant execute on function %s to anon, authenticated', f);
  end loop;
end $$;
