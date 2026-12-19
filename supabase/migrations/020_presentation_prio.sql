-- 020: Presentationen har alltid företräde på storbilden.
-- Tidigare bytte storbilden själv till rundstatus när en runda öppnades och till "värdarna rättar"
-- när den stängdes. Nu byter den bara om storbilden inte visar presentationen eller kameran.
-- Rundstatus och rättning klickar värden fram själv.
create or replace function set_round_status(p_round uuid, p_status text) returns void
language plpgsql security definer set search_path = public as $$
declare z uuid;
begin
  if not is_host() then raise exception 'Bara värdarna kan styra rundorna'; end if;
  if p_status not in ('draft','open','closed') then raise exception 'Okänd status'; end if;
  update rounds set status = p_status where id = p_round returning quiz_id into z;
  if p_status = 'closed' then perform finalize_round(p_round); end if;
  update quizzes set display_rev = display_rev + 1,
    display = case when coalesce(display ->> 'mode', '') in ('slide', 'camera') then display
                   when p_status = 'open' then jsonb_build_object('mode','status','round',p_round)
                   when p_status = 'closed' then jsonb_build_object('mode','grading','round',p_round)
                   else display end
    where id = z;
end $$;
