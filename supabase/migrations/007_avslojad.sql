-- Steg 9: kom ihåg vilka frågor som är avslöjade, så värdvyn kan fälla ihop dem.
-- Kör hela filen i Supabase SQL Editor. Den går att köra flera gånger.

alter table questions add column if not exists revealed_at timestamptz;
grant select (revealed_at) on questions to anon, authenticated;

create or replace function set_display(p_quiz uuid, p_display jsonb) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not is_host() then raise exception 'Bara värdarna styr storbilden'; end if;
  if coalesce(p_display ->> 'mode', '') not in ('lobby','status','grading','reveal','scores','podium') then raise exception 'Okänt läge'; end if;
  update quizzes set display = p_display, display_rev = display_rev + 1 where id = p_quiz;
  if p_display ->> 'mode' = 'reveal' then
    update questions set revealed_at = now() where id = (p_display ->> 'question')::uuid and revealed_at is null;
  end if;
end $$;

create or replace function reset_quiz(p_quiz uuid, p_teams boolean) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not is_host() then raise exception 'Bara värdarna kan nollställa'; end if;
  delete from answers where question_id in (select q.id from questions q join rounds r on r.id = q.round_id where r.quiz_id = p_quiz);
  delete from votes   where question_id in (select q.id from questions q join rounds r on r.id = q.round_id where r.quiz_id = p_quiz);
  delete from grades  where question_id in (select q.id from questions q join rounds r on r.id = q.round_id where r.quiz_id = p_quiz);
  update rounds set status = 'draft' where quiz_id = p_quiz;
  update questions set revealed_at = null where round_id in (select id from rounds where quiz_id = p_quiz);
  if p_teams then delete from teams where quiz_id = p_quiz; end if;
  update quizzes set display = '{"mode":"lobby"}', display_rev = display_rev + 1 where id = p_quiz;
end $$;
