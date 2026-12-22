-- Steg 33: mediebiblioteket. Alla bilder, ljud och videor som laddats upp får en rad i tabellen media,
-- så att samma fil kan användas på flera slajdar och i flera quiz utan att laddas upp igen.
-- Filer som redan ligger i mappen "media" läggs in av sig själva första gången biblioteket öppnas.
-- Kör hela filen i Supabase SQL Editor. Den går att köra flera gånger, och inget som finns ändras eller tas bort.

create table if not exists media (
  id uuid primary key default gen_random_uuid(),
  store text not null default 'supabase',     -- var filen ligger. Cloudflare R2 blir 'r2'
  path text not null,                         -- sökvägen i mappen
  kind text not null check (kind in ('image','audio','video')),
  name text not null default '',
  size bigint not null default 0,
  hash text,                                  -- filens fingeravtryck (SHA-256), för att känna igen samma fil
  poster text,                                -- videons stillbild
  thumb text,                                 -- liten bild till biblioteket
  created_by text,
  created_at timestamptz not null default now(),
  unique (store, path)
);
create index if not exists media_hash on media (hash);
alter table media enable row level security;  -- inga regler: tabellen nås bara via funktionerna här nedanför

-- Lägg in filer som finns i mappen men saknas i tabellen. Videornas stillbilder och de små bilderna hoppas över.
create or replace function media_sync() returns void
language plpgsql security definer set search_path = public, storage as $$
begin
  -- Rader vars fil har tagits bort direkt i Supabase
  delete from media m where m.store = 'supabase'
    and not exists (select 1 from storage.objects o where o.bucket_id = 'media' and o.name = m.path);
  insert into media (path, kind, size, created_at, poster, name)
  select o.name, k.kind, coalesce((o.metadata ->> 'size')::bigint, 0), o.created_at,
    case when k.kind = 'video' then (select p.name from storage.objects p
      where p.bucket_id = 'media' and p.name = regexp_replace(o.name, '\.[^.]+$', '.jpg')) end,
    coalesce(n.name, '')
  from storage.objects o
  cross join lateral (select case
    when o.metadata ->> 'mimetype' like 'image/%' then 'image'
    when o.metadata ->> 'mimetype' like 'audio/%' then 'audio'
    when o.metadata ->> 'mimetype' like 'video/%' then 'video' end as kind) k
  -- Ljud och video har ett namn på slajden där de används
  left join lateral (
    select x.n as name from presentations p
      cross join lateral jsonb_array_elements(coalesce(p.deck -> 'slides', '[]')) s
      cross join lateral (
        select a ->> 'name' as n, a ->> 'url' as u from jsonb_array_elements(coalesce(s -> 'audio', '[]')) a
        union all select i ->> 'name', i ->> 'src' from jsonb_array_elements(coalesce(s -> 'items', '[]')) i where i ->> 'type' = 'video') x
    where k.kind <> 'image' and x.n <> '' and right(x.u, length(o.name)) = o.name limit 1) n on true
  where o.bucket_id = 'media' and k.kind is not null
    and o.name not like 'mini/%' and o.name !~ '/video/[^/]+\.jpg$'
    and not exists (select 1 from media m where m.store = 'supabase' and m.path = o.name)
  on conflict (store, path) do nothing;
end $$;

-- Var varje fil används: filnamnet (ett slumpat id) letas upp i alla slajdar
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
$$;

create or replace function media_list() returns jsonb
language plpgsql security definer set search_path = public, storage as $$
begin
  if not is_host() then raise exception 'Bara värdarna ser biblioteket'; end if;
  perform media_sync();
  return jsonb_build_object(
    'used', coalesce((select sum((metadata ->> 'size')::bigint) from storage.objects where bucket_id = 'media'), 0),
    'files', coalesce((
      select jsonb_agg(to_jsonb(m) - 'hash' || jsonb_build_object('uses', coalesce(u.uses, '[]'::jsonb)) order by m.created_at desc)
      from media m left join (
        select file, jsonb_agg(jsonb_build_object('quiz', quiz_id, 'title', title, 'nr', nr) order by title, nr) as uses
        from media_uses() group by file) u on u.file = regexp_replace(m.path, '^.*/', '')), '[]'::jsonb));
end $$;

-- Finns filen redan? Samma fingeravtryck är säkert samma fil. Äldre filer saknar fingeravtryck,
-- så de med samma storlek skickas med och jämförs i webbläsaren.
create or replace function media_find(p_hash text, p_size bigint) returns jsonb
language plpgsql security definer set search_path = public as $$
begin
  if not is_host() then raise exception 'Bara värdarna ser biblioteket'; end if;
  perform media_sync();
  return coalesce((select jsonb_agg(to_jsonb(m) order by m.hash is null, m.created_at)
    from media m where m.hash = p_hash or (m.hash is null and m.size = p_size)), '[]'::jsonb);
end $$;

-- Spara en uppladdad fil i biblioteket, eller fyll i det som saknades
create or replace function media_add(p_file jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare r media;
begin
  if not is_host() then raise exception 'Bara värdarna kan ladda upp'; end if;
  insert into media (store, path, kind, name, size, hash, poster, thumb, created_by)
  values (coalesce(p_file ->> 'store', 'supabase'), p_file ->> 'path', p_file ->> 'kind', left(coalesce(p_file ->> 'name', ''), 120),
    coalesce((p_file ->> 'size')::bigint, 0), p_file ->> 'hash', p_file ->> 'poster', p_file ->> 'thumb', auth.jwt() ->> 'email')
  on conflict (store, path) do update set
    name = case when media.name = '' then excluded.name else media.name end,
    hash = coalesce(excluded.hash, media.hash), poster = coalesce(excluded.poster, media.poster),
    thumb = coalesce(excluded.thumb, media.thumb), created_by = coalesce(media.created_by, excluded.created_by)
  returning * into r;
  return to_jsonb(r);
end $$;

create or replace function media_rename(p_id uuid, p_name text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not is_host() then raise exception 'Bara värdarna kan byta namn'; end if;
  update media set name = left(trim(p_name), 120) where id = p_id;
end $$;

-- Ta bort ur biblioteket. En fil som används på en slajd går inte att ta bort. Själva filen tas sedan bort av appen.
create or replace function media_delete(p_id uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare r media; u record;
begin
  if not is_host() then raise exception 'Bara värdarna kan ta bort filer'; end if;
  select * into r from media where id = p_id;
  if r.id is null then return null; end if;
  select * into u from media_uses() where file = regexp_replace(r.path, '^.*/', '') order by title, nr limit 1;
  if found then raise exception 'Filen används i %', u.title || coalesce(', slajd ' || u.nr, ''); end if;
  delete from media where id = p_id;
  return to_jsonb(r);
end $$;

do $$ declare f text; begin
  foreach f in array array['media_sync()', 'media_uses()'] loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
  end loop;
  foreach f in array array['media_list()', 'media_find(text, bigint)', 'media_add(jsonb)', 'media_rename(uuid, text)', 'media_delete(uuid)'] loop
    execute format('revoke all on function %s from public', f);
    execute format('grant execute on function %s to anon, authenticated', f);
  end loop;
end $$;

-- För att få ta bort en fil måste värden också få se den i listan
drop policy if exists "värdar ser media" on storage.objects;
create policy "värdar ser media" on storage.objects for select to authenticated
  using (bucket_id = 'media' and public.is_host());
