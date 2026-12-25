-- 040: Papperskorgen och säkerhetskopian.
-- Kör hela filen i Supabase SQL Editor. Den går att köra flera gånger. Inget som finns ändras eller tas bort.
--
-- Papperskorgen: när ett quiz tas bort sparas först allt som hör till det (frågor, slajder, lag, svar och poäng)
-- som en enda rad i quiz_trash. Sedan tas quizet bort precis som förut, så att mobilerna och storbilden inte
-- märker någon skillnad. Återställ lägger tillbaka raderna exakt som de var. Efter 30 dagar rensas raden.
--
-- Säkerhetskopian: quiz_copies ger värdens webbläsare alla quiz utan lag och svar, och webbläsaren lägger kopian
-- i Cloudflare (se src/backup.js). copy_restore gör ett nytt quiz av en sådan kopia och skriver aldrig över något.

create table if not exists quiz_trash (
  quiz_id uuid primary key,
  title text not null,
  quiz_date date,
  slides int not null default 0,
  deleted_by text,
  deleted_at timestamptz not null default now(),
  data jsonb not null                          -- { tabellens namn: [raderna] }
);
create index if not exists quiz_trash_at on quiz_trash (deleted_at);
alter table quiz_trash enable row level security;   -- inga regler: tabellen nås bara via funktionerna här nedanför
revoke all on quiz_trash from public, anon, authenticated;

-- 1. Tabellerna som hör till ett quiz, i den ordning de måste läggas tillbaka, och vilka rader som är quizets.
-- NY TABELL SOM HÖR TILL ETT QUIZ? Lägg till den här, annars följer den inte med ur papperskorgen.
create or replace function quiz_parts() returns table (nr int, tab text, cond text)
language sql immutable set search_path = public as $$
  values
    (1,  'quizzes',        'x.id = $1'),
    (2,  'rounds',         'x.quiz_id = $1'),
    (3,  'questions',      'x.round_id in (select id from rounds where quiz_id = $1)'),
    (4,  'presentations',  'x.quiz_id = $1'),
    (5,  'quiz_in_folder', 'x.quiz_id = $1'),
    (6,  'teams',          'x.quiz_id = $1'),
    (7,  'members',        'x.team_id in (select id from teams where quiz_id = $1)'),
    (8,  'answers',        'x.team_id in (select id from teams where quiz_id = $1)'),
    (9,  'votes',          'x.team_id in (select id from teams where quiz_id = $1)'),
    (10, 'proposals',      'x.team_id in (select id from teams where quiz_id = $1)'),
    (11, 'grades',         'x.team_id in (select id from teams where quiz_id = $1)'),
    (12, 'bonuses',        'x.quiz_id = $1'),
    (13, 'buzz_state',     'x.quiz_id = $1'),
    (14, 'buzzes',         'x.quiz_id = $1'),
    (15, 'live_state',     'x.quiz_id = $1')
$$;

create or replace function trash_purge() returns void
language sql security definer set search_path = public as $$
  delete from quiz_trash where deleted_at < now() - interval '30 days';
$$;

-- 2. Ta bort: lägg i papperskorgen först. Går inte det tas inget bort.
create or replace function delete_quiz(p_quiz uuid) returns void
language plpgsql security definer set search_path = public as $$
declare z quizzes; p record; rows_ jsonb; d jsonb := '{}';
begin
  if not is_host() then raise exception 'Bara värdarna kan ta bort quiz'; end if;
  select * into z from quizzes where id = p_quiz for update;
  if z.id is null then return; end if;   -- redan borttaget, t.ex. av den andra värden
  if z.join_code = 'test' then raise exception 'Testquizet får vara kvar'; end if;
  if exists (select 1 from rounds where quiz_id = p_quiz and status = 'open') then
    raise exception 'Quizet pågår just nu. Stäng rundan först.';
  end if;
  for p in select * from quiz_parts() order by nr loop
    execute format('select coalesce(jsonb_agg(to_jsonb(x)), ''[]'') from %I x where %s', p.tab, p.cond) into rows_ using p_quiz;
    d := d || jsonb_build_object(p.tab, rows_);
  end loop;
  insert into quiz_trash (quiz_id, title, quiz_date, slides, deleted_by, data)
    values (z.id, z.title, z.quiz_date, jsonb_array_length(coalesce(d #> '{presentations,0,deck,slides}', '[]')), auth.jwt() ->> 'email', d)
    on conflict (quiz_id) do update set title = excluded.title, quiz_date = excluded.quiz_date, slides = excluded.slides,
      deleted_by = excluded.deleted_by, deleted_at = now(), data = excluded.data;
  delete from quizzes where id = p_quiz;
  perform trash_purge();
end $$;

create or replace function trash_list() returns jsonb
language plpgsql security definer set search_path = public as $$
begin
  if not is_host() then raise exception 'Bara värdarna ser papperskorgen'; end if;
  perform trash_purge();
  return coalesce((select jsonb_agg(jsonb_build_object('id', quiz_id, 'title', title, 'date', quiz_date, 'slides', slides,
    'at', deleted_at, 'left', greatest(1, ceil(extract(epoch from deleted_at + interval '30 days' - now()) / 86400))) order by deleted_at desc)
    from quiz_trash), '[]'::jsonb);
end $$;

-- 3. Återställ: samma quiz med samma id, frågor, lag och poäng som när det togs bort.
create or replace function trash_restore(p_quiz uuid) returns text
language plpgsql security definer set search_path = public as $$
declare t quiz_trash; p record; rows_ jsonb; cols text; c text;
begin
  if not is_host() then raise exception 'Bara värdarna kan återställa quiz'; end if;
  select * into t from quiz_trash where quiz_id = p_quiz for update;
  if t.quiz_id is null then raise exception 'Quizet finns inte i papperskorgen längre'; end if;
  c := t.data #>> '{quizzes,0,join_code}';
  if exists (select 1 from quizzes where upper(join_code) = upper(c)) then
    -- Koden har hunnit gå till ett annat quiz: låna en ny från create_quiz
    c := create_quiz(t.title, t.quiz_date);
    delete from quizzes where join_code = c;
    t.data := jsonb_set(t.data, '{quizzes,0,join_code}', to_jsonb(c));
  end if;
  for p in select * from quiz_parts() order by nr loop
    rows_ := coalesce(t.data -> p.tab, '[]');
    if p.tab = 'quiz_in_folder' then   -- mappen kan vara borttagen sedan dess. Då hamnar quizet utanför mapparna.
      rows_ := coalesce((select jsonb_agg(r) from jsonb_array_elements(rows_) r
        where exists (select 1 from quiz_folders f where f.id = (r ->> 'folder')::uuid)), '[]');
    end if;
    if jsonb_array_length(rows_) = 0 then continue; end if;
    -- Bara kolumner som fanns när quizet togs bort. Nyare kolumner får sina standardvärden.
    select string_agg(quote_ident(a.attname), ', ' order by a.attnum) into cols from pg_attribute a
      where a.attrelid = p.tab::regclass and a.attnum > 0 and not a.attisdropped and a.attgenerated = '' and rows_ -> 0 ? a.attname::text;
    execute format('insert into %I (%s) select %s from jsonb_populate_recordset(null::%I, $1)', p.tab, cols, cols, p.tab) using rows_;
  end loop;
  delete from quiz_trash where quiz_id = p_quiz;
  return c;
end $$;

-- 4. Säkerhetskopian: alla quiz med rundor, frågor, facit, slajder och anteckningar. Inga lag, namn eller svar.
create or replace function quiz_copies() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not is_host() then raise exception 'Bara värdarna kan ta en säkerhetskopia'; end if;
  return jsonb_build_object('version', 1, 'at', now(), 'quizzes', coalesce((
    select jsonb_agg(jsonb_build_object('id', z.id, 'title', z.title, 'date', z.quiz_date,
      'deck', (select deck from presentations where quiz_id = z.id),
      'rounds', coalesce((select jsonb_agg(jsonb_build_object('title', r.title, 'questions', coalesce((
          -- En livefråga sparas tom, som när man kopierar ett quiz
          select jsonb_agg(jsonb_build_object('kind', case when q.live is null then q.kind else 'text' end,
            'label', coalesce(q.live ->> 'title', q.label), 'fields', case when q.live is null then q.fields else '{Svar}' end,
            'options', case when q.live is null then q.options else '{}' end,
            'facit', case when q.live is null then q.facit else '[""]' end, 'layout', q.layout, 'live', q.live - 'sent') order by q.position)
          from questions q where q.round_id = r.id), '[]'::jsonb)) order by r.position)
        from rounds r where r.quiz_id = z.id), '[]'::jsonb)) order by z.created_at)
    from quizzes z), '[]'::jsonb));
end $$;

-- 5. Gör ett nytt quiz av en kopia. Quizet som finns i dag rörs aldrig.
create or replace function copy_restore(p_copy jsonb, p_title text) returns text
language plpgsql security definer set search_path = public as $$
declare c text; nid uuid; rid uuid; r record;
begin
  if not is_host() then raise exception 'Bara värdarna kan återställa quiz'; end if;
  if jsonb_typeof(p_copy -> 'rounds') is distinct from 'array' then raise exception 'Kopian går inte att läsa'; end if;
  if length(p_copy::text) > 5000000 then raise exception 'Kopian är för stor'; end if;
  c := create_quiz(left(trim(p_title), 80), nullif(p_copy ->> 'date', '')::date);
  select id into nid from quizzes where join_code = c;
  for r in select value as v, ordinality as n from jsonb_array_elements(p_copy -> 'rounds') with ordinality loop
    insert into rounds (quiz_id, position, title) values (nid, r.n, r.v ->> 'title') returning id into rid;
    insert into questions (round_id, position, kind, label, fields, options, facit, layout, live)
      select rid, e.n, e.q ->> 'kind', e.q ->> 'label',
        array(select jsonb_array_elements_text(e.q -> 'fields')), array(select jsonb_array_elements_text(e.q -> 'options')),
        e.q -> 'facit', nullif(e.q -> 'layout', 'null'), nullif(e.q -> 'live', 'null') - 'sent'
      from jsonb_array_elements(coalesce(r.v -> 'questions', '[]')) with ordinality e(q, n);
  end loop;
  if jsonb_typeof(p_copy -> 'deck') = 'object' then
    insert into presentations (quiz_id, deck) values (nid, p_copy -> 'deck');
  end if;
  return c;
end $$;

-- 6. Biblioteket: en fil som används av ett quiz i papperskorgen räknas som använd, så att quizet går att få tillbaka helt.
create or replace function media_uses() returns table (file text, quiz_id uuid, title text, nr bigint)
language sql stable security definer set search_path = public as $$
  select distinct m[1], z.id, z.title, e.i
  from presentations p join quizzes z on z.id = p.quiz_id
    cross join lateral jsonb_array_elements(coalesce(p.deck -> 'slides', '[]')) with ordinality e(s, i)
    cross join lateral regexp_matches(e.s::text, '([0-9a-f-]{36}\.[a-z0-9]{2,5})', 'g') m
  union
  select distinct m[1], z.id, z.title, null::bigint
  from questions q join rounds r on r.id = q.round_id join quizzes z on z.id = r.quiz_id
    cross join lateral regexp_matches(coalesce(q.layout::text, ''), '([0-9a-f-]{36}\.[a-z0-9]{2,5})', 'g') m
  where not exists (select 1 from presentations p where p.quiz_id = z.id and strpos(p.deck::text, m[1]) > 0)
  union
  select distinct m[1], t.quiz_id, t.title || ' (i papperskorgen)', null::bigint
  from quiz_trash t
    cross join lateral regexp_matches(((t.data -> 'presentations') || (t.data -> 'questions'))::text, '([0-9a-f-]{36}\.[a-z0-9]{2,5})', 'g') m
  where t.deleted_at > now() - interval '30 days'
$$;

-- 7. Behörigheter
do $$ declare f text; begin
  foreach f in array array['quiz_parts()', 'trash_purge()', 'media_uses()'] loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
  end loop;
  foreach f in array array['delete_quiz(uuid)', 'trash_list()', 'trash_restore(uuid)', 'quiz_copies()', 'copy_restore(jsonb, text)'] loop
    execute format('revoke all on function %s from public', f);
    execute format('grant execute on function %s to anon, authenticated', f);
  end loop;
end $$;
