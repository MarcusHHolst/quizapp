-- 021: Fäst svar, laget sätter en nål på en bild (t.ex. en karta eller ett skivomslag).
-- Fungerar som reglaget: egna förslag (nålar) som flyttas fritt tills de låses, röster, majoritet och kaptenens val.
-- Sparas som fritext med layout {"pin": {img, ar}} (ar = bildens höjd / bredd) och
-- facit [x, y, radie för hel poäng, radie för halv poäng], allt i procent av bildens bredd (x, y i procent av bredd och höjd).

create or replace function save_quiz(p_quiz uuid, p_rounds jsonb) returns int
language plpgsql security definer set search_path = public as $$
declare r jsonb; q jsonb; rid uuid; rp int := 0; qp int; n int := 0;
        f text[]; o text[]; fac jsonb; lbl text; lay jsonb; nc int; nr int;
        s jsonb; smin numeric; smax numeric; sstep numeric;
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

create or replace function propose(p_question uuid, p_vals numeric[]) returns void
language plpgsql security definer set search_path = public as $$
declare me members; lay jsonb; v numeric[]; p proposals;
begin
  me := play_ctx(p_question);
  select layout into lay from questions where id = p_question and kind = 'text';
  if exists (select 1 from answers where team_id = me.team_id and question_id = p_question and locked_at is not null) then
    raise exception 'Lagets svar är redan låst';
  end if;
  if lay ? 'slider' then
    if cardinality(p_vals) <> 1 then raise exception 'Fel antal värden'; end if;
    v := array[greatest((lay -> 'slider' ->> 'min')::numeric, least((lay -> 'slider' ->> 'max')::numeric, p_vals[1]))];
  elsif lay ? 'pin' then
    -- Fäst svar: x och y i procent av bilden
    if cardinality(p_vals) <> 2 then raise exception 'Fel antal värden'; end if;
    v := array[round(greatest(0, least(100, p_vals[1])), 2), round(greatest(0, least(100, p_vals[2])), 2)];
  else
    raise exception 'Fel frågetyp';
  end if;
  select * into p from proposals where question_id = p_question and member_id = me.id;
  if p.locked_at is not null then raise exception 'Ditt förslag är låst. Ta bort det om du vill lägga ett nytt.'; end if;
  insert into proposals (question_id, member_id, team_id, vals) values (p_question, me.id, me.team_id, v)
    on conflict (question_id, member_id) do update set vals = excluded.vals;
end $$;

create or replace function check_locks(p_team uuid) returns void
language plpgsql security definer set search_path = public as $$
declare q record;
begin
  update answers a set locked_at = now(), locked_reason = 'alla godkände'
  from questions q join rounds r on r.id = q.round_id
  where a.question_id = q.id and a.team_id = p_team and r.status = 'open' and q.kind = 'text'
    and not (coalesce(q.layout ? 'slider', false) or coalesce(q.layout ? 'pin', false))
    and a.locked_at is null
    and exists (select 1 from unnest(a.vals) v where trim(v) <> '')
    and (select array_agg(id) from members where team_id = p_team and last_seen > now() - interval '40 seconds') <@ a.approved_by;
  for q in select distinct p.question_id from proposals p join questions qq on qq.id = p.question_id join rounds r on r.id = qq.round_id
           where p.team_id = p_team and r.status = 'open' and p.locked_at is not null loop
    perform check_proposals(p_team, q.question_id);
  end loop;
end $$;

create or replace function set_answer_field(p_question uuid, p_index int, p_value text)
returns void language plpgsql security definer set search_path = public as $$
declare me members; q questions; a answers;
begin
  me := play_ctx(p_question);
  select * into q from questions where id = p_question;
  if q.kind <> 'text' or (coalesce(q.layout ? 'slider', false) or coalesce(q.layout ? 'pin', false)) then raise exception 'Fel frågetyp'; end if;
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

create or replace function finalize_round(p_round uuid) returns void
language plpgsql security definer set search_path = public as $$
declare t record; q record; a answers; fin jsonb; tied text[]; pv numeric[];
begin
  for t in select tm.id from teams tm join rounds r on r.quiz_id = tm.quiz_id where r.id = p_round loop
    for q in select * from questions where round_id = p_round loop
      select * into a from answers where team_id = t.id and question_id = q.id;
      fin := null;
      if q.kind = 'text' and (coalesce(q.layout ? 'slider', false) or coalesce(q.layout ? 'pin', false)) then
        if a.locked_at is not null and cardinality(a.vals) > 0 then fin := to_jsonb(a.vals);
        else
          -- Kaptenens förslag, annars det låsta med flest röster, annars det som lades först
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

do $$
declare f text;
begin
  foreach f in array array['save_quiz(uuid, jsonb)', 'propose(uuid, numeric[])', 'set_answer_field(uuid, int, text)'] loop
    execute format('revoke all on function %s from public', f);
    execute format('grant execute on function %s to anon, authenticated', f);
  end loop;
  foreach f in array array['check_locks(uuid)', 'finalize_round(uuid)'] loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
  end loop;
end $$;
