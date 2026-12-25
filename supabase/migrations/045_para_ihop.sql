-- 045: Frågetypen Para ihop. Laget drar linjer mellan saker till vänster och till höger.
-- Kör hela filen i Supabase SQL Editor. Den går att köra flera gånger, och befintliga frågor och svar ändras inte.
--
-- Sparas som en fritextfråga med layout {"pair": {"left": […], "limgs": […], "rimgs": […]}, "all": false}:
--   fields  = sakerna till vänster, options = sakerna till höger (blandade, med falska alternativ),
--   facit   = rätt sak till höger för varje rad, och lagets svar har samma form ('' = ingen linje).
--   limgs och rimgs = en bild per sak ('' = ingen). all = allt måste vara rätt för att ge poäng.
-- Godkänn, veto, timer, låsning och rättning fungerar som för fritext.

-- 1. Dra en linje (eller ta bort den, med tom text). En sak kan bara ha en linje, så en gammal linje till samma sak försvinner.
-- Raden låses medan den ändras, så att två i laget kan dra samtidigt utan att någon linje tappas bort.
create or replace function set_pair(p_question uuid, p_left int, p_right text) returns answers
language plpgsql security definer set search_path = public as $$
declare me members; q questions; a answers; v text := coalesce(p_right, ''); old text[];
begin
  me := play_ctx(p_question);
  select * into q from questions where id = p_question;
  if not coalesce(q.layout ? 'pair', false) then raise exception 'Fel frågetyp'; end if;
  if p_left is null or p_left < 0 or p_left >= cardinality(q.fields) or (v <> '' and not v = any (q.options)) then raise exception 'Den linjen går inte att dra'; end if;
  insert into answers (team_id, question_id, vals)
    values (me.team_id, p_question, array_fill(''::text, array[cardinality(q.fields)]))
    on conflict do nothing;
  select * into a from answers where team_id = me.team_id and question_id = p_question for update;
  if a.locked_at is not null then raise exception 'Svaret är redan låst'; end if;
  old := a.vals;
  for i in 1 .. cardinality(q.fields) loop
    a.vals[i] := case when i = p_left + 1 then v when v <> '' and a.vals[i] = v then '' else coalesce(a.vals[i], '') end;
  end loop;
  if a.vals = old then return a; end if;
  update answers set vals = a.vals, approved_by = '{}', updated_by = me.id, updated_at = clock_timestamp()
    where team_id = me.team_id and question_id = p_question returning * into a;
  return a;
end $$;

-- 2. Små tillägg i funktioner som redan finns. Resten av varje funktion är exakt som förut.
do $$
declare x record; src text;
begin
  for x in select * from (values
    -- Spara quiz: 3 till 8 par, och högst 8 saker till höger
    ('save_quiz(uuid, jsonb)',
     'elsif q ->> ''kind'' = ''text'' and jsonb_typeof(q -> ''layout'' -> ''slider'') = ''object'' then',
     'elsif q ->> ''kind'' = ''text'' and jsonb_typeof(q -> ''layout'' -> ''pair'') = ''object'' then
        s := q -> ''layout'' -> ''pair''; fac := q -> ''facit'';
        f := array(select trim(y) from jsonb_array_elements_text(q -> ''fields'') y);
        o := array(select trim(y) from jsonb_array_elements_text(q -> ''options'') y);
        if cardinality(f) not between 3 and 8 or cardinality(o) not between cardinality(f) and 8 then raise exception ''Runda %, fråga %: 3–8 par, och högst 8 rutor per sida'', rp, qp; end if;
        if '''' = any (f) or '''' = any (o) then raise exception ''Runda %, fråga %: ett par saknar text eller bild'', rp, qp; end if;
        if (select count(distinct lower(y)) from unnest(f) y) <> cardinality(f) or (select count(distinct lower(y)) from unnest(o) y) <> cardinality(o) then
          raise exception ''Runda %, fråga %: två rutor är likadana'', rp, qp;
        end if;
        if jsonb_typeof(fac) is distinct from ''array'' or jsonb_array_length(fac) <> cardinality(f)
           or exists (select 1 from jsonb_array_elements_text(fac) y where not y = any (o))
           or (select count(distinct y) from jsonb_array_elements_text(fac) y) <> cardinality(f) then
          raise exception ''Runda %, fråga %: varje sak till vänster behöver en egen partner'', rp, qp;
        end if;
        if jsonb_typeof(s -> ''limgs'') is distinct from ''array'' or jsonb_typeof(s -> ''rimgs'') is distinct from ''array''
           or jsonb_array_length(s -> ''limgs'') <> cardinality(f) or jsonb_array_length(s -> ''rimgs'') <> cardinality(o)
           or exists (select 1 from jsonb_array_elements_text((s -> ''limgs'') || (s -> ''rimgs'')) y where y <> '''' and y !~ ''^https://'') then
          raise exception ''Runda %, fråga %: bilderna stämmer inte med rutorna'', rp, qp;
        end if;
        insert into questions (round_id, position, kind, label, fields, options, facit, layout)
          values (rid, qp, ''text'', lbl, f, o, fac, jsonb_build_object(
            ''pair'', jsonb_build_object(''left'', to_jsonb(f), ''limgs'', s -> ''limgs'', ''rimgs'', s -> ''rimgs''),
            ''all'', coalesce((q -> ''layout'' ->> ''all'')::boolean, false)));
      elsif q ->> ''kind'' = ''text'' and jsonb_typeof(q -> ''layout'' -> ''slider'') = ''object'' then'),
    -- Linjerna går bara att ändra med set_pair
    ('set_answer_field(uuid, int, text)', 'or coalesce(q.layout ? ''brain'', false)', 'or coalesce(q.layout ? ''brain'', false) or coalesce(q.layout ? ''pair'', false)'),
    -- Avslöjandet: hur många av de rätta linjerna som är framme på storbilden (inget = alla, med poängen)
    ('public_display(text)', '''label'', q.label, ''kind'', q.kind, ''fields'', q.fields, ''facit''', '''step'', d -> ''step'', ''label'', q.label, ''kind'', q.kind, ''fields'', q.fields, ''facit''')
  ) v(fn, was, now_) loop
    src := pg_get_functiondef(x.fn::regprocedure);
    if position(x.now_ in src) > 0 then continue; end if;   -- redan tillagt
    if position(x.was in src) = 0 then raise exception 'Hittar inte rätt ställe i %', x.fn; end if;
    execute replace(src, x.was, x.now_);
  end loop;
end $$;

-- 3. Behörigheter
revoke all on function set_pair(uuid, int, text) from public;
grant execute on function set_pair(uuid, int, text) to anon, authenticated;
notify pgrst, 'reload schema';
