-- 030: Rätt, halvt rätt eller fel för varje del av ett svar (ruta, rad eller förslag).
-- Värdarnas bedömning sparas i databasen, så att båda värdarna och lagens mobiler ser samma sak.
-- Går att köra flera gånger. Befintliga svar och poäng ändras inte.

-- 1. En bedömning per del: 1 = rätt, 0.5 = halvt rätt, 0 = fel. Tomt = appens eget förslag gäller.
alter table grades add column if not exists marks jsonb;

-- Ändras lagets svar (rundan öppnas och stängs igen) gäller inte den gamla bedömningen per del längre
create or replace function clear_marks() returns trigger
language plpgsql set search_path = public as $$
begin
  new.marks := null;
  return new;
end $$;
drop trigger if exists grades_clear_marks on grades;
create trigger grades_clear_marks before update of final on grades
  for each row when (old.final is distinct from new.final) execute function clear_marks();

-- 2. Spara poängen och bedömningen per del på samma gång
create or replace function set_marks(p_team uuid, p_question uuid, p_points numeric, p_marks jsonb) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not is_host() then raise exception 'Bara värdarna kan rätta'; end if;
  if jsonb_typeof(p_marks) is distinct from 'array' or jsonb_array_length(p_marks) > 500
     or exists (select 1 from jsonb_array_elements(p_marks) m where m not in ('0', '0.5', '1')) then
    raise exception 'Ogiltig bedömning';
  end if;
  perform set_points(p_team, p_question, p_points);
  update grades set marks = p_marks where team_id = p_team and question_id = p_question;
end $$;

-- 3. Avslöjandet skickar med bedömningen, bara för frågan som värdarna avslöjar just då
create or replace function public_display(p_quiz_code text) returns json
language plpgsql stable security definer set search_path = public as $$
declare z quizzes; d jsonb; res jsonb; q questions; rnd rounds; dk jsonb;
begin
  select * into z from quizzes where join_code = p_quiz_code;
  if z.id is null then raise exception 'Hittar inget quiz'; end if;
  d := z.display;
  res := jsonb_build_object('quiz_id', z.id, 'title', z.title, 'join_code', z.join_code, 'rev', z.display_rev, 'mode', d ->> 'mode');

  if d ->> 'mode' = 'lobby' then
    res := res || jsonb_build_object('teams', coalesce((select jsonb_agg(name order by created_at) from teams where quiz_id = z.id), '[]'));

  elsif d ->> 'mode' in ('status','grading') then
    select * into rnd from rounds where id = (d ->> 'round')::uuid;
    res := res || jsonb_build_object('round', rnd.title, 'rows', coalesce((
      select jsonb_agg(jsonb_build_object('team', t.name, 'states', (
        select jsonb_agg(case
          when qq.kind = 'text' and a.locked_at is not null then 'L'
          when qq.kind = 'text' and exists (select 1 from unnest(a.vals) v where trim(v) <> '') then 'U'
          when qq.kind = 'mc' and mc_decided(t.id, qq.id) then 'L'
          when qq.kind = 'mc' and exists (select 1 from votes vo where vo.question_id = qq.id and vo.team_id = t.id) then 'U'
          else '' end order by qq.position)
        from questions qq left join answers a on a.question_id = qq.id and a.team_id = t.id
        where qq.round_id = rnd.id)) order by t.created_at)
      from teams t where t.quiz_id = z.id), '[]'));

  elsif d ->> 'mode' = 'reveal' then
    select * into q from questions where id = (d ->> 'question')::uuid;
    res := res || jsonb_build_object('label', q.label, 'kind', q.kind, 'fields', q.fields, 'facit', q.facit, 'layout', q.layout, 'rows', coalesce((
      select jsonb_agg(jsonb_build_object('team', t.name, 'team_id', t.id, 'final', g.final, 'marks', case when g.graded then g.marks end, 'points', case when g.graded then g.points end) order by t.created_at)
      from teams t left join grades g on g.team_id = t.id and g.question_id = q.id
      where t.quiz_id = z.id), '[]'));

  elsif d ->> 'mode' = 'slide' then
    select coalesce(deck -> 'slides', '[]') into dk from presentations where quiz_id = z.id;
    dk := coalesce(dk, '[]');
    res := res || jsonb_build_object('total', jsonb_array_length(dk), 'media', d -> 'media',
      'videos', coalesce((select jsonb_agg(distinct it ->> 'src') from jsonb_array_elements(dk) s, jsonb_array_elements(coalesce(s -> 'items', '[]')) it
        where it ->> 'type' = 'video' and it ->> 'src' like 'https://%'), '[]'),
      'slide', (
      select (e.s - 'q' - 'notes' - 'audio') || jsonb_build_object('nr', e.i) from jsonb_array_elements(dk) with ordinality as e(s, i)
      where e.s ->> 'id' = d ->> 'slide' limit 1));

  elsif d ->> 'mode' in ('scores','podium') then
    res := res || jsonb_build_object('rows', coalesce((
      select jsonb_agg(x order by (x ->> 'points')::numeric desc, x ->> 'team') from (
        select jsonb_build_object('team', t.name, 'team_id', t.id,
          'points', coalesce((select sum(g.points) from grades g where g.team_id = t.id and g.graded), 0)) x
        from teams t where t.quiz_id = z.id) s), '[]'));
  end if;
  return res;
end $$;

-- 4. Behörigheter
do $$
declare f text;
begin
  foreach f in array array['set_marks(uuid, uuid, numeric, jsonb)', 'public_display(text)'] loop
    execute format('revoke all on function %s from public', f);
    execute format('grant execute on function %s to anon, authenticated', f);
  end loop;
end $$;
