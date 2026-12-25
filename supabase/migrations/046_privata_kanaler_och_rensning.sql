-- 046: Privata livekanaler, och deltagarnas namn och svar rensas efter 30 dagar.
-- Kör hela filen i Supabase SQL Editor INNAN den nya appen publiceras. Den går att köra flera gånger.
-- Appen som ligger ute påverkas inte av den här filen.

-- 1. Privata kanaler. Realtime frågar de här reglerna när någon går med i en kanal med private: true.
--    redigera-<quizets id>   två värdar som bygger samma quiz
--    lagrum-<lagets id>      vad laget skriver just nu och vilka som är inne
create or replace function may_join(p_topic text) returns boolean
language sql stable security definer set search_path = public as $$
  select case
    when p_topic like 'redigera-%' then is_host()
    when p_topic like 'lagrum-%' then exists (select 1 from members where user_id = auth.uid() and team_id::text = substr(p_topic, 8))
    else false end;
$$;
revoke all on function may_join(text) from public, anon;
grant execute on function may_join(text) to authenticated;

drop policy if exists "quizahoy lyssna" on realtime.messages;
drop policy if exists "quizahoy skicka" on realtime.messages;
create policy "quizahoy lyssna" on realtime.messages for select to authenticated
  using (extension in ('broadcast', 'presence') and (select may_join((select realtime.topic()))));
create policy "quizahoy skicka" on realtime.messages for insert to authenticated
  with check (extension in ('broadcast', 'presence') and (select may_join((select realtime.topic()))));

-- 2. Rensningen. Ett lag rensas när det har gått 30 dagar sedan både quizdatumet och senaste gången någon i laget var inne.
--    Bort: namn, svar, röster, förslag och förfrågningar. Kvar: lagets namn, flagga och poäng.
--    NY TABELL MED NÅGOT SOM EN DELTAGARE HAR SKRIVIT? Lägg till den här, om den inte försvinner med members.
create table if not exists people_log (one boolean primary key default true check (one), ran_at timestamptz not null);
alter table people_log enable row level security;   -- inga regler: tabellen nås bara via funktionen
revoke all on people_log from public, anon, authenticated;

create or replace function people_purge() returns void
language plpgsql security definer set search_path = public as $$
declare lim constant timestamptz := now() - interval '30 days'; ids uuid[];
begin
  select array_agg(t.id) into ids from teams t join quizzes z on z.id = t.quiz_id
    where greatest(t.created_at, (z.quiz_date + 1)::timestamptz,
        (select max(greatest(m.joined_at, m.last_seen)) from members m where m.team_id = t.id)) < lim
      and not exists (select 1 from rounds r where r.quiz_id = z.id and r.status = 'open');
  delete from answers       where team_id = any(ids);
  delete from join_requests where team_id = any(ids) or created_at < lim;
  delete from members       where team_id = any(ids);   -- röster, förslag och insatsröster följer med
  update grades set final = null where team_id = any(ids) and final is not null;
  delete from team_trash where deleted_at < lim;

  -- Papperskorgen: hela raden försvinner 30 dagar efter att quizet togs bort, men namnen kan behöva bort tidigare
  perform trash_purge();
  update quiz_trash q set data = (q.data - array['members', 'answers', 'votes', 'proposals', 'bets']) || jsonb_build_object(
      'grades', coalesce((select jsonb_agg(g || '{"final": null, "marks": null}') from jsonb_array_elements(q.data -> 'grades') g), '[]'),
      'buzzes', coalesce((select jsonb_agg(b || '{"member_id": null}') from jsonb_array_elements(q.data -> 'buzzes') b), '[]'))
    where jsonb_array_length(coalesce(q.data -> 'members', '[]')) + jsonb_array_length(coalesce(q.data -> 'answers', '[]')) > 0
      and greatest((q.quiz_date + 1)::timestamptz,
        (select max(greatest((m ->> 'joined_at')::timestamptz, (m ->> 'last_seen')::timestamptz)) from jsonb_array_elements(q.data -> 'members') m),
        (select max((t ->> 'created_at')::timestamptz) from jsonb_array_elements(q.data -> 'teams') t)) < lim;

  -- Telefonernas anonyma konton, när de inte används till något längre. Telefonen får ett nytt konto nästa gång.
  delete from auth.users u where u.is_anonymous and u.created_at < lim
    and not exists (select 1 from members m where m.user_id = u.id)
    and not exists (select 1 from join_requests j where j.user_id = u.id)
    and not exists (select 1 from host_devices d where d.user_id = u.id and d.expires_at > now())
    and not exists (select 1 from auth.sessions s where s.user_id = u.id and greatest(s.created_at, s.updated_at) > now() - interval '1 day');
end $$;

-- Databaskollen (api/vaken.js) anropar den här några gånger om dygnet. Den tar bara bort det som ändå ska bort
-- och gör det högst en gång per halvdygn, så det gör inget att vem som helst kan anropa den.
create or replace function tidy_people() returns boolean
language plpgsql security definer set search_path = public as $$
begin
  insert into people_log (ran_at) values (now())
    on conflict (one) do update set ran_at = excluded.ran_at where people_log.ran_at < now() - interval '11 hours';
  if not found then return false; end if;
  perform people_purge();
  return true;
end $$;

revoke all on function people_purge() from public, anon, authenticated;
revoke all on function tidy_people() from public;
grant execute on function tidy_people() to anon, authenticated;
notify pgrst, 'reload schema';
