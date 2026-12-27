-- 050: Ljudknapparna i Kör quiz (applåder, skratt, bu ...). Värdarna väljer själva namn, ljud och ordning.
-- Samma knappar gäller för båda värdarna och i alla quiz.
-- Kör hela filen i Supabase SQL Editor. Den går att köra flera gånger. Inget som finns ändras eller tas bort.

create table if not exists sound_buttons (
  id uuid primary key default gen_random_uuid(),
  pos int not null,
  name text not null,
  url text not null          -- ljudfilen i mediebiblioteket
);
alter table sound_buttons enable row level security;   -- inga regler: tabellen nås bara via funktionerna här nedanför
revoke all on sound_buttons from public, anon, authenticated;

-- Knapparna i ordning. En kopplad platta får också se dem.
create or replace function sound_board(p_quiz uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not can_control(p_quiz) then raise exception 'Bara värdarna ser ljudknapparna'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('id', id, 'name', name, 'url', url) order by pos) from sound_buttons), '[]'::jsonb);
end $$;

-- Spara alla knappar på en gång: [{ id, name, url }], i den ordning de ska ligga
create or replace function sound_board_save(p_list jsonb) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not is_host() then raise exception 'Bara värdarna kan ändra ljudknapparna'; end if;
  if jsonb_typeof(p_list) is distinct from 'array' then raise exception 'Knapparna gick inte att spara'; end if;
  if jsonb_array_length(p_list) > 12 then raise exception 'Det får plats högst 12 ljudknappar'; end if;
  if exists (select 1 from jsonb_array_elements(p_list) x where coalesce(trim(x ->> 'name'), '') = '' or coalesce(x ->> 'url', '') !~ '^https://') then
    raise exception 'Varje knapp behöver ett namn och ett ljud';
  end if;
  perform pg_advisory_xact_lock(hashtext('ljudknappar'));   -- två värdar som sparar samtidigt får vänta på varandra
  delete from sound_buttons where true;
  insert into sound_buttons (id, pos, name, url)
    select (x ->> 'id')::uuid, n, left(trim(x ->> 'name'), 30), x ->> 'url'
    from jsonb_array_elements(p_list) with ordinality e(x, n);
end $$;

-- Ett ljud som ligger på en knapp räknas som använt i biblioteket, så att det inte går att ta bort av misstag
do $patch$
declare src text; a constant text := $a$where t.deleted_at > now() - interval '30 days'$a$;
begin
  src := pg_get_functiondef('media_uses()'::regprocedure);
  if position('sound_buttons' in src) > 0 then return; end if;   -- redan gjort
  if position(a in src) = 0 then raise exception 'Hittar inte rätt ställe i media_uses'; end if;
  execute replace(src, a, a || $b$
  union
  select distinct m[1], null::uuid, 'Ljudknapparna', null::bigint
  from sound_buttons b cross join lateral regexp_matches(b.url, '([0-9a-f-]{36}\.[a-z0-9]{2,5})', 'g') m$b$);
end $patch$;

do $$
declare f text;
begin
  foreach f in array array['sound_board(uuid)', 'sound_board_save(jsonb)'] loop
    execute format('revoke all on function %s from public', f);
    execute format('grant execute on function %s to anon, authenticated', f);
  end loop;
end $$;
notify pgrst, 'reload schema';
