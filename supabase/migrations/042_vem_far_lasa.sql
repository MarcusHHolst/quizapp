-- 042: Vem som får läsa frågor och lag.
-- KÖR FÖRST NÄR DEN NYA APPEN (som använder funktionerna i 041) ÄR PUBLICERAD. Den går att köra flera gånger.
--
-- Frågorna blir läsbara när rundan öppnas. Värdarna och en kopplad platta ser dem som vanligt.
-- Lagets kod och telefonernas konton lämnas bara ut via funktionerna i 041.
--
-- Ny kolumn i teams eller members som appen ska läsa? Ge den en egen "grant select (kolumn)", som för questions.

-- Värdkollen behöver bara göras en gång per hämtning, därför (select ...)
drop policy if exists "alla kan läsa" on questions;
drop policy if exists "när rundan har öppnats" on questions;
drop policy if exists "värdar läser alla" on questions;
drop policy if exists "kopplad platta" on questions;
create policy "när rundan har öppnats" on questions for select
  using (exists (select 1 from rounds r where r.id = round_id and r.status <> 'draft'));
create policy "värdar läser alla" on questions for select using ((select is_host()));
create policy "kopplad platta" on questions for select using (id in (select device_questions()));

-- Reglerna för svar, röster och förslag tittar på members.user_id. De går nu via en funktion, för kolumnen stängs här nedanför.
-- Vem som ser vad är oförändrat: sitt eget lag, eller allt för värdarna.
create or replace function my_team_ids() returns setof uuid
language sql stable security definer set search_path = public as $$
  select team_id from members where user_id = auth.uid();
$$;
revoke all on function my_team_ids() from public;
grant execute on function my_team_ids() to anon, authenticated;
do $$ declare t text; begin
  foreach t in array array['answers', 'votes', 'proposals'] loop
    execute format('drop policy if exists "eget lag eller värd" on %I', t);
    execute format('create policy "eget lag eller värd" on %I for select using ((select is_host()) or team_id in (select my_team_ids()))', t);
  end loop;
end $$;

revoke select on teams, members from anon, authenticated;
grant select (id, quiz_id, name, created_at, flag, flag_open, flag_ready, roster_rev) on teams to anon, authenticated;
grant select (id, team_id, name, joined_at, last_seen, ashore) on members to anon, authenticated;
notify pgrst, 'reload schema';

-- BACKA OM NÅGOT KRÅNGLAR: kör raderna nedan (utan strecken), så är allt som före 042.
-- drop policy if exists "när rundan har öppnats" on questions;
-- drop policy if exists "värdar läser alla" on questions;
-- drop policy if exists "kopplad platta" on questions;
-- create policy "alla kan läsa" on questions for select using (true);
-- grant select on teams, members to anon, authenticated;
-- notify pgrst, 'reload schema';
