-- 026: Tillbaka till laget.
-- Kör hela filen i Supabase SQL Editor. Den går att köra flera gånger.
--
-- Telefonen känns igen på ett anonymt konto som sparas i webbläsaren. Byter man webbläsare,
-- rensar, eller öppnar Quizahoy från hemskärmen (iPhone ger appen en egen lagring) blir man
-- någon ny. Då kan man scanna lagets QR-kod och trycka på sitt namn: platsen i laget flyttas
-- till den här telefonen, med samma roll, samma svar och samma röster som förut.

create or replace function reclaim_member(p_team_code text, p_member uuid)
returns json language plpgsql security definer set search_path = public as $$
declare t teams; m members; mine members;
begin
  if auth.uid() is null then raise exception 'Ladda om sidan och försök igen'; end if;
  select * into t from teams where join_code = p_team_code for update;
  if not found then raise exception 'Hittar inget lag med den koden'; end if;
  select * into m from members where id = p_member and team_id = t.id;
  if not found then raise exception 'Personen finns inte i laget'; end if;
  if m.user_id = auth.uid() then return json_build_object('team_id', t.id, 'member_id', m.id); end if;

  -- Är den här telefonen redan med någonstans i quizet?
  select mm.* into mine from members mm join teams tt on tt.id = mm.team_id
    where tt.quiz_id = t.quiz_id and mm.user_id = auth.uid() limit 1;
  if found then
    if mine.team_id <> t.id then raise exception 'Du är redan med i ett annat lag'; end if;
    -- Man råkade gå med som ny i samma lag: ta bort den nya platsen och ta tillbaka den gamla
    delete from members where id = mine.id;
  end if;

  update members set user_id = auth.uid(), last_seen = now() where id = m.id;
  return json_build_object('team_id', t.id, 'member_id', m.id);
end $$;

revoke all on function reclaim_member(text, uuid) from public;
grant execute on function reclaim_member(text, uuid) to anon, authenticated;
