-- 016: Kameraläget på storbilden.
-- En telefon skickar sin kamerabild direkt till storbildsfönstret (WebRTC). Databasen behöver
-- bara känna till det nya läget 'camera', så att värdarna kan växla dit och tillbaka.
-- 'back' i display sparar vad storbilden visade innan, så "Tillbaka" hamnar rätt.

create or replace function set_display(p_quiz uuid, p_display jsonb) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not is_host() then raise exception 'Bara värdarna styr storbilden'; end if;
  if coalesce(p_display ->> 'mode', '') not in ('lobby','status','grading','reveal','scores','podium','slide','camera') then raise exception 'Okänt läge'; end if;
  update quizzes set display = p_display, display_rev = display_rev + 1 where id = p_quiz;
  if p_display ->> 'mode' = 'reveal' then
    update questions set revealed_at = now() where id = (p_display ->> 'question')::uuid and revealed_at is null;
  end if;
end $$;

revoke all on function set_display(uuid, jsonb) from public;
grant execute on function set_display(uuid, jsonb) to anon, authenticated;
