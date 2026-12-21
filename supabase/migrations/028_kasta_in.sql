-- 028: Kasta in, en brainstorm-fråga (t.ex. kakafonin: vilka artister hörs?).
-- Alla i laget kastar in ett förslag i taget i en gemensam lista. Bara den som skrev ett förslag kan ta bort det.
-- Laget är klart när alla har tryckt Klar eller när kaptenen låser listan. Timern fungerar som vanligt.
-- Frågan sparas som fritext med layout {"brain": {max, bonus}} och facit = listan med alla rätta svar.
--   max   = högst så många förslag per lag (null = obegränsat)
--   bonus = extra poäng när laget har alla rätt (jackpot)
-- Lagets lista ligger i answers.vals (ett förslag per plats) och vem som skrev vilket i answers.owners.
-- En poäng per träff, aldrig minus. Värdarna har sista ordet vid rättningen.

alter table answers add column if not exists owners uuid[] not null default '{}';

create or replace function save_quiz(p_quiz uuid, p_rounds jsonb) returns int
language plpgsql security definer set search_path = public as $$
declare r jsonb; q jsonb; rid uuid; rp int := 0; qp int; n int := 0;
        f text[]; o text[]; fac jsonb; lbl text; lay jsonb; nc int; nr int;
        s jsonb; smin numeric; smax numeric; sstep numeric; bmax int; bbon numeric;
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
      if q ->> 'kind' = 'text' and jsonb_typeof(q -> 'layout' -> 'slider') = 'object' then
        -- Reglage: ett tal mellan min och max. Facit = [rätt värde, ± för full poäng, ± för halv poäng]
        s := q -> 'layout' -> 'slider'; fac := q -> 'facit';
        smin := (s ->> 'min')::numeric; smax := (s ->> 'max')::numeric; sstep := (s ->> 'step')::numeric;
        if smin is null or smax is null or sstep is null or smin >= smax or sstep <= 0 or (smax - smin) / sstep > 100000 then
          raise exception 'Runda %, fråga %: reglaget behöver min, max och steg', rp, qp;
        end if;
        if jsonb_typeof(fac) <> 'array' or jsonb_array_length(fac) <> 3
           or not coalesce((fac ->> 0)::numeric between smin and smax and (fac ->> 1)::numeric >= 0 and (fac ->> 2)::numeric >= (fac ->> 1)::numeric, false) then
          raise exception 'Runda %, fråga %: rätt svar måste ligga mellan min och max', rp, qp;
        end if;
        insert into questions (round_id, position, kind, label, fields, options, facit, layout)
          values (rid, qp, 'text', lbl, '{Svar}', '{}',
            jsonb_build_array((fac ->> 0)::numeric, (fac ->> 1)::numeric, (fac ->> 2)::numeric),
            jsonb_build_object('slider', jsonb_build_object('min', smin, 'max', smax, 'step', sstep, 'unit', left(trim(coalesce(s ->> 'unit', '')), 12))));
      elsif q ->> 'kind' = 'text' and jsonb_typeof(q -> 'layout' -> 'pin') = 'object' then
        -- Fäst svar: en punkt på en bild. Facit = [x, y, radie hel poäng, radie halv poäng] i procent av bildens bredd
        s := q -> 'layout' -> 'pin'; fac := q -> 'facit';
        if coalesce(s ->> 'img', '') !~ '^https://' or coalesce((s ->> 'ar')::numeric, 0) not between 0.05 and 20 then
          raise exception 'Runda %, fråga %: fäst svar behöver en bild', rp, qp;
        end if;
        if jsonb_typeof(fac) <> 'array' or jsonb_array_length(fac) <> 4
           or not coalesce((fac ->> 0)::numeric between 0 and 100 and (fac ->> 1)::numeric between 0 and 100
                           and (fac ->> 2)::numeric >= 0 and (fac ->> 3)::numeric >= (fac ->> 2)::numeric, false) then
          raise exception 'Runda %, fråga %: sätt ut rätt punkt på bilden', rp, qp;
        end if;
        insert into questions (round_id, position, kind, label, fields, options, facit, layout)
          values (rid, qp, 'text', lbl, '{x,y}', '{}',
            jsonb_build_array((fac ->> 0)::numeric, (fac ->> 1)::numeric, (fac ->> 2)::numeric, (fac ->> 3)::numeric),
            jsonb_build_object('pin', jsonb_build_object('img', s ->> 'img', 'ar', (s ->> 'ar')::numeric)));
      elsif q ->> 'kind' = 'text' and jsonb_typeof(q -> 'layout' -> 'brain') = 'object' then
        -- Kasta in: laget kastar in hur många förslag som helst. Facit = listan med alla rätta svar.
        s := q -> 'layout' -> 'brain'; fac := q -> 'facit';
        if jsonb_typeof(fac) <> 'array' then raise exception 'Runda %, fråga %: facit ska vara en lista', rp, qp; end if;
        o := array(select trim(x) from jsonb_array_elements_text(fac) x where trim(x) <> '');
        if coalesce(array_length(o, 1), 0) not between 1 and 50 then raise exception 'Runda %, fråga %: skriv 1–50 rätta svar i listan', rp, qp; end if;
        if (select count(distinct lower(x)) from unnest(o) x) <> array_length(o, 1) then raise exception 'Runda %, fråga %: två rätta svar är likadana', rp, qp; end if;
        bmax := nullif(trim(coalesce(s ->> 'max', '')), '')::int;
        if bmax is not null and bmax not between 1 and 200 then raise exception 'Runda %, fråga %: spärren ska vara 1–200 förslag', rp, qp; end if;
        bbon := coalesce(nullif(trim(coalesce(s ->> 'bonus', '')), '')::numeric, 0);
        if bbon < 0 or bbon > 10 or bbon * 2 <> floor(bbon * 2) then raise exception 'Runda %, fråga %: bonusen ska vara 0–10 poäng', rp, qp; end if;
        insert into questions (round_id, position, kind, label, fields, options, facit, layout)
          values (rid, qp, 'text', lbl, '{Svar}', '{}', to_jsonb(o),
            jsonb_build_object('brain', jsonb_build_object('max', bmax, 'bonus', bbon)));
      elsif q ->> 'kind' = 'text' then
        f := array(select trim(x) from jsonb_array_elements_text(q -> 'fields') x);
        fac := q -> 'facit';
        lay := null; o := '{}';
        if jsonb_typeof(q -> 'layout') = 'object' and coalesce((q -> 'layout' ->> 'order')::boolean, false) then
          -- Ordning: sakerna i options (i den blandade ordning lagen ser), facit = rätt ordning, ett fält per plats
          o := array(select trim(x) from jsonb_array_elements_text(q -> 'options') x);
          if coalesce(array_length(o, 1), 0) not between 2 and 10 then raise exception 'Runda %, fråga %: 2–10 saker att sortera', rp, qp; end if;
          if (select count(distinct lower(x)) from unnest(o) x) <> array_length(o, 1) then raise exception 'Runda %, fråga %: två saker är likadana', rp, qp; end if;
          if coalesce(array_length(f, 1), 0) <> array_length(o, 1) or jsonb_typeof(fac) <> 'array'
             or (select array_agg(x order by x) from jsonb_array_elements_text(fac) x) <> (select array_agg(x order by x) from unnest(o) x) then
            raise exception 'Runda %, fråga %: facit måste innehålla samma saker', rp, qp;
          end if;
          lay := jsonb_build_object('order', true, 'all', coalesce((q -> 'layout' ->> 'all')::boolean, false));
        elsif jsonb_typeof(q -> 'layout') = 'object' then
          -- Segment: ett rutnät med kolumner (t.ex. Artist, Låt) och rader. Fälten är rutorna i ordning, rad för rad.
          nc := jsonb_array_length(coalesce(q -> 'layout' -> 'cols', '[]'));
          nr := coalesce((q -> 'layout' ->> 'rows')::int, 0);
          if nc not between 1 and 4 or nr not between 1 and 10 then raise exception 'Runda %, fråga %: 1–4 kolumner och 1–10 rader', rp, qp; end if;
          if coalesce(array_length(f, 1), 0) <> nc * nr then raise exception 'Runda %, fråga %: rutnätet stämmer inte', rp, qp; end if;
          lay := jsonb_build_object('cols', q -> 'layout' -> 'cols', 'rows', nr, 'any', coalesce((q -> 'layout' ->> 'any')::boolean, false));
        elsif coalesce(array_length(f, 1), 0) not between 1 and 4 then raise exception 'Runda %, fråga %: 1–4 svarsfält', rp, qp; end if;
        if jsonb_typeof(fac) <> 'array' or jsonb_array_length(fac) <> array_length(f, 1) then
          raise exception 'Runda %, fråga %: facit saknas för något fält', rp, qp;
        end if;
        insert into questions (round_id, position, kind, label, fields, options, facit, layout)
          values (rid, qp, 'text', lbl, f, o, fac, lay);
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

-- Kasta in ett förslag. Dubbletter (samma text) slås ihop och svarar false.
create or replace function brain_add(p_question uuid, p_text text) returns boolean
language plpgsql security definer set search_path = public as $$
declare me members; qq questions; a answers; t text; lay jsonb; mx int;
begin
  me := play_ctx(p_question);
  select * into qq from questions where id = p_question;
  lay := qq.layout -> 'brain';
  if lay is null then raise exception 'Fel frågetyp'; end if;
  t := left(regexp_replace(trim(coalesce(p_text, '')), '\s+', ' ', 'g'), 100);
  if t = '' then raise exception 'Skriv något först'; end if;
  insert into answers (team_id, question_id, vals) values (me.team_id, p_question, '{}') on conflict do nothing;
  select * into a from answers where team_id = me.team_id and question_id = p_question for update;
  if a.locked_at is not null then raise exception 'Listan är redan låst'; end if;
  -- Listan och ägarna ska alltid vara lika långa
  if cardinality(a.owners) <> cardinality(a.vals) then
    a.vals := array(select v from unnest(a.vals) v where trim(v) <> '');
    a.owners := array_fill(null::uuid, array[cardinality(a.vals)]);
  end if;
  if exists (select 1 from unnest(a.vals) v where lower(v) = lower(t)) then return false; end if;
  mx := nullif(lay ->> 'max', '')::int;
  if mx is not null and cardinality(a.vals) >= mx then raise exception 'Listan är full (% av % förslag)', mx, mx; end if;
  update answers set vals = a.vals || t, owners = a.owners || me.id, approved_by = array_remove(approved_by, me.id),
      updated_by = me.id, updated_at = now()
    where team_id = me.team_id and question_id = p_question;
  return true;
end $$;

-- Ta bort ett av sina egna förslag. Ingen annan, inte ens kaptenen, kan ta bort det.
create or replace function brain_remove(p_question uuid, p_text text) returns void
language plpgsql security definer set search_path = public as $$
declare me members; a answers; i int;
begin
  me := play_ctx(p_question);
  select * into a from answers where team_id = me.team_id and question_id = p_question for update;
  if a.locked_at is not null then raise exception 'Listan är redan låst'; end if;
  select x into i from generate_subscripts(a.vals, 1) x where a.vals[x] = p_text and a.owners[x] = me.id limit 1;
  if i is null then raise exception 'Du kan bara ta bort dina egna förslag'; end if;
  update answers set vals = a.vals[1:i - 1] || a.vals[i + 1:], owners = a.owners[1:i - 1] || a.owners[i + 1:],
      approved_by = array_remove(approved_by, me.id), updated_by = me.id, updated_at = now()
    where team_id = me.team_id and question_id = p_question;
end $$;

-- Det delade textfältet gäller inte Kasta in (där används brain_add och brain_remove)
create or replace function set_answer_field(p_question uuid, p_index int, p_value text)
returns void language plpgsql security definer set search_path = public as $$
declare me members; q questions; a answers;
begin
  me := play_ctx(p_question);
  select * into q from questions where id = p_question;
  if q.kind <> 'text' or (coalesce(q.layout ? 'slider', false) or coalesce(q.layout ? 'pin', false) or coalesce(q.layout ? 'brain', false)) then raise exception 'Fel frågetyp'; end if;
  if p_index < 0 or p_index >= cardinality(q.fields) then raise exception 'Fältet finns inte'; end if;
  insert into answers (team_id, question_id, vals)
    values (me.team_id, p_question, array_fill(''::text, array[cardinality(q.fields)]))
    on conflict do nothing;
  select * into a from answers where team_id = me.team_id and question_id = p_question for update;
  if a.locked_at is not null then raise exception 'Svaret är redan låst'; end if;
  if coalesce(a.vals[p_index + 1], '') = left(coalesce(p_value, ''), 100) then return; end if;
  a.vals[p_index + 1] := left(coalesce(p_value, ''), 100);
  update answers set vals = a.vals, approved_by = '{}', updated_by = me.id, updated_at = now()
    where team_id = me.team_id and question_id = p_question;
end $$;

-- Kaptenens veto. På Kasta in heter det att kaptenen låste listan.
create or replace function veto_answer(p_question uuid) returns void
language plpgsql security definer set search_path = public as $$
declare me members; br boolean;
begin
  me := play_ctx(p_question);
  if me.id <> captain_of(me.team_id) then raise exception 'Bara kaptenen kan lägga veto'; end if;
  select coalesce(layout ? 'brain', false) into br from questions where id = p_question;
  update answers set locked_at = now(), locked_reason = case when br then 'kaptenen ' || me.name || ' låste listan' else 'kaptenen ' || me.name || ' lade veto' end
    where team_id = me.team_id and question_id = p_question and locked_at is null
      and exists (select 1 from unnest(vals) v where trim(v) <> '');
  if not found then raise exception 'Det finns inget svar att låsa'; end if;
end $$;

-- Högsta poäng på en fråga. Kasta in: en per rätt svar i facit, plus jackpot-bonusen.
create or replace function max_points(p_question uuid) returns numeric
language sql stable security definer set search_path = public as $$
  select case when coalesce(q.layout ? 'brain', false) then jsonb_array_length(q.facit) + coalesce((q.layout -> 'brain' ->> 'bonus')::numeric, 0)
              when q.kind = 'text' then cardinality(q.fields) else 1 end
  from questions q where q.id = p_question
$$;

create or replace function set_points(p_team uuid, p_question uuid, p_points numeric) returns void
language plpgsql security definer set search_path = public as $$
declare q questions; mx numeric; z uuid;
begin
  if not is_host() then raise exception 'Bara värdarna kan rätta'; end if;
  select * into q from questions where id = p_question;
  mx := max_points(p_question);
  if p_points < 0 or p_points > mx or (p_points * 2) <> floor(p_points * 2) then raise exception 'Ogiltig poäng'; end if;
  update grades set points = p_points, graded = true where team_id = p_team and question_id = p_question;
  if not found then raise exception 'Rundan är inte stängd än'; end if;
  select r.quiz_id into z from rounds r where r.id = q.round_id;
  perform bump_display(z);
end $$;

create or replace function apply_suggestions(p_round uuid, p_items jsonb) returns int
language plpgsql security definer set search_path = public as $$
declare it jsonb; n int := 0; q questions; mx numeric; p numeric; z uuid;
begin
  if not is_host() then raise exception 'Bara värdarna kan rätta'; end if;
  for it in select * from jsonb_array_elements(p_items) loop
    select * into q from questions where id = (it ->> 'question_id')::uuid and round_id = p_round;
    if q.id is null then continue; end if;
    mx := max_points(q.id);
    p := least(greatest(coalesce((it ->> 'points')::numeric, 0), 0), mx);
    update grades set points = p, suggested = p, graded = true
      where team_id = (it ->> 'team_id')::uuid and question_id = q.id and not graded;
    if found then n := n + 1; end if;
  end loop;
  select quiz_id into z from rounds where id = p_round;
  perform bump_display(z);
  return n;
end $$;

-- Kopiera quiz: ta med frågornas layout också (segment, ordning, reglage, fäst svar och Kasta in)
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
    insert into questions (round_id, position, kind, label, fields, options, facit, layout)
      select rid, position, kind, label, fields, options, facit, layout from questions where round_id = r.id;
  end loop;
  insert into presentations (quiz_id, deck) select nid, deck from presentations where quiz_id = p_quiz;
  return c;
end $$;

do $$
declare f text;
begin
  foreach f in array array['save_quiz(uuid, jsonb)', 'brain_add(uuid, text)', 'brain_remove(uuid, text)', 'set_answer_field(uuid, int, text)',
                           'veto_answer(uuid)', 'set_points(uuid, uuid, numeric)', 'apply_suggestions(uuid, jsonb)', 'duplicate_quiz(uuid)'] loop
    execute format('revoke all on function %s from public', f);
    execute format('grant execute on function %s to anon, authenticated', f);
  end loop;
  execute 'revoke all on function max_points(uuid) from public, anon, authenticated';
end $$;
