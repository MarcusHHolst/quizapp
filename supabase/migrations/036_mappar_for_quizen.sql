-- Steg 36: mappar i Mina quiz, med undermappar och färg. Fungerar som mapparna i mediebiblioteket (steg 34 och 35).
-- Var ett quiz ligger sparas i en egen tabell. Själva quizet ändras aldrig av en flytt, så lagens mobiler och
-- storbilden märker ingenting även om någon städar bland mapparna under kvällen.
-- Kör hela filen i Supabase SQL Editor. Den går att köra flera gånger, och inget som finns ändras eller tas bort.

create table if not exists quiz_folders (
  id uuid primary key default gen_random_uuid(),
  parent uuid references quiz_folders(id),     -- mappen den ligger i, eller tomt längst ut
  name text not null check (name <> ''),
  color text,                                  -- namnet på en färg i src/folders.js, eller tomt
  created_by text,
  created_at timestamptz not null default now()
);
create table if not exists quiz_in_folder (    -- ett quiz utan rad här ligger inte i någon mapp
  quiz_id uuid primary key references quizzes(id) on delete cascade,
  folder uuid not null references quiz_folders(id) on delete cascade
);
create index if not exists quiz_in_folder_folder on quiz_in_folder (folder);
-- Inga regler: tabellerna nås bara via funktionerna här nedanför
alter table quiz_folders enable row level security;
alter table quiz_in_folder enable row level security;

-- Alla mappar, och vilken mapp varje quiz ligger i
create or replace function quiz_folder_list() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not is_host() then raise exception 'Bara värdarna ser mapparna'; end if;
  return jsonb_build_object(
    'folders', coalesce((select jsonb_agg(jsonb_build_object('id', id, 'parent', parent, 'name', name, 'color', color)) from quiz_folders), '[]'::jsonb),
    'quizzes', coalesce((select jsonb_object_agg(quiz_id, folder) from quiz_in_folder), '{}'::jsonb));
end $$;

-- Ny mapp (p_id är tomt) eller nytt namn på en mapp som finns
create or replace function quiz_folder_save(p_id uuid, p_name text, p_parent uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare r quiz_folders; n text := left(trim(coalesce(p_name, '')), 60);
begin
  if not is_host() then raise exception 'Bara värdarna kan ändra mapparna'; end if;
  if n = '' then raise exception 'Mappen behöver ett namn'; end if;
  if p_id is null then
    if p_parent is not null and not exists (select 1 from quiz_folders where id = p_parent) then raise exception 'Mappen finns inte längre'; end if;
    insert into quiz_folders (name, parent, created_by) values (n, p_parent, auth.jwt() ->> 'email') returning * into r;
  else
    update quiz_folders set name = n where id = p_id returning * into r;
    if r.id is null then raise exception 'Mappen finns inte längre'; end if;
  end if;
  return jsonb_build_object('id', r.id, 'parent', r.parent, 'name', r.name, 'color', r.color);
end $$;

create or replace function quiz_folder_color(p_id uuid, p_color text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not is_host() then raise exception 'Bara värdarna kan ändra mapparna'; end if;
  if p_color !~ '^[a-z]{1,12}$' then raise exception 'Okänd färg'; end if;
  update quiz_folders set color = p_color where id = p_id;
end $$;

-- Flytta quiz och mappar till en mapp, eller längst ut om p_to är tomt
create or replace function quiz_move(p_quizzes jsonb, p_folders jsonb, p_to uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not is_host() then raise exception 'Bara värdarna kan flytta quiz'; end if;
  perform pg_advisory_xact_lock(hashtext('quiz_folders'));   -- en flytt i taget, så att två mappar aldrig hamnar i varandra
  if p_to is not null and not exists (select 1 from quiz_folders where id = p_to) then raise exception 'Mappen finns inte längre'; end if;
  if exists (
    with recursive up as (
      select id, parent from quiz_folders where id = p_to
      union select f.id, f.parent from quiz_folders f join up on f.id = up.parent)
    select 1 from up where id::text in (select jsonb_array_elements_text(p_folders))
  ) then raise exception 'En mapp kan inte ligga i sig själv'; end if;
  if p_to is null then
    delete from quiz_in_folder where quiz_id::text in (select jsonb_array_elements_text(p_quizzes));
  else
    insert into quiz_in_folder (quiz_id, folder)
      select id, p_to from quizzes where id::text in (select jsonb_array_elements_text(p_quizzes))
      on conflict (quiz_id) do update set folder = excluded.folder;
  end if;
  update quiz_folders set parent = p_to where id::text in (select jsonb_array_elements_text(p_folders));
end $$;

-- Ta bort en mapp. Quizen och mapparna i den tas aldrig bort, utan flyttas ut ett steg.
create or replace function quiz_folder_delete(p_id uuid) returns void
language plpgsql security definer set search_path = public as $$
declare up uuid;
begin
  if not is_host() then raise exception 'Bara värdarna kan ändra mapparna'; end if;
  perform pg_advisory_xact_lock(hashtext('quiz_folders'));
  select parent into up from quiz_folders where id = p_id;
  if up is null then delete from quiz_in_folder where folder = p_id;
  else update quiz_in_folder set folder = up where folder = p_id; end if;
  update quiz_folders set parent = up where parent = p_id;
  delete from quiz_folders where id = p_id;
end $$;

do $$ declare f text; begin
  foreach f in array array['quiz_folder_list()', 'quiz_folder_save(uuid, text, uuid)', 'quiz_folder_color(uuid, text)', 'quiz_move(jsonb, jsonb, uuid)', 'quiz_folder_delete(uuid)'] loop
    execute format('revoke all on function %s from public', f);
    execute format('grant execute on function %s to anon, authenticated', f);
  end loop;
end $$;
