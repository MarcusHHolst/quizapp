-- 039: Bilder som svarsalternativ, och flervalsfrågor där flera alternativ är rätt.
-- Kör hela filen i Supabase SQL Editor. Den går att köra flera gånger, och befintliga frågor och svar ändras inte.
--
-- Ett flerval kan nu ha en layout: {"mc": {"all": false, "imgs": ["https://…", …], "pick": 3, "multi": true}}
--   imgs  = en bild per alternativ, i samma ordning som options ('' = ingen bild). Tom lista = bara text.
--   multi = flera kan vara rätt. Då är facit en lista, och varje person kan markera flera alternativ.
--   pick  = så många alternativ får laget välja (null = hur många som helst). Värdarna bestämmer per fråga.
--   all   = allt måste vara rätt för att ge poäng.
-- Vanliga flerval har ingen layout och fungerar precis som förut.
--
-- Rösten ligger som förut på en rad per person i votes. När flera kan vara rätt är choice en lista i textform: ["A","C"].

-- 1. Är det en fråga där flera kan vara rätt?
create or replace function mc_multi(p_layout jsonb) returns boolean
language sql immutable set search_path = public as $$
  select coalesce((p_layout -> 'mc' ->> 'multi')::boolean, false);
$$;

-- 2. Lagets gemensamma svar när flera kan vara rätt (samma uträkning finns i multiTally i src/mc.js).
-- Ett alternativ kommer med när fler än hälften av dem som röstat har markerat det. Vid exakt hälften gäller
-- kaptenens markering (annars styrmannens, annars den som röstade först). Når inget alternativ dit gäller
-- den personens markeringar rakt av. p_present: räkna bara dem som är vid bordet (när timern går ut).
create or replace function mc_team(p_team uuid, p_question uuid, p_present boolean default false) returns text[]
language plpgsql stable security definer set search_path = public as $$
declare q questions; crew uuid[]; lead jsonb; total int; res text[]; near boolean := false; lim int;
begin
  select * into q from questions where id = p_question;
  lim := (q.layout -> 'mc' ->> 'pick')::int;
  crew := crew_of(p_team);
  if p_present then
    select exists (select 1 from votes v join members m on m.id = v.member_id
      where v.question_id = p_question and v.team_id = p_team and m.last_seen > now() - interval '40 seconds') into near;
  end if;
  select count(*) into total from votes v join members m on m.id = v.member_id
    where v.question_id = p_question and v.team_id = p_team and (not near or m.last_seen > now() - interval '40 seconds');
  if total = 0 then return '{}'; end if;
  select v.choice::jsonb into lead from votes v join members m on m.id = v.member_id
    where v.question_id = p_question and v.team_id = p_team and (not near or m.last_seen > now() - interval '40 seconds')
    order by (v.member_id = crew[1]) desc, coalesce(v.member_id = crew[2], false) desc, v.voted_at limit 1;
  with n as (
    select o.txt, o.i, lead ? o.txt as led, (
      select count(*) from votes v join members m on m.id = v.member_id
      where v.question_id = p_question and v.team_id = p_team and v.choice::jsonb ? o.txt
        and (not near or m.last_seen > now() - interval '40 seconds')) as votes
    from unnest(q.options) with ordinality o(txt, i)),
  best as (select txt, i from n where votes * 2 > total or (votes * 2 = total and led)
           order by votes desc, led desc, i limit lim)
  select array_agg(txt order by i) into res from best;
  if res is null then res := array(select o from unnest(q.options) with ordinality x(o, i) where lead ? o order by i); end if;
  return res;
end $$;

-- 3. Rösta: hela personens markering skickas varje gång. Tom lista tar bort rösten.
create or replace function cast_votes(p_question uuid, p_choices text[]) returns void
language plpgsql security definer set search_path = public as $$
declare me members; q questions; c text[]; lim int;
begin
  me := play_ctx(p_question);
  select * into q from questions where id = p_question;
  c := array(select o from unnest(q.options) with ordinality x(o, i) where o = any(p_choices) order by i);
  if q.kind <> 'mc' or not mc_multi(q.layout) or cardinality(c) <> (select count(distinct x) from unnest(p_choices) x) then
    raise exception 'Ogiltigt alternativ';
  end if;
  lim := (q.layout -> 'mc' ->> 'pick')::int;
  if cardinality(c) > lim then raise exception 'Ni får välja högst %', lim; end if;
  if cardinality(c) = 0 then
    delete from votes where question_id = p_question and member_id = me.id;
    return;
  end if;
  insert into votes (question_id, member_id, team_id, choice) values (p_question, me.id, me.team_id, to_jsonb(c)::text)
    on conflict (question_id, member_id) do update set choice = excluded.choice, voted_at = clock_timestamp();
end $$;

-- 4. Små tillägg i funktioner som redan finns. Resten av varje funktion är exakt som förut.
do $$
declare x record; src text;
begin
  for x in select * from (values
    -- Spara quiz: upp till åtta alternativ, med bilder och flera rätta om man vill
    ('save_quiz(uuid, jsonb)',
     'if coalesce(array_length(o, 1), 0) not between 2 and 6 then raise exception ''Runda %, fråga %: 2–6 alternativ'', rp, qp; end if;',
     'if coalesce(array_length(o, 1), 0) not between 2 and 8 then raise exception ''Runda %, fråga %: 2–8 alternativ'', rp, qp; end if;
        lay := null; s := q -> ''layout'' -> ''mc''; fac := q -> ''facit'';
        if jsonb_typeof(s) = ''object'' then
          if (select count(distinct lower(y)) from unnest(o) y) <> array_length(o, 1) then raise exception ''Runda %, fråga %: två alternativ är likadana'', rp, qp; end if;
          if jsonb_typeof(s -> ''imgs'') is distinct from ''array'' or jsonb_array_length(s -> ''imgs'') not in (0, array_length(o, 1))
             or exists (select 1 from jsonb_array_elements_text(s -> ''imgs'') y where y <> '''' and y !~ ''^https://'') then
            raise exception ''Runda %, fråga %: bilderna stämmer inte med alternativen'', rp, qp;
          end if;
          bmax := (s ->> ''pick'')::int;
          if bmax is not null and bmax not between 1 and array_length(o, 1) then raise exception ''Runda %, fråga %: laget kan inte välja så många alternativ'', rp, qp; end if;
          lay := jsonb_build_object(''mc'', jsonb_build_object(''imgs'', s -> ''imgs'', ''multi'', mc_multi(q -> ''layout''),
            ''pick'', case when mc_multi(q -> ''layout'') then bmax end, ''all'', mc_multi(q -> ''layout'') and coalesce((s ->> ''all'')::boolean, false)));
        end if;
        if mc_multi(lay) then
          -- Flera rätt: facit är en lista med alternativ
          if jsonb_typeof(fac) is distinct from ''array'' or jsonb_array_length(fac) = 0 or exists (select 1 from jsonb_array_elements_text(fac) y where not y = any (o))
             or (select count(distinct y) from jsonb_array_elements_text(fac) y) <> jsonb_array_length(fac) then
            raise exception ''Runda %, fråga %: markera vilka alternativ som är rätt'', rp, qp;
          end if;
          if (lay -> ''mc'' ->> ''all'')::boolean and bmax < jsonb_array_length(fac) then raise exception ''Runda %, fråga %: laget måste få välja alla rätta alternativ'', rp, qp; end if;
          insert into questions (round_id, position, kind, label, fields, options, facit, layout) values (rid, qp, ''mc'', lbl, ''{}'', o, fac, lay);
          n := n + 1; continue;
        end if;'),
    ('save_quiz(uuid, jsonb)',
     'insert into questions (round_id, position, kind, label, fields, options, facit)
          values (rid, qp, ''mc'', lbl, ''{}'', o, to_jsonb(q ->> ''facit''));',
     'insert into questions (round_id, position, kind, label, fields, options, facit, layout)
          values (rid, qp, ''mc'', lbl, ''{}'', o, to_jsonb(q ->> ''facit''), lay);'),
    -- De gamla röstknapparna gäller bara frågor med ett svar
    ('cast_vote(uuid, text)', 'if q.kind <> ''mc'' or not', 'if q.kind <> ''mc'' or mc_multi(q.layout) or not'),
    ('captain_pick(uuid, text)', 'if q.kind <> ''mc'' or not', 'if q.kind <> ''mc'' or mc_multi(q.layout) or not'),
    -- Rundstatus: klart när alla vid bordet har röstat
    ('mc_decided(uuid, uuid)', 'act := greatest(act, voters, 1);',
     'act := greatest(act, voters, 1);
  if (select mc_multi(layout) from questions where id = p_question) then return voters >= act; end if;'),
    -- Timern går ut
    ('timeout_lock(uuid, uuid)', 'if qq.kind = ''mc'' then',
     'if qq.kind = ''mc'' and mc_multi(qq.layout) then
    tied := mc_team(p_team, p_question, true);
    insert into answers (team_id, question_id, vals, locked_at, locked_reason)
      values (p_team, p_question, tied, now(), case when cardinality(tied) = 0 then ''tiden tog slut, ingen hade röstat'' else ''tiden tog slut, majoriteten gällde'' end)
      on conflict (team_id, question_id) do update set vals = excluded.vals, locked_at = excluded.locked_at, locked_reason = excluded.locked_reason
      where answers.locked_at is null;

  elsif qq.kind = ''mc'' then'),
    -- Rundan stängs: lagets svar blir en lista
    ('finalize_round(uuid)', 'elsif a.locked_at is not null then',
     'elsif mc_multi(q.layout) then
        tied := case when a.locked_at is not null then a.vals else mc_team(t.id, q.id) end;
        if cardinality(tied) > 0 then fin := to_jsonb(tied); end if;
      elsif a.locked_at is not null then'),
    -- Högsta poäng: en per rätt alternativ
    ('max_points(uuid)', 'when q.kind = ''text'' then cardinality(q.fields)',
     'when mc_multi(q.layout) then jsonb_array_length(q.facit)
              when q.kind = ''text'' then cardinality(q.fields)'),
    -- Avslöjandet skickar med alternativen, så att bilderna får rätt bokstav
    ('public_display(text)', '''facit'', q.facit, ''layout'', q.layout, ''rows''', '''facit'', q.facit, ''layout'', q.layout, ''options'', q.options, ''rows''')
  ) v(fn, was, now_) loop
    src := pg_get_functiondef(x.fn::regprocedure);
    if position(x.now_ in src) > 0 then continue; end if;   -- redan tillagt
    if position(x.was in src) = 0 then raise exception 'Hittar inte rätt ställe i %', x.fn; end if;
    execute replace(src, x.was, x.now_);
  end loop;
end $$;

-- 5. Behörigheter
do $$
begin
  revoke all on function cast_votes(uuid, text[]) from public;
  grant execute on function cast_votes(uuid, text[]) to anon, authenticated;
  revoke all on function mc_team(uuid, uuid, boolean) from public, anon, authenticated;
  revoke all on function mc_multi(jsonb) from public, anon, authenticated;
end $$;
