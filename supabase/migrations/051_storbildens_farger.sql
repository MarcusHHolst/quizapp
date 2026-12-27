-- 051: Storbildens färger. Bakgrund och framhävning på skärmarna utanför presentationen (QR och lag, rundstatus,
-- facit, ställning, prispall), och värdarnas sparade teman. Gemensamt för båda värdarna och alla quiz.
-- Kör hela filen i Supabase SQL Editor. Den går att köra flera gånger. Inget som finns ändras eller tas bort.

create table if not exists screen_colors (          -- alltid exakt en rad
  id boolean primary key default true check (id),
  bg text not null default '#6e0a1d' check (bg ~ '^#[0-9a-f]{6}$'),
  ac text not null default '#ffcf33' check (ac ~ '^#[0-9a-f]{6}$'),
  themes jsonb not null default '[]'                -- [{ name, bg, ac }] i den ordning de sparades
);
insert into screen_colors (id) values (true) on conflict do nothing;

-- Storbilden är inte inloggad, så färgerna får läsas av alla. Ändra går bara via funktionerna här nedanför.
alter table screen_colors enable row level security;
revoke all on screen_colors from public, anon, authenticated;
grant select on screen_colors to anon, authenticated;
drop policy if exists "alla kan läsa" on screen_colors;
create policy "alla kan läsa" on screen_colors for select using (true);
do $$ begin
  if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'screen_colors') then
    alter publication supabase_realtime add table screen_colors;
  end if;
end $$;

-- Byt färger på storbilden. En kopplad platta får också göra det.
create or replace function screen_colors_set(p_quiz uuid, p_bg text, p_ac text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not can_control(p_quiz) then raise exception 'Bara värdarna kan ändra storbildens färger'; end if;
  if coalesce(lower(p_bg), '') !~ '^#[0-9a-f]{6}$' or coalesce(lower(p_ac), '') !~ '^#[0-9a-f]{6}$' then raise exception 'Det där är ingen färg'; end if;
  update screen_colors set bg = lower(p_bg), ac = lower(p_ac) where id;
end $$;

-- Spara ett tema. Finns namnet redan får det temat de nya färgerna.
create or replace function screen_theme_save(p_quiz uuid, p_name text, p_bg text, p_ac text) returns void
language plpgsql security definer set search_path = public as $$
declare n text := left(trim(coalesce(p_name, '')), 24); t jsonb; new jsonb;
begin
  if not can_control(p_quiz) then raise exception 'Bara värdarna kan spara teman'; end if;
  if n = '' then raise exception 'Ge temat ett namn'; end if;
  if coalesce(lower(p_bg), '') !~ '^#[0-9a-f]{6}$' or coalesce(lower(p_ac), '') !~ '^#[0-9a-f]{6}$' then raise exception 'Det där är ingen färg'; end if;
  select themes into t from screen_colors where id for update;   -- två värdar som sparar samtidigt får vänta på varandra
  new := jsonb_build_object('name', n, 'bg', lower(p_bg), 'ac', lower(p_ac));
  if exists (select 1 from jsonb_array_elements(t) x where lower(x ->> 'name') = lower(n)) then
    select jsonb_agg(case when lower(x ->> 'name') = lower(n) then new else x end order by o) into t from jsonb_array_elements(t) with ordinality e(x, o);
  else
    if jsonb_array_length(t) >= 20 then raise exception 'Det får plats högst 20 teman. Ta bort ett först.'; end if;
    t := t || jsonb_build_array(new);
  end if;
  update screen_colors set themes = t where id;
end $$;

-- Ta bort ett tema. Färgerna på storbilden ligger kvar som de är.
create or replace function screen_theme_delete(p_quiz uuid, p_name text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not can_control(p_quiz) then raise exception 'Bara värdarna kan ta bort teman'; end if;
  update screen_colors set themes = coalesce((select jsonb_agg(x order by o) from jsonb_array_elements(themes) with ordinality e(x, o)
    where lower(x ->> 'name') <> lower(trim(p_name))), '[]') where id;
end $$;

do $$
declare f text;
begin
  foreach f in array array['screen_colors_set(uuid, text, text)', 'screen_theme_save(uuid, text, text, text)', 'screen_theme_delete(uuid, text)'] loop
    execute format('revoke all on function %s from public', f);
    execute format('grant execute on function %s to anon, authenticated', f);
  end loop;
end $$;
notify pgrst, 'reload schema';
