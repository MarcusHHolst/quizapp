-- Steg 15: egna ljudfiler. Mappen "media" tar nu också emot ljud (mp3, m4a, wav m.fl.), högst 25 MB per fil.
-- Ljudet spelas bara från värddatorn, så storbilden, mobilerna och galleriet får slajden utan ljudlistan
-- (filnamnen kan avslöja svaret). Kör hela filen i Supabase SQL Editor. Den går att köra flera gånger.

update storage.buckets set file_size_limit = 26214400, allowed_mime_types = array[
  'image/jpeg','image/png','image/gif','image/webp',
  'audio/mpeg','audio/mp3','audio/mp4','audio/x-m4a','audio/m4a','audio/aac','audio/wav','audio/x-wav','audio/wave',
  'audio/ogg','audio/webm','audio/flac','audio/x-flac']
where id = 'media';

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
    res := res || jsonb_build_object('label', q.label, 'kind', q.kind, 'fields', q.fields, 'facit', q.facit, 'rows', coalesce((
      select jsonb_agg(jsonb_build_object('team', t.name, 'team_id', t.id, 'final', g.final, 'points', case when g.graded then g.points end) order by t.created_at)
      from teams t left join grades g on g.team_id = t.id and g.question_id = q.id
      where t.quiz_id = z.id), '[]'));

  elsif d ->> 'mode' = 'slide' then
    select coalesce(deck -> 'slides', '[]') into dk from presentations where quiz_id = z.id;
    dk := coalesce(dk, '[]');
    res := res || jsonb_build_object('total', jsonb_array_length(dk), 'slide', (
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

do $$ begin
  execute 'revoke all on function public_display(text) from public';
  execute 'grant execute on function public_display(text) to anon, authenticated';
end $$;

create or replace function quiz_gallery() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not is_host() then raise exception 'Bara värdarna ser galleriet'; end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'quiz_id', p.quiz_id,
      'first', (p.deck -> 'slides' -> 0) - 'q' - 'notes' - 'audio',
      'slides', jsonb_array_length(coalesce(p.deck -> 'slides', '[]')),
      'questions', (select count(*) from jsonb_array_elements(coalesce(p.deck -> 'slides', '[]')) s where s ->> 'kind' = 'question')))
    from presentations p), '[]'::jsonb);
end $$;

do $$ begin
  execute 'revoke all on function quiz_gallery() from public';
  execute 'grant execute on function quiz_gallery() to anon, authenticated';
end $$;
