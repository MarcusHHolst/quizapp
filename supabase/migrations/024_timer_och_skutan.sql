-- 024: Timer per fråga och "Lämna skutan".
-- Kör hela filen i Supabase SQL Editor. Den går att köra flera gånger.
--
-- Timer: värden ställer in sekunder på frågeslajden. Timern startar när frågan syns på storbilden.
-- När tiden är slut låses frågan för alla lag, i den här ordningen:
--   lagets låsta svar > majoriteten bland dem vid bordet > kaptenens > styrmannens > blankt.
-- Lämna skutan: kaptenen går i land (toa, baren) och styrman tar över direkt.
-- Kaptenen tar tillbaka rodret med ett eget tryck, aldrig av sig själv.

-- 1. Nya kolumner
alter table members add column if not exists ashore boolean not null default false;    -- har gått i land
alter table questions add column if not exists timer_total int;          -- timerns längd i sekunder (null = ingen timer igång)
alter table questions add column if not exists closes_at timestamptz;    -- när tiden tar slut (null = pausad eller ingen timer)
alter table questions add column if not exists paused_left numeric;      -- sekunder kvar medan timern är pausad
alter table questions add column if not exists expired_at timestamptz;   -- tiden tog slut och svaren låstes

-- 2. Besättningen i ordning: kaptenen först, styrman sedan.
-- Den som har gått i land räknas som borta (last_seen sätts bakåt), så all röstning och alla godkännanden
-- som redan räknar "aktiva" fungerar som förut utan att ändras.
create or replace function crew_of(p_team uuid) returns uuid[]
language sql stable security definer set search_path = public as $$
  select array_agg(id order by (last_seen > now() - interval '40 seconds' and not ashore) desc, ashore, joined_at)
  from members where team_id = p_team;
$$;

create or replace function captain_of(p_team uuid) returns uuid
language sql stable security definer set search_path = public as $$
  select (crew_of(p_team))[1];
$$;

-- "Jag är här": den som har gått i land räknas inte som aktiv förrän hen tar tillbaka rodret
create or replace function heartbeat(p_team uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  update members set last_seen = now() where team_id = p_team and user_id = auth.uid() and not ashore;
  if found then perform check_locks(p_team); end if;
end $$;

-- Gemensam kontroll för allt laget gör med en fråga. Nytt: stopp när frågans tid är ute.
create or replace function play_ctx(p_question uuid) returns members
language plpgsql security definer set search_path = public as $$
declare me members; st text; qq questions;
begin
  select q.* into qq from questions q where q.id = p_question;
  select r.status into st from rounds r where r.id = qq.round_id;
  if st is null then raise exception 'Frågan finns inte'; end if;
  if st <> 'open' then raise exception 'Rundan är stängd'; end if;
  if qq.expired_at is not null or qq.closes_at <= now() then raise exception 'Tiden är ute för den här frågan'; end if;
  me := me_for(p_question);
  if me.id is null then raise exception 'Du är inte med i något lag'; end if;
  update members set last_seen = now() where id = me.id and not ashore;
  return me;
end $$;

-- 3. Lämna skutan och ta tillbaka rodret
create or replace function leave_ship(p_team uuid) returns void
language plpgsql security definer set search_path = public as $$
declare me members;
begin
  select * into me from members where team_id = p_team and user_id = auth.uid();
  if me.id is null then raise exception 'Du är inte med i laget'; end if;
  if me.ashore then return; end if;
  if me.id <> captain_of(p_team) then raise exception 'Bara kaptenen kan lämna skutan'; end if;
  update members set ashore = true, last_seen = now() - interval '1 hour' where id = me.id;
  perform check_locks(p_team);   -- svar som bara väntade på kaptenens godkännande låses nu
end $$;

create or replace function return_to_ship(p_team uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  update members set ashore = false, last_seen = now() where team_id = p_team and user_id = auth.uid();
  if not found then raise exception 'Du är inte med i laget'; end if;
end $$;

-- 4. Timern. Värdarna startar, pausar, lägger till tid och avbryter.
create or replace function bump_quiz_of_question(p_question uuid) returns void
language sql security definer set search_path = public as $$
  update quizzes set display_rev = display_rev + 1
  where id = (select r.quiz_id from questions q join rounds r on r.id = q.round_id where q.id = p_question);
$$;

create or replace function start_timer(p_question uuid, p_secs int) returns void
language plpgsql security definer set search_path = public as $$
declare qq questions; st text;
begin
  if not is_host() then raise exception 'Bara värdarna styr timern'; end if;
  if p_secs is null or p_secs not between 5 and 3600 then raise exception 'Timern ska vara mellan 5 sekunder och en timme'; end if;
  select * into qq from questions where id = p_question for update;
  if qq.id is null then raise exception 'Frågan finns inte'; end if;
  select status into st from rounds where id = qq.round_id;
  if st <> 'open' then raise exception 'Öppna rundan först'; end if;
  if qq.expired_at is not null then raise exception 'Tiden har redan tagit slut för den frågan'; end if;
  if qq.closes_at is not null or qq.paused_left is not null then return; end if;   -- går redan
  update questions set timer_total = p_secs, closes_at = now() + make_interval(secs => p_secs), paused_left = null where id = p_question;
  perform bump_quiz_of_question(p_question);
end $$;

create or replace function timer_ctl(p_question uuid, p_action text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not is_host() then raise exception 'Bara värdarna styr timern'; end if;
  if p_action = 'pause' then
    update questions set paused_left = greatest(1, ceil(extract(epoch from closes_at - now()))), closes_at = null
      where id = p_question and closes_at > now() and expired_at is null;
  elsif p_action = 'resume' then
    update questions set closes_at = now() + make_interval(secs => paused_left), paused_left = null
      where id = p_question and paused_left is not null and expired_at is null;
  elsif p_action = 'add' then
    update questions set closes_at = closes_at + interval '15 seconds', paused_left = paused_left + 15, timer_total = timer_total + 15
      where id = p_question and expired_at is null and (closes_at > now() or paused_left is not null);
  elsif p_action = 'cancel' then
    update questions set closes_at = null, paused_left = null, timer_total = null where id = p_question and expired_at is null;
  else
    raise exception 'Okänt timerkommando';
  end if;
  perform bump_quiz_of_question(p_question);
end $$;

-- 5. Lås ett lags svar när tiden är slut
create or replace function timeout_lock(p_team uuid, p_question uuid) returns void
language plpgsql security definer set search_path = public as $$
declare qq questions; a answers; crew uuid[]; cap uuid; sty uuid; nact int; tied text[]; pick text;
        pv numeric[]; why text; best record; ntop int;
begin
  select * into qq from questions where id = p_question;
  select * into a from answers where team_id = p_team and question_id = p_question;
  if a.locked_at is not null then return; end if;                 -- laget hann låsa själva
  crew := crew_of(p_team); cap := crew[1]; sty := crew[2];

  if qq.kind = 'mc' then
    -- Majoritet bland dem vid bordet (har ingen av dem röstat räknas alla röster)
    select count(*) into nact from votes v join members m on m.id = v.member_id
      where v.question_id = p_question and v.team_id = p_team and m.last_seen > now() - interval '40 seconds';
    with c as (
      select v.choice, count(*) n, min(v.voted_at) first from votes v join members m on m.id = v.member_id
      where v.question_id = p_question and v.team_id = p_team and (nact = 0 or m.last_seen > now() - interval '40 seconds')
      group by v.choice)
    select array_agg(choice order by first) into tied from c where n = (select max(n) from c);
    if tied is null then why := 'tiden tog slut, ingen hade röstat';
    elsif cardinality(tied) = 1 then pick := tied[1]; why := 'tiden tog slut, majoriteten gällde';
    elsif a.captain_pick = any(tied) then pick := a.captain_pick; why := 'tiden tog slut, kaptenen avgjorde';
    else
      select choice into pick from votes where question_id = p_question and member_id = cap and choice = any(tied);
      why := 'tiden tog slut, kaptenens röst avgjorde';
      if pick is null then
        select choice into pick from votes where question_id = p_question and member_id = sty and choice = any(tied);
        why := 'tiden tog slut, styrmannens röst avgjorde';
      end if;
      if pick is null then pick := tied[1]; why := 'tiden tog slut, det som valdes först gällde'; end if;
    end if;
    insert into answers (team_id, question_id, vals, locked_at, locked_reason)
      values (p_team, p_question, case when pick is null then '{}'::text[] else array[pick] end, now(), why)
      on conflict (team_id, question_id) do update set vals = excluded.vals, locked_at = excluded.locked_at, locked_reason = excluded.locked_reason
      where answers.locked_at is null;

  elsif coalesce(qq.layout ? 'slider', false) or coalesce(qq.layout ? 'pin', false) then
    -- Reglage och fäst svar: flest röster bland dem vid bordet, sedan kaptenens förslag, sedan styrmannens
    select p.member_id, count(*) n into best
      from votes v join proposals p on p.question_id = v.question_id and p.member_id::text = v.choice and p.locked_at is not null
      join members m on m.id = v.member_id and m.last_seen > now() - interval '40 seconds'
      where v.question_id = p_question and v.team_id = p_team
      group by p.member_id order by n desc, min(v.voted_at) limit 1;
    if best.member_id is not null then
      select count(*) into ntop from (
        select p.member_id from votes v join proposals p on p.question_id = v.question_id and p.member_id::text = v.choice and p.locked_at is not null
        join members m on m.id = v.member_id and m.last_seen > now() - interval '40 seconds'
        where v.question_id = p_question and v.team_id = p_team group by p.member_id having count(*) = best.n) x;
    end if;
    if best.member_id is not null and ntop = 1 then
      select vals into pv from proposals where question_id = p_question and member_id = best.member_id; why := 'tiden tog slut, majoriteten gällde';
    end if;
    if pv is null then select vals into pv from proposals where question_id = p_question and member_id = cap; why := 'tiden tog slut, kaptenens förslag gällde'; end if;
    if pv is null and sty is not null then select vals into pv from proposals where question_id = p_question and member_id = sty; why := 'tiden tog slut, styrmannens förslag gällde'; end if;
    if pv is null and best.member_id is not null then
      select vals into pv from proposals where question_id = p_question and member_id = best.member_id; why := 'tiden tog slut, det mest röstade förslaget gällde';
    end if;
    if pv is null then why := 'tiden tog slut, inget förslag'; end if;
    insert into answers (team_id, question_id, vals, locked_at, locked_reason)
      values (p_team, p_question, coalesce(array(select x::text from unnest(pv) x), '{}'), now(), why)
      on conflict (team_id, question_id) do update set vals = excluded.vals, locked_at = excluded.locked_at, locked_reason = excluded.locked_reason
      where answers.locked_at is null;

  else
    -- Fritext, segment och ordning: laget har ett delat fält, så det som står där gäller
    insert into answers (team_id, question_id, vals) values (p_team, p_question, array_fill(''::text, array[greatest(cardinality(qq.fields), 1)]))
      on conflict do nothing;
    update answers set locked_at = now(),
        locked_reason = case when exists (select 1 from unnest(vals) v where trim(v) <> '') then 'tiden tog slut, det som stod gäller' else 'tiden tog slut, blankt' end
      where team_id = p_team and question_id = p_question and locked_at is null;
  end if;
end $$;

-- Lås alla frågor i quizet vars tid har gått ut. Vem som helst får anropa den: den gör bara det som redan är bestämt.
create or replace function expire_timers(p_quiz uuid) returns int
language plpgsql security definer set search_path = public as $$
declare qrow record; t record; n int := 0;
begin
  for qrow in select q.id from questions q join rounds r on r.id = q.round_id
              where r.quiz_id = p_quiz and r.status = 'open' and q.closes_at <= now() and q.expired_at is null
              for update of q skip locked loop
    for t in select id from teams where quiz_id = p_quiz loop
      perform timeout_lock(t.id, qrow.id);
    end loop;
    update questions set expired_at = now(), closes_at = null, paused_left = null where id = qrow.id;
    n := n + 1;
  end loop;
  if n > 0 then update quizzes set display_rev = display_rev + 1 where id = p_quiz; end if;
  return n;
end $$;

-- Timrarna i quizets öppna rundor, med databasens klocka så att alla skärmar räknar likadant
create or replace function quiz_timers(p_quiz uuid) returns json
language plpgsql security definer set search_path = public as $$
begin
  perform expire_timers(p_quiz);
  return json_build_object('now', now(), 'list', coalesce((
    select json_agg(json_build_object('q', q.id, 'total', q.timer_total, 'ends', q.closes_at, 'left', q.paused_left, 'done', q.expired_at))
    from questions q join rounds r on r.id = q.round_id
    where r.quiz_id = p_quiz and r.status = 'open' and (q.timer_total is not null or q.expired_at is not null)), '[]'));
end $$;

-- 6. Flervalsfrågor som låstes av timern räknas som klara på storbildens rundstatus
create or replace function mc_decided(p_team uuid, p_question uuid) returns boolean
language plpgsql stable security definer set search_path = public as $$
declare act int; voters int; top1 int; tied text[]; pick text;
begin
  if exists (select 1 from answers where team_id = p_team and question_id = p_question and locked_at is not null) then return true; end if;
  select count(*) into act from members where team_id = p_team and last_seen > now() - interval '40 seconds';
  select count(*) into voters from votes where team_id = p_team and question_id = p_question;
  if voters = 0 then return false; end if;
  act := greatest(act, voters, 1);
  select n into top1 from (select count(*) n from votes where team_id = p_team and question_id = p_question group by choice order by 1 desc limit 1) x;
  if top1 * 2 > act then return true; end if;
  select array_agg(choice) into tied from (select choice from votes where team_id = p_team and question_id = p_question
    group by choice having count(*) = top1) y;
  select captain_pick into pick from answers where team_id = p_team and question_id = p_question;
  return coalesce(voters >= act and cardinality(tied) > 1 and pick = any(tied), false);
end $$;

-- 7. När rundan stängs: lås först frågor vars tid har gått ut, stoppa timrar som går, räkna sedan ut svaren.
-- Flerval som timern har låst behåller det låsta svaret.
create or replace function finalize_round(p_round uuid) returns void
language plpgsql security definer set search_path = public as $$
declare t record; q record; a answers; fin jsonb; tied text[]; pv numeric[]; qx record;
begin
  for qx in select id from questions where round_id = p_round and closes_at <= now() and expired_at is null loop
    for t in select tm.id from teams tm join rounds r on r.quiz_id = tm.quiz_id where r.id = p_round loop
      perform timeout_lock(t.id, qx.id);
    end loop;
    update questions set expired_at = now(), closes_at = null, paused_left = null where id = qx.id;
  end loop;
  update questions set closes_at = null, paused_left = null where round_id = p_round and expired_at is null;

  for t in select tm.id from teams tm join rounds r on r.quiz_id = tm.quiz_id where r.id = p_round loop
    for q in select * from questions where round_id = p_round loop
      select * into a from answers where team_id = t.id and question_id = q.id;
      fin := null;
      if q.kind = 'text' and (coalesce(q.layout ? 'slider', false) or coalesce(q.layout ? 'pin', false)) then
        if a.locked_at is not null and cardinality(a.vals) > 0 then fin := to_jsonb(a.vals);
        elsif a.locked_at is not null and q.expired_at is not null then fin := null;   -- tiden tog slut utan förslag
        else
          select p.vals into pv from proposals p
            left join (select choice, count(*) n from votes where question_id = q.id and team_id = t.id group by choice) v on v.choice = p.member_id::text
            where p.question_id = q.id and p.team_id = t.id
            order by (p.member_id = captain_of(t.id)) desc, (p.locked_at is not null) desc, coalesce(v.n, 0) desc, p.locked_at, p.created_at
            limit 1;
          if pv is not null then fin := to_jsonb(array(select x::text from unnest(pv) x)); end if;
        end if;
      elsif q.kind = 'text' then
        if a.vals is not null and exists (select 1 from unnest(a.vals) v where trim(v) <> '') then
          fin := to_jsonb(a.vals);
        end if;
      elsif a.locked_at is not null then
        -- Flerval som timern låste
        if cardinality(a.vals) = 1 then fin := to_jsonb(a.vals[1]); end if;
      else
        with c as (
          select choice, count(*) n, min(voted_at) first from votes
          where question_id = q.id and team_id = t.id group by choice
        )
        select array_agg(choice order by first) into tied from c where n = (select max(n) from c);
        if tied is not null then
          if cardinality(tied) > 1 and a.captain_pick = any(tied) then fin := to_jsonb(a.captain_pick);
          else fin := to_jsonb(tied[1]); end if;
        end if;
      end if;
      insert into grades (team_id, question_id, final) values (t.id, q.id, fin)
        on conflict (team_id, question_id) do update set final = excluded.final;
    end loop;
  end loop;
end $$;

-- 8. Nollställ tar också bort timrarna och tar alla kaptener tillbaka ombord
create or replace function reset_quiz(p_quiz uuid, p_teams boolean) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not is_host() then raise exception 'Bara värdarna kan nollställa'; end if;
  delete from answers where question_id in (select q.id from questions q join rounds r on r.id = q.round_id where r.quiz_id = p_quiz);
  delete from votes   where question_id in (select q.id from questions q join rounds r on r.id = q.round_id where r.quiz_id = p_quiz);
  delete from proposals where question_id in (select q.id from questions q join rounds r on r.id = q.round_id where r.quiz_id = p_quiz);
  delete from grades  where question_id in (select q.id from questions q join rounds r on r.id = q.round_id where r.quiz_id = p_quiz);
  update rounds set status = 'draft' where quiz_id = p_quiz;
  update questions set revealed_at = null, timer_total = null, closes_at = null, paused_left = null, expired_at = null
    where round_id in (select id from rounds where quiz_id = p_quiz);
  update members set ashore = false where team_id in (select id from teams where quiz_id = p_quiz);
  if p_teams then delete from teams where quiz_id = p_quiz; end if;
  update quizzes set display = '{"mode":"lobby"}', display_rev = display_rev + 1 where id = p_quiz;
end $$;

-- 9. Behörigheter
do $$
declare f text;
begin
  foreach f in array array['heartbeat(uuid)', 'leave_ship(uuid)', 'return_to_ship(uuid)', 'start_timer(uuid, int)', 'timer_ctl(uuid, text)',
    'expire_timers(uuid)', 'quiz_timers(uuid)', 'reset_quiz(uuid, boolean)'] loop
    execute format('revoke all on function %s from public', f);
    execute format('grant execute on function %s to anon, authenticated', f);
  end loop;
  foreach f in array array['crew_of(uuid)', 'captain_of(uuid)', 'play_ctx(uuid)', 'bump_quiz_of_question(uuid)', 'timeout_lock(uuid, uuid)',
    'mc_decided(uuid, uuid)', 'finalize_round(uuid)'] loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
  end loop;
end $$;
