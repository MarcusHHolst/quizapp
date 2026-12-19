-- 023: Rättar "Godkänn" (record "q" is not assigned yet).
-- I check_locks hette loopvariabeln q, samma namn som tabellnamnet q i update-satsen.
-- PL/pgSQL tolkade q.id som variabeln, som inte hunnit få något värde. Loopvariabeln heter nu rad.
create or replace function check_locks(p_team uuid) returns void
language plpgsql security definer set search_path = public as $$
declare rad record;
begin
  update answers a set locked_at = now(), locked_reason = 'alla godkände'
  from questions qu join rounds r on r.id = qu.round_id
  where a.question_id = qu.id and a.team_id = p_team and r.status = 'open' and qu.kind = 'text'
    and not (coalesce(qu.layout ? 'slider', false) or coalesce(qu.layout ? 'pin', false))
    and a.locked_at is null
    and exists (select 1 from unnest(a.vals) v where trim(v) <> '')
    and (select array_agg(id) from members where team_id = p_team and last_seen > now() - interval '40 seconds') <@ a.approved_by;
  for rad in select distinct p.question_id from proposals p join questions qq on qq.id = p.question_id join rounds r on r.id = qq.round_id
           where p.team_id = p_team and r.status = 'open' and p.locked_at is not null loop
    perform check_proposals(p_team, rad.question_id);
  end loop;
end $$;
revoke all on function check_locks(uuid) from public, anon, authenticated;
