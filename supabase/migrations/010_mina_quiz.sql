-- Steg 12: fliken "Mina quiz". Duplicera ett quiz, och spärr mot att ta bort ett quiz som pågår.
-- Kör hela filen i Supabase SQL Editor. Den går att köra flera gånger.

-- 1. Kopiera ett quiz med rundor, frågor och presentation. Lag och svar följer inte med.
create or replace function duplicate_quiz(p_quiz uuid) returns text
language plpgsql security definer set search_path = public as $$
declare z quizzes; c text; nid uuid; r rounds; rid uuid;
begin
  if not is_host() then raise exception 'Bara värdarna kan kopiera quiz'; end if;
  select * into z from quizzes where id = p_quiz;
  if z.id is null then raise exception 'Hittar inte quizet'; end if;
  c := create_quiz(left(z.title, 70) || ' (kopia)', z.quiz_date);
  select id into nid from quizzes where join_code = c;
  for r in select * from rounds where quiz_id = p_quiz order by position loop
    insert into rounds (quiz_id, position, title) values (nid, r.position, r.title) returning id into rid;
    insert into questions (round_id, position, kind, label, fields, options, facit)
      select rid, position, kind, label, fields, options, facit from questions where round_id = r.id;
  end loop;
  insert into presentations (quiz_id, deck) select nid, deck from presentations where quiz_id = p_quiz;
  return c;
end $$;

-- 2. Ta bort ett quiz. Testquizet skyddas, och ett quiz med en öppen runda går inte att ta bort.
create or replace function delete_quiz(p_quiz uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not is_host() then raise exception 'Bara värdarna kan ta bort quiz'; end if;
  if exists (select 1 from quizzes where id = p_quiz and join_code = 'test') then raise exception 'Testquizet får vara kvar'; end if;
  if exists (select 1 from rounds where quiz_id = p_quiz and status = 'open') then
    raise exception 'Quizet pågår just nu. Stäng rundan först.';
  end if;
  delete from quizzes where id = p_quiz;
end $$;

do $$ begin
  execute 'revoke all on function duplicate_quiz(uuid) from public';
  execute 'grant execute on function duplicate_quiz(uuid) to anon, authenticated';
  execute 'revoke all on function delete_quiz(uuid) from public';
  execute 'grant execute on function delete_quiz(uuid) to anon, authenticated';
end $$;
