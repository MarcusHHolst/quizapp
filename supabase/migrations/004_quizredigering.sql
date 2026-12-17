-- Steg 6: värdarna lägger in egna quiz, rundor och frågor.
-- Kör hela filen i Supabase SQL Editor. Den går att köra flera gånger.

-- 1. Nytt quiz med en kort kod som är lätt att skriva (inga 0/O eller 1/I)
create or replace function create_quiz(p_title text, p_date date) returns text
language plpgsql security definer set search_path = public as $$
declare c text; abc text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
begin
  if not is_host() then raise exception 'Bara värdarna kan skapa quiz'; end if;
  if coalesce(trim(p_title), '') = '' then raise exception 'Skriv ett namn på quizet'; end if;
  loop
    c := '';
    for i in 1..5 loop c := c || substr(abc, 1 + floor(random() * length(abc))::int, 1); end loop;
    exit when not exists (select 1 from quizzes where upper(join_code) = c);
  end loop;
  insert into quizzes (title, quiz_date, join_code) values (trim(p_title), p_date, c);
  return c;
end $$;

-- 2. Byt namn eller datum
create or replace function update_quiz(p_quiz uuid, p_title text, p_date date) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not is_host() then raise exception 'Bara värdarna kan ändra quiz'; end if;
  if coalesce(trim(p_title), '') = '' then raise exception 'Skriv ett namn på quizet'; end if;
  update quizzes set title = trim(p_title), quiz_date = p_date where id = p_quiz;
end $$;

-- 3. Hela quizet med facit, för redigeraren
create or replace function quiz_source(p_quiz uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not is_host() then raise exception 'Bara värdarna ser facit'; end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object('title', r.title, 'status', r.status, 'questions', coalesce((
      select jsonb_agg(jsonb_build_object('kind', q.kind, 'label', q.label, 'fields', to_jsonb(q.fields),
                                          'options', to_jsonb(q.options), 'facit', q.facit) order by q.position)
      from questions q where q.round_id = r.id), '[]'::jsonb)) order by r.position)
    from rounds r where r.quiz_id = p_quiz), '[]'::jsonb);
end $$;

-- 4. Spara alla rundor och frågor (ersätter de gamla).
--    Går bara innan quizet har börjat, så inga svar försvinner av misstag.
create or replace function save_quiz(p_quiz uuid, p_rounds jsonb) returns int
language plpgsql security definer set search_path = public as $$
declare r jsonb; q jsonb; rid uuid; rp int := 0; qp int; n int := 0;
        f text[]; o text[]; fac jsonb; lbl text;
begin
  if not is_host() then raise exception 'Bara värdarna kan ändra quiz'; end if;
  if not exists (select 1 from quizzes where id = p_quiz) then raise exception 'Hittar inte quizet'; end if;
  if exists (select 1 from rounds where quiz_id = p_quiz and status <> 'draft') then
    raise exception 'Quizet har redan börjat. Nollställ det först i värdvyn om du vill ändra frågorna.';
  end if;
  if jsonb_typeof(p_rounds) <> 'array' then raise exception 'Fel format på rundorna'; end if;

  delete from rounds where quiz_id = p_quiz;
  for r in select * from jsonb_array_elements(p_rounds) loop
    rp := rp + 1;
    if coalesce(trim(r ->> 'title'), '') = '' then raise exception 'Runda % saknar namn', rp; end if;
    insert into rounds (quiz_id, position, title) values (p_quiz, rp, trim(r ->> 'title')) returning id into rid;
    qp := 0;
    for q in select * from jsonb_array_elements(coalesce(r -> 'questions', '[]')) loop
      qp := qp + 1;
      lbl := trim(coalesce(q ->> 'label', ''));
      if lbl = '' then raise exception 'Runda %, fråga % saknar frågetext', rp, qp; end if;
      if q ->> 'kind' = 'text' then
        f := array(select trim(x) from jsonb_array_elements_text(q -> 'fields') x);
        fac := q -> 'facit';
        if coalesce(array_length(f, 1), 0) not between 1 and 4 then raise exception 'Runda %, fråga %: 1–4 svarsfält', rp, qp; end if;
        if jsonb_typeof(fac) <> 'array' or jsonb_array_length(fac) <> array_length(f, 1) then
          raise exception 'Runda %, fråga %: facit saknas för något fält', rp, qp;
        end if;
        insert into questions (round_id, position, kind, label, fields, options, facit)
          values (rid, qp, 'text', lbl, f, '{}', fac);
      elsif q ->> 'kind' = 'mc' then
        o := array(select trim(x) from jsonb_array_elements_text(q -> 'options') x);
        if coalesce(array_length(o, 1), 0) not between 2 and 6 then raise exception 'Runda %, fråga %: 2–6 alternativ', rp, qp; end if;
        if not ((q ->> 'facit') = any (o)) then raise exception 'Runda %, fråga %: rätt svar finns inte bland alternativen', rp, qp; end if;
        insert into questions (round_id, position, kind, label, fields, options, facit)
          values (rid, qp, 'mc', lbl, '{}', o, to_jsonb(q ->> 'facit'));
      else
        raise exception 'Runda %, fråga %: okänd frågetyp', rp, qp;
      end if;
      n := n + 1;
    end loop;
  end loop;
  return n;
end $$;

-- 5. Nollställ: alla rundor tillbaka till "inte öppnad", svar och poäng bort.
--    Med p_teams = true tas även lagen bort (bra efter en testkväll).
create or replace function reset_quiz(p_quiz uuid, p_teams boolean) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not is_host() then raise exception 'Bara värdarna kan nollställa'; end if;
  delete from answers where question_id in (select q.id from questions q join rounds r on r.id = q.round_id where r.quiz_id = p_quiz);
  delete from votes   where question_id in (select q.id from questions q join rounds r on r.id = q.round_id where r.quiz_id = p_quiz);
  delete from grades  where question_id in (select q.id from questions q join rounds r on r.id = q.round_id where r.quiz_id = p_quiz);
  update rounds set status = 'draft' where quiz_id = p_quiz;
  if p_teams then delete from teams where quiz_id = p_quiz; end if;
  update quizzes set display = '{"mode":"lobby"}', display_rev = display_rev + 1 where id = p_quiz;
end $$;

-- 6. Ta bort ett helt quiz (testquizet skyddas)
create or replace function delete_quiz(p_quiz uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not is_host() then raise exception 'Bara värdarna kan ta bort quiz'; end if;
  if exists (select 1 from quizzes where id = p_quiz and join_code = 'test') then raise exception 'Testquizet får vara kvar'; end if;
  delete from quizzes where id = p_quiz;
end $$;

-- 7. Behörigheter
do $$
declare f text;
begin
  foreach f in array array['create_quiz(text, date)', 'update_quiz(uuid, text, date)', 'quiz_source(uuid)',
                           'save_quiz(uuid, jsonb)', 'reset_quiz(uuid, boolean)', 'delete_quiz(uuid)'] loop
    execute format('revoke all on function %s from public', f);
    execute format('grant execute on function %s to anon, authenticated', f);
  end loop;
end $$;
