-- Ångra veto: kaptenen som just låste lagets svar kan ångra sig i några sekunder.
-- Mobilen visar knappen i 6 sekunder. Databasen ger lite marginal för långsamt nät.
-- Går inte om tiden är ute, rundan är stängd (play_ctx) eller laget redan har dragit i spaken.
create or replace function undo_veto(p_question uuid) returns void
language plpgsql security definer set search_path = public as $$
declare me members;
begin
  me := play_ctx(p_question);
  if me.id <> captain_of(me.team_id) then raise exception 'Bara kaptenen kan ångra'; end if;
  if exists (select 1 from buzzes b where b.question_id = p_question and b.team_id = me.team_id) then
    raise exception 'Ni har redan dragit i spaken';
  end if;
  update answers set locked_at = null, locked_reason = null
    where team_id = me.team_id and question_id = p_question
      and locked_at > now() - interval '15 seconds'
      and locked_reason like 'kaptenen %';
  if not found then raise exception 'Det är för sent att ångra'; end if;
end $$;

revoke all on function undo_veto(uuid) from public;
grant execute on function undo_veto(uuid) to anon, authenticated;
