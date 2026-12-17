-- Steg 5: rättning, ställning och storbild.
-- Kör hela filen en gång i Supabase: SQL Editor -> New query -> klistra in -> Run.

-- 1. Nya kolumner
alter table grades add column if not exists graded boolean not null default false;  -- värdarna har satt poängen
alter table quizzes add column if not exists display jsonb not null default '{"mode":"lobby"}';  -- vad storbilden visar
alter table quizzes add column if not exists display_rev int not null default 0;  -- ökar när storbilden ska uppdateras

-- 2. Hjälp: säg till storbilden att hämta nytt
create or replace function bump_display(p_quiz uuid) returns void
language sql security definer set search_path = public as $$
  update quizzes set display_rev = display_rev + 1 where id = p_quiz;
$$;

-- 3. Facit, bara för värdar
create or replace function host_facit(p_round uuid) returns table (question_id uuid, facit jsonb)
language plpgsql stable security definer set search_path = public as $$
begin
  if not is_host() then raise exception 'Bara värdarna ser facit'; end if;
  return query select q.id, q.facit from questions q where q.round_id = p_round;
end $$;

-- 4. Sätt poäng på ett svar (0, ½, 1 ... upp till antal fält)
create or replace function set_points(p_team uuid, p_question uuid, p_points numeric) returns void
language plpgsql security definer set search_path = public as $$
declare q questions; mx numeric; z uuid;
begin
  if not is_host() then raise exception 'Bara värdarna kan rätta'; end if;
  select * into q from questions where id = p_question;
  mx := case when q.kind = 'text' then cardinality(q.fields) else 1 end;
  if p_points < 0 or p_points > mx or (p_points * 2) <> floor(p_points * 2) then raise exception 'Ogiltig poäng'; end if;
  update grades set points = p_points, graded = true where team_id = p_team and question_id = p_question;
  if not found then raise exception 'Rundan är inte stängd än'; end if;
  select r.quiz_id into z from rounds r where r.id = q.round_id;
  perform bump_display(z);
end $$;

-- 5. Godkänn appens förslag för alla svar som inte är rättade än
--    p_items: [{"team_id": "...", "question_id": "...", "points": 1}, ...]
create or replace function apply_suggestions(p_round uuid, p_items jsonb) returns int
language plpgsql security definer set search_path = public as $$
declare it jsonb; n int := 0; q questions; mx numeric; p numeric; z uuid;
begin
  if not is_host() then raise exception 'Bara värdarna kan rätta'; end if;
  for it in select * from jsonb_array_elements(p_items) loop
    select * into q from questions where id = (it ->> 'question_id')::uuid and round_id = p_round;
    if q.id is null then continue; end if;
    mx := case when q.kind = 'text' then cardinality(q.fields) else 1 end;
    p := least(greatest(coalesce((it ->> 'points')::numeric, 0), 0), mx);
    update grades set points = p, suggested = p, graded = true
      where team_id = (it ->> 'team_id')::uuid and question_id = q.id and not graded;
    if found then n := n + 1; end if;
  end loop;
  select quiz_id into z from rounds where id = p_round;
  perform bump_display(z);
  return n;
end $$;

-- 6. Styr storbilden
create or replace function set_display(p_quiz uuid, p_display jsonb) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not is_host() then raise exception 'Bara värdarna styr storbilden'; end if;
  if coalesce(p_display ->> 'mode', '') not in ('lobby','status','grading','reveal','scores') then raise exception 'Okänt läge'; end if;
  update quizzes set display = p_display, display_rev = display_rev + 1 where id = p_quiz;
end $$;

-- Öppna/stäng runda styr också storbilden automatiskt
create or replace function set_round_status(p_round uuid, p_status text) returns void
language plpgsql security definer set search_path = public as $$
declare z uuid;
begin
  if not is_host() then raise exception 'Bara värdarna kan styra rundorna'; end if;
  if p_status not in ('draft','open','closed') then raise exception 'Okänd status'; end if;
  update rounds set status = p_status where id = p_round returning quiz_id into z;
  if p_status = 'closed' then perform finalize_round(p_round); end if;
  update quizzes set display_rev = display_rev + 1,
    display = case p_status when 'open' then jsonb_build_object('mode','status','round',p_round)
                            when 'closed' then jsonb_build_object('mode','grading','round',p_round)
                            else display end
    where id = z;
end $$;

-- 7. Det storbilden (och lagen) får se. Ingenting hemligt läcker här:
--    svar och facit visas bara för den fråga som värdarna valt att avslöja.
create or replace function public_display(p_quiz_code text) returns json
language plpgsql stable security definer set search_path = public as $$
declare z quizzes; d jsonb; res jsonb; q questions; rnd rounds;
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
          when qq.kind = 'mc' and exists (select 1 from votes vo where vo.question_id = qq.id and vo.team_id = t.id) then 'U'
          else '' end order by qq.position)
        from questions qq left join answers a on a.question_id = qq.id and a.team_id = t.id
        where qq.round_id = rnd.id)) order by t.created_at)
      from teams t where t.quiz_id = z.id), '[]'));

  elsif d ->> 'mode' = 'reveal' then
    select * into q from questions where id = (d ->> 'question')::uuid;
    res := res || jsonb_build_object('label', q.label, 'kind', q.kind, 'fields', q.fields, 'facit', q.facit, 'rows', coalesce((
      select jsonb_agg(jsonb_build_object('team', t.name, 'final', g.final, 'points', case when g.graded then g.points end) order by t.created_at)
      from teams t left join grades g on g.team_id = t.id and g.question_id = q.id
      where t.quiz_id = z.id), '[]'));

  elsif d ->> 'mode' = 'scores' then
    res := res || jsonb_build_object('rows', coalesce((
      select jsonb_agg(x order by (x ->> 'points')::numeric desc, x ->> 'team') from (
        select jsonb_build_object('team', t.name, 'team_id', t.id,
          'points', coalesce((select sum(g.points) from grades g where g.team_id = t.id and g.graded), 0)) x
        from teams t where t.quiz_id = z.id) s), '[]'));
  end if;
  return res;
end $$;

-- 8. Behörigheter
do $$
declare f text;
begin
  foreach f in array array['host_facit(uuid)','set_points(uuid,uuid,numeric)','apply_suggestions(uuid,jsonb)',
                           'set_display(uuid,jsonb)','set_round_status(uuid,text)','public_display(text)'] loop
    execute format('revoke all on function %s from public', f);
    execute format('grant execute on function %s to anon, authenticated', f);
  end loop;
  execute 'revoke all on function bump_display(uuid) from public, anon, authenticated';
end $$;

-- Kolumnerna display och display_rev ska gå att läsa (quizzes är redan läsbar för alla)
grant select on quizzes to anon, authenticated;

-- 9. Live: storbilden och lagen lyssnar på quizzes
do $$ begin
  alter publication supabase_realtime add table quizzes;
exception when duplicate_object or undefined_object then null;
end $$;
