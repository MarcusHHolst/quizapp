-- Steg 34: mappar i mediebiblioteket, med undermappar. En mapp är bara ett sätt att sortera listan.
-- Själva filerna ligger kvar där de är, så slajderna påverkas aldrig av att en fil flyttas.
-- Kör hela filen i Supabase SQL Editor. Den går att köra flera gånger, och inget som finns ändras eller tas bort.

create table if not exists media_folders (
  id uuid primary key default gen_random_uuid(),
  parent uuid references media_folders(id),    -- mappen den ligger i, eller tomt längst ut
  name text not null check (name <> ''),
  created_by text,
  created_at timestamptz not null default now()
);
alter table media_folders enable row level security;  -- inga regler: tabellen nås bara via funktionerna här nedanför
alter table media add column if not exists folder uuid references media_folders(id) on delete set null;

-- Som förut, men med mapparna
create or replace function media_list() returns jsonb
language plpgsql security definer set search_path = public, storage as $$
begin
  if not is_host() then raise exception 'Bara värdarna ser biblioteket'; end if;
  perform media_sync();
  return jsonb_build_object(
    'used', coalesce((select sum((metadata ->> 'size')::bigint) from storage.objects where bucket_id = 'media'), 0),
    'folders', coalesce((select jsonb_agg(jsonb_build_object('id', f.id, 'parent', f.parent, 'name', f.name)) from media_folders f), '[]'::jsonb),
    'files', coalesce((
      select jsonb_agg(to_jsonb(m) - 'hash' || jsonb_build_object('uses', coalesce(u.uses, '[]'::jsonb)) order by m.created_at desc)
      from media m left join (
        select file, jsonb_agg(jsonb_build_object('quiz', quiz_id, 'title', title, 'nr', nr) order by title, nr) as uses
        from media_uses() group by file) u on u.file = regexp_replace(m.path, '^.*/', '')), '[]'::jsonb));
end $$;

-- Ny mapp (p_id är tomt) eller nytt namn på en mapp som finns
create or replace function media_folder_save(p_id uuid, p_name text, p_parent uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare r media_folders; n text := left(trim(coalesce(p_name, '')), 60);
begin
  if not is_host() then raise exception 'Bara värdarna kan ändra mapparna'; end if;
  if n = '' then raise exception 'Mappen behöver ett namn'; end if;
  if p_id is null then
    insert into media_folders (name, parent, created_by) values (n, p_parent, auth.jwt() ->> 'email') returning * into r;
  else
    update media_folders set name = n where id = p_id returning * into r;
    if r.id is null then raise exception 'Mappen finns inte längre'; end if;
  end if;
  return jsonb_build_object('id', r.id, 'parent', r.parent, 'name', r.name);
end $$;

-- Flytta filer och mappar till en mapp, eller längst ut om p_to är tomt
create or replace function media_move(p_files jsonb, p_folders jsonb, p_to uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not is_host() then raise exception 'Bara värdarna kan flytta filer'; end if;
  perform pg_advisory_xact_lock(hashtext('media_folders'));   -- en flytt i taget, så att två mappar aldrig hamnar i varandra
  if p_to is not null and not exists (select 1 from media_folders where id = p_to) then raise exception 'Mappen finns inte längre'; end if;
  if exists (
    with recursive up as (
      select id, parent from media_folders where id = p_to
      union select f.id, f.parent from media_folders f join up on f.id = up.parent)
    select 1 from up where id::text in (select jsonb_array_elements_text(p_folders))
  ) then raise exception 'En mapp kan inte ligga i sig själv'; end if;
  update media set folder = p_to where id::text in (select jsonb_array_elements_text(p_files));
  update media_folders set parent = p_to where id::text in (select jsonb_array_elements_text(p_folders));
end $$;

-- Ta bort en mapp. Det som ligger i den tas aldrig bort, utan flyttas ut ett steg.
create or replace function media_folder_delete(p_id uuid) returns void
language plpgsql security definer set search_path = public as $$
declare up uuid;
begin
  if not is_host() then raise exception 'Bara värdarna kan ändra mapparna'; end if;
  perform pg_advisory_xact_lock(hashtext('media_folders'));
  select parent into up from media_folders where id = p_id;
  update media set folder = up where folder = p_id;
  update media_folders set parent = up where parent = p_id;
  delete from media_folders where id = p_id;
end $$;

do $$ declare f text; begin
  foreach f in array array['media_list()', 'media_folder_save(uuid, text, uuid)', 'media_move(jsonb, jsonb, uuid)', 'media_folder_delete(uuid)'] loop
    execute format('revoke all on function %s from public', f);
    execute format('grant execute on function %s to anon, authenticated', f);
  end loop;
end $$;
