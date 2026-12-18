-- Steg 10: egen presentatör. Bildspel per quiz, bilder i Supabase Storage och ett nytt
-- läge "slide" på storbilden. Kör hela filen i Supabase SQL Editor. Den går att köra flera gånger.

-- 1. Presentationen sparas som en hel bunt bilder per quiz.
--    Bara värdarna kan läsa den, så lagen inte kan tjuvkika på kommande frågor.
create table if not exists presentations (
  quiz_id uuid primary key references quizzes(id) on delete cascade,
  deck jsonb not null default '{"slides":[]}',
  updated_at timestamptz not null default now()
);
alter table presentations enable row level security;
drop policy if exists "bara värd" on presentations;
create policy "bara värd" on presentations for select using (is_host());

create or replace function get_presentation(p_quiz uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not is_host() then raise exception 'Bara värdarna ser presentationen'; end if;
  return coalesce((select deck from presentations where quiz_id = p_quiz), '{"slides":[]}'::jsonb);
end $$;

create or replace function save_presentation(p_quiz uuid, p_deck jsonb) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not is_host() then raise exception 'Bara värdarna kan ändra presentationen'; end if;
  if jsonb_typeof(p_deck -> 'slides') <> 'array' then raise exception 'Fel format på presentationen'; end if;
  if length(p_deck::text) > 2000000 then raise exception 'Presentationen är för stor'; end if;
  insert into presentations (quiz_id, deck, updated_at) values (p_quiz, p_deck, now())
    on conflict (quiz_id) do update set deck = excluded.deck, updated_at = now();
  -- Visas en bild på storbilden just nu syns ändringen direkt
  update quizzes set display_rev = display_rev + 1 where id = p_quiz and display ->> 'mode' = 'slide';
end $$;

-- 2. Nytt läge på storbilden: 'slide'
create or replace function set_display(p_quiz uuid, p_display jsonb) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not is_host() then raise exception 'Bara värdarna styr storbilden'; end if;
  if coalesce(p_display ->> 'mode', '') not in ('lobby','status','grading','reveal','scores','podium','slide') then raise exception 'Okänt läge'; end if;
  update quizzes set display = p_display, display_rev = display_rev + 1 where id = p_quiz;
  if p_display ->> 'mode' = 'reveal' then
    update questions set revealed_at = now() where id = (p_display ->> 'question')::uuid and revealed_at is null;
  end if;
end $$;

-- 3. Det storbilden och mobilerna får veta. I läget 'slide' skickas bara bilden som visas.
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
      select e.s || jsonb_build_object('nr', e.i) from jsonb_array_elements(dk) with ordinality as e(s, i)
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
  execute 'revoke all on function set_display(uuid, jsonb) from public';
  execute 'grant execute on function set_display(uuid, jsonb) to anon, authenticated';
  execute 'revoke all on function public_display(text) from public';
  execute 'grant execute on function public_display(text) to anon, authenticated';
  execute 'revoke all on function get_presentation(uuid) from public';
  execute 'grant execute on function get_presentation(uuid) to anon, authenticated';
  execute 'revoke all on function save_presentation(uuid, jsonb) from public';
  execute 'grant execute on function save_presentation(uuid, jsonb) to anon, authenticated';
end $$;

-- 4. Bilder: en öppen mapp "media" där alla kan se bilderna men bara värdarna lägga in.
--    Högst 10 MB per fil. Appen krymper bilderna innan de laddas upp.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('media', 'media', true, 10485760, array['image/jpeg','image/png','image/gif','image/webp'])
on conflict (id) do update set public = true, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "värdar laddar upp media" on storage.objects;
create policy "värdar laddar upp media" on storage.objects for insert to authenticated
  with check (bucket_id = 'media' and public.is_host());
drop policy if exists "värdar ändrar media" on storage.objects;
create policy "värdar ändrar media" on storage.objects for update to authenticated
  using (bucket_id = 'media' and public.is_host());
drop policy if exists "värdar tar bort media" on storage.objects;
create policy "värdar tar bort media" on storage.objects for delete to authenticated
  using (bucket_id = 'media' and public.is_host());
