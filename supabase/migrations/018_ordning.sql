-- 018: Ordning, laget sorterar saker i rätt ordning (t.ex. låtar efter utgivningsår).
-- Sparas som en fritextfråga med layout {"order": true, "all": false}: sakerna ligger i options
-- (blandade), facit är rätt ordning och lagets svar är sakerna i den ordning laget har valt.
-- Godkänn, veto, låsning och rättning fungerar som för fritext. all = hela ordningen måste vara rätt.

create or replace function save_quiz(p_quiz uuid, p_rounds jsonb) returns int
language plpgsql security definer set search_path = public as $$
declare r jsonb; q jsonb; rid uuid; rp int := 0; qp int; n int := 0;
        f text[]; o text[]; fac jsonb; lbl text; lay jsonb; nc int; nr int;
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



-- Laget flyttar en sak: hela ordningen sparas på en gång. Måste vara precis samma saker.
create or replace function set_answer_order(p_question uuid, p_vals text[])
returns void language plpgsql security definer set search_path = public as $$
declare me members; q questions; a answers;
begin
  me := play_ctx(p_question);
  select * into q from questions where id = p_question;
  if q.kind <> 'text' or not coalesce((q.layout ->> 'order')::boolean, false) then raise exception 'Fel frågetyp'; end if;
  if (select array_agg(x order by x) from unnest(p_vals) x) is distinct from (select array_agg(x order by x) from unnest(q.options) x) then
    raise exception 'Ordningen stämmer inte';
  end if;
  insert into answers (team_id, question_id, vals) values (me.team_id, p_question, p_vals) on conflict do nothing;
  select * into a from answers where team_id = me.team_id and question_id = p_question for update;
  if a.locked_at is not null then raise exception 'Svaret är redan låst'; end if;
  if a.vals = p_vals and a.updated_by is not null then return; end if;
  update answers set vals = p_vals, approved_by = '{}', updated_by = me.id, updated_at = now()
    where team_id = me.team_id and question_id = p_question;
end $$;

do $$
declare f text;
begin
  foreach f in array array['save_quiz(uuid, jsonb)', 'set_answer_order(uuid, text[])'] loop
    execute format('revoke all on function %s from public', f);
    execute format('grant execute on function %s to anon, authenticated', f);
  end loop;
end $$;
