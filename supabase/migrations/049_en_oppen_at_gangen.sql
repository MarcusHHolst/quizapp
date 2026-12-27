-- 049: Bara en fråga (eller runda) är öppen åt gången, och en fråga som öppnas igen kan få ny tid.
-- Kör hela filen i Supabase SQL Editor. Den går att köra flera gånger. Inga svar, poäng eller frågor tas bort.
--
-- Öppnar värdarna en fråga medan en annan är öppen läggs den andra undan i samma ögonblick:
--   * den som bara har hunnit visas blir "inte visad än". Svaren som lagen har skrivit ligger kvar tills den visas igen.
--   * den som redan har varit stängd (och har rättningsrader) stängs igen.
-- Går det en timer på den stannar den, så att tiden inte rinner ut medan ingen ser frågan.
--
-- Öppnas en stängd fråga vars tid tog slut får lagen svara igen. Då låses de svar upp som timern låste,
-- men inte svar som laget låste självt, och inte svar från ett lag som har dragit i spaken.

create or replace function set_round_status(p_round uuid, p_status text) returns void
language plpgsql security definer set search_path = public as $$
declare z uuid; was text; o record;
begin
  if not can_control((select r_.quiz_id from rounds r_ where r_.id = p_round)) then raise exception 'Bara värdarna kan styra rundorna'; end if;
  if p_status not in ('draft','open','closed') then raise exception 'Okänd status'; end if;
  select quiz_id into z from rounds where id = p_round;
  perform pg_advisory_xact_lock(hashtext('rundor:' || z::text));   -- två värdar som trycker samtidigt får vänta på varandra
  select status into was from rounds where id = p_round;

  if p_status = 'open' then
    for o in select id from rounds where quiz_id = z and id <> p_round and status = 'open' loop
      if exists (select 1 from grades g join questions q on q.id = g.question_id where q.round_id = o.id) then
        update rounds set status = 'closed' where id = o.id;
        perform finalize_round(o.id);
      else
        update questions set paused_left = greatest(1, ceil(extract(epoch from closes_at - now()))), closes_at = null
          where round_id = o.id and closes_at is not null and expired_at is null;
        update rounds set status = 'draft' where id = o.id;
      end if;
    end loop;
    if was = 'closed' then
      update answers a set locked_at = null, locked_reason = null from questions q
        where q.id = a.question_id and q.round_id = p_round and q.expired_at is not null and a.locked_reason like 'tiden tog slut%'
          and not exists (select 1 from buzzes b where b.question_id = q.id and b.team_id = a.team_id);
      update questions set expired_at = null, timer_total = null, closes_at = null, paused_left = null where round_id = p_round;
    end if;
  end if;

  update rounds set status = p_status where id = p_round;
  if p_status = 'closed' then perform finalize_round(p_round); end if;
  update quizzes set display_rev = display_rev + 1,
    display = case when coalesce(display ->> 'mode', '') in ('slide', 'camera') then display
                   when p_status = 'open' then jsonb_build_object('mode','status','round',p_round)
                   when p_status = 'closed' then jsonb_build_object('mode','grading','round',p_round)
                   else display end
    where id = z;
end $$;
