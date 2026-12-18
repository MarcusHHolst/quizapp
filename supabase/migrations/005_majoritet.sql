-- Steg 7: flervalsfrågor räknas som klara (fylld prick på storbilden)
-- så fort laget har en majoritet, eller kaptenen har avgjort ett oavgjort läge.
-- Kör hela filen i Supabase SQL Editor. Den går att köra flera gånger.

create or replace function mc_decided(p_team uuid, p_question uuid) returns boolean
language plpgsql stable security definer set search_path = public as $$
declare act int; voters int; top1 int; top2 int; tied text[]; pick text;
begin
  select count(*) into act from members where team_id = p_team and last_seen > now() - interval '40 seconds';
  select count(*) into voters from votes where team_id = p_team and question_id = p_question;
  if voters = 0 then return false; end if;
  act := greatest(act, voters, 1);
  select n into top1 from (select count(*) n from votes where team_id = p_team and question_id = p_question group by choice order by 1 desc limit 1) x;
  -- Mer än hälften av de aktiva i laget har röstat på samma alternativ
  if top1 * 2 > act then return true; end if;
  -- Alla aktiva har röstat och kaptenen har avgjort ett lika läge
  select array_agg(choice) into tied from (select choice from votes where team_id = p_team and question_id = p_question
    group by choice having count(*) = top1) y;
  select captain_pick into pick from answers where team_id = p_team and question_id = p_question;
  return coalesce(voters >= act and cardinality(tied) > 1 and pick = any(tied), false);
end $$;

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
          when qq.kind = 'mc' and mc_decided(t.id, qq.id) then 'L'
          when qq.kind = 'mc' and exists (select 1 from votes vo where vo.question_id = qq.id and vo.team_id = t.id) then 'U'
          else '' end order by qq.position)
        from questions qq left join answers a on a.question_id = qq.id and a.team_id = t.id
        where qq.round_id = rnd.id)) order by t.created_at)
      from teams t where t.quiz_id = z.id), '[]'));

  elsif d ->> 'mode' = 'reveal' then
    select * into q from questions where id = (d ->> 'question')::uuid;
    res := res || jsonb_build_object('label', q.label, 'kind', q.kind, 'fields', q.fields, 'facit', q.facit, 'rows', coalesce((
      select jsonb_agg(jsonb_build_object('team', t.name, 'team_id', t.id, 'final', g.final, 'points', case when g.graded then g.points end) order by t.created_at)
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

do $$ begin
  execute 'revoke all on function mc_decided(uuid, uuid) from public, anon, authenticated';
  execute 'revoke all on function public_display(text) from public';
  execute 'grant execute on function public_display(text) to anon, authenticated';
end $$;
