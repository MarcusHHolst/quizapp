-- 022: Lagens flaggor och unika lagnamn.
-- Kaptenen gör lagets flagga (två färger, ett mönster och en symbol). Resten av laget ser den live.
-- Flaggan låses när första rundan öppnas. Värdarna kan låsa upp den igen eller nollställa den.

alter table teams add column if not exists flag jsonb;
alter table teams add column if not exists flag_open boolean not null default false;

-- Två lag i samma quiz får aldrig heta likadant, inte ens med olika stora bokstäver
create unique index if not exists teams_name_ci on teams (quiz_id, lower(trim(name)));

create or replace function set_flag(p_team uuid, p_flag jsonb) returns void
language plpgsql security definer set search_path = public as $$
declare me members; t teams; e text;
begin
  select * into me from members where team_id = p_team and user_id = auth.uid();
  if not found then raise exception 'Du är inte med i laget'; end if;
  update members set last_seen = now() where id = me.id;
  if me.id <> captain_of(p_team) then raise exception 'Bara kaptenen kan ändra flaggan'; end if;
  select * into t from teams where id = p_team;
  if not t.flag_open and exists (select 1 from rounds where quiz_id = t.quiz_id and status <> 'draft') then
    raise exception 'Flaggan är låst nu när quizet har börjat';
  end if;
  e := left(coalesce(p_flag ->> 'e', ''), 8);
  if coalesce(p_flag ->> 'c1', '') !~ '^#[0-9a-fA-F]{6}$' or coalesce(p_flag ->> 'c2', '') !~ '^#[0-9a-fA-F]{6}$'
     or coalesce(p_flag ->> 'p', '') not in ('plain','hrand','vrand','kors','diag','kvad','cirkel','stjarna','kil') then
    raise exception 'Ogiltig flagga';
  end if;
  update teams set flag = jsonb_build_object('c1', lower(p_flag ->> 'c1'), 'c2', lower(p_flag ->> 'c2'), 'p', p_flag ->> 'p', 'e', e)
    where id = p_team;
end $$;

-- Värdarna: lås upp, lås igen eller nollställ ett lags flagga
create or replace function host_flag(p_team uuid, p_action text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not is_host() then raise exception 'Bara värdarna kan ändra lagens flaggor'; end if;
  if p_action = 'unlock' then update teams set flag_open = true where id = p_team;
  elsif p_action = 'lock' then update teams set flag_open = false where id = p_team;
  elsif p_action = 'reset' then update teams set flag = null, flag_open = true where id = p_team;
  else raise exception 'Okänt val'; end if;
end $$;

do $$
declare f text;
begin
  foreach f in array array['set_flag(uuid, jsonb)', 'host_flag(uuid, text)'] loop
    execute format('revoke all on function %s from public', f);
    execute format('grant execute on function %s to anon, authenticated', f);
  end loop;
end $$;
