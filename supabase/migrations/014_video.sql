-- Steg 16: video. Mappen "media" tar nu också emot videofiler (mp4, webm, mov), högst 50 MB per fil,
-- vilket är gränsen på Supabase gratisnivå. Storbilden får veta play/paus/börja om (display.media)
-- och vilka egna videor presentationen har, så de kan laddas ner i förväg.
-- media_usage() visar hur mycket av utrymmet som används. Kör hela filen i Supabase SQL Editor.
-- Den går att köra flera gånger.

update storage.buckets set file_size_limit = 52428800, allowed_mime_types = array[
  'image/jpeg','image/png','image/gif','image/webp',
  'audio/mpeg','audio/mp3','audio/mp4','audio/x-m4a','audio/m4a','audio/aac','audio/wav','audio/x-wav','audio/wave',
  'audio/ogg','audio/webm','audio/flac','audio/x-flac',
  'video/mp4','video/webm','video/quicktime','video/x-m4v']
where id = 'media';

create or replace function media_usage() returns bigint
language plpgsql stable security definer set search_path = public, storage as $$
begin
  if not is_host() then raise exception 'Bara värdarna'; end if;
  return coalesce((select sum((metadata ->> 'size')::bigint) from storage.objects where bucket_id = 'media'), 0);
end $$;

do $$ begin
  execute 'revoke all on function media_usage() from public';
  execute 'grant execute on function media_usage() to anon, authenticated';
end $$;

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

do $$ begin
  execute 'revoke all on function public_display(text) from public';
  execute 'grant execute on function public_display(text) to anon, authenticated';
end $$;

