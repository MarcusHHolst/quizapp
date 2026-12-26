-- 047: En till! Lägg till fler livefrågor medan quizet pågår.
-- Kör hela filen i Supabase SQL Editor. Den går att köra flera gånger. Inga svar, poäng eller frågor ändras.
--
-- När en livefråga är stängd kan värdarna lägga till en till, med samma rubrik, bonus och utseende.
-- Den hamnar direkt efter den förra, både som slajd och som fråga, och får nästa nummer.
-- Extrafrågorna gäller bara ikväll: Nollställ tar bort dem, och de följer inte med när quizet kopieras.

-- 1. Rundans plats får vara ett tal med decimaler. Då ryms en ny runda mellan två andra (8,5 mellan 8 och 9)
--    utan att alla rundor efter måste ändras, vilket hade väckt allas mobiler på en gång mitt i kvällen.
do $$ begin
  if (select data_type from information_schema.columns where table_schema = 'public' and table_name = 'rounds' and column_name = 'position') = 'integer' then
    alter table rounds alter column position type numeric;
  end if;
end $$;

-- 2. Hjälp: numrera slajderna. Samma regler som quizFromDeck i src/slides.js.
--    ref = vilken runda (r) och fråga i rundan (q) slajden hör till, löpande nummer (n) och rundstartens nummer (g).
create or replace function deck_number(p_deck jsonb) returns jsonb
language plpgsql immutable set search_path = public as $$
declare s jsonb; it jsonb; out_ jsonb := '[]'; items jsonb; ref jsonb; txt text; k int; line text; nxt text;
        r int := 0; n int := 0; g int := 0; q int := 0; grp boolean := false; ended boolean := false;
begin
  for s in select value from jsonb_array_elements(coalesce(p_deck -> 'slides', '[]')) loop
    if s ->> 'kind' = 'round' then
      r := r + 1; g := g + 1; q := 0; grp := true; ended := false;
      ref := jsonb_build_object('r', r, 'g', g);
    elsif s ->> 'kind' = 'question' then
      n := n + 1;
      if grp and q > 0 and coalesce(s -> 'solo', 'false') = 'true' then grp := false; ended := true; end if;
      if ended then s := s || '{"solo":true}'; else s := s - 'solo'; end if;
      if grp then q := q + 1; ref := jsonb_build_object('r', r, 'q', q, 'n', n, 'g', g);
      else r := r + 1; ref := jsonb_build_object('r', r, 'q', 1, 'n', n); end if;
      -- Texten "Fråga 9" på slajden
      txt := 'Fråga ' || n; items := '[]';
      for it in select value from jsonb_array_elements(coalesce(s -> 'items', '[]')) loop
        if it ->> 'bind' = 'nr' and it ->> 'text' is distinct from txt then
          if jsonb_typeof(it -> 'runs') = 'array' and jsonb_array_length(it -> 'runs') > 0 then   -- olika format på olika delar: byt bara siffran
            select min(e.i) - 1 into k from jsonb_array_elements(it -> 'runs') with ordinality e(x, i) where e.x ->> 't' ~ '\d';
            if k is not null then it := jsonb_set(it, array['runs', k::text, 't'], to_jsonb(regexp_replace(it #>> array['runs', k::text, 't'], '\d+', n::text))); end if;
            if (select string_agg(e.x ->> 't', '' order by e.i) from jsonb_array_elements(it -> 'runs') with ordinality e(x, i)) is distinct from txt then it := it - 'runs'; end if;
          end if;
          it := it || jsonb_build_object('text', txt);
        end if;
        items := items || jsonb_build_array(it);
      end loop;
      if s ? 'items' then s := s || jsonb_build_object('items', items); end if;
    else ref := case when r > 0 then jsonb_build_object('r', r) else 'null' end;
    end if;
    out_ := out_ || jsonb_build_array(s || jsonb_build_object('ref', ref));
  end loop;
  p_deck := p_deck || jsonb_build_object('slides', out_);
  -- Låg linjen "Rättningen börjar" direkt efter frågan flyttas den till efter extrafrågan
  line := p_deck ->> 'gradeAfter';
  while line is not null loop
    nxt := (select e.x ->> 'id' from jsonb_array_elements(out_) e(x) where e.x ->> 'extra' = line limit 1);
    exit when nxt is null or nxt = line;
    line := nxt; p_deck := p_deck || jsonb_build_object('gradeAfter', line);
  end loop;
  return p_deck;
end $$;

-- Ta bort en extraslajd ur presentationen. Det som pekade på den pekar på slajden före i stället.
create or replace function deck_drop_extra(p_deck jsonb, p_slide text) returns jsonb
language plpgsql immutable set search_path = public as $$
declare prev text;
begin
  prev := (select e.x ->> 'extra' from jsonb_array_elements(p_deck -> 'slides') e(x) where e.x ->> 'id' = p_slide);
  if prev is null then return p_deck; end if;
  if p_deck ->> 'gradeAfter' = p_slide then p_deck := p_deck || jsonb_build_object('gradeAfter', prev); end if;
  return p_deck || jsonb_build_object('slides', (
    select coalesce(jsonb_agg(case when e.x ->> 'extra' = p_slide then e.x || jsonb_build_object('extra', prev) else e.x end order by e.i), '[]')
    from jsonb_array_elements(p_deck -> 'slides') with ordinality e(x, i) where e.x ->> 'id' is distinct from p_slide));
end $$;

-- Rundans namn. En ensam fråga heter sitt löpande nummer, som kan ha ändrats sedan den lades in.
create or replace function round_name(p_round uuid) returns text
language sql stable security definer set search_path = public as $$
  select case when r.title ~ '^Fråga \d+$' and (select count(*) from questions where round_id = r.id) = 1
    then 'Fråga ' || (select count(*) from questions q join rounds x on x.id = q.round_id where x.quiz_id = r.quiz_id and x.position <= r.position)
    else r.title end
  from rounds r where r.id = p_round;
$$;

-- 3. Lägg till en till efter en stängd livefråga. Svarar med den nya slajdens id.
create or replace function live_more(p_question uuid) returns text
language plpgsql security definer set search_path = public as $$
declare z uuid; dk jsonb; sl jsonb; src jsonb; qq questions; rd rounds; nx rounds; rn int; idx int; anchor text; nid text; rid uuid;
begin
  z := live_ctx(p_question);
  select deck into dk from presentations where quiz_id = z for update;   -- trycker båda värdarna samtidigt får den andra vänta på sin tur
  select * into qq from questions where id = p_question;
  select * into rd from rounds where id = qq.round_id;
  if qq.id is null or rd.status <> 'closed' then raise exception 'Stäng frågan först'; end if;
  dk := deck_number(coalesce(dk, '{"slides":[]}')); sl := dk -> 'slides';
  if (select count(*) from jsonb_array_elements(sl) s where s ->> 'kind' = 'question')
     <> (select count(*) from questions q join rounds r on r.id = q.round_id where r.quiz_id = z) then
    raise exception 'Presentationen stämmer inte med frågorna';
  end if;
  rn := (select count(*) from rounds where quiz_id = z and position <= rd.position);
  select * into nx from rounds where quiz_id = z and position > rd.position order by position limit 1;

  -- Ligger det redan en extrafråga här som inte har visats? Då är det den som gäller, t.ex. om båda värdarna tryckte.
  if nx.status = 'draft' and exists (select 1 from questions where round_id = nx.id and live ? 'extra') then
    return (select s ->> 'id' from jsonb_array_elements(sl) s where s ->> 'kind' = 'question' and (s -> 'ref' ->> 'r')::int = rn + 1 limit 1);
  end if;

  select s into src from jsonb_array_elements(sl) s where s ->> 'kind' = 'question' and (s -> 'ref' ->> 'r')::int = rn and (s -> 'ref' ->> 'q')::int = qq.position;
  select e.i, e.s ->> 'id' into idx, anchor from jsonb_array_elements(sl) with ordinality e(s, i)
    where e.s ->> 'kind' = 'question' and (e.s -> 'ref' ->> 'r')::int = rn order by e.i desc limit 1;
  if src is null or anchor is null then raise exception 'Hittar inte livefrågans slajd'; end if;

  nid := left(replace(gen_random_uuid()::text, '-', ''), 12);
  select jsonb_agg(case when e.s ->> 'extra' = anchor then e.s || jsonb_build_object('extra', nid) else e.s end order by e.i) into sl
    from jsonb_array_elements(sl) with ordinality e(s, i);
  src := (src - 'notes') || jsonb_build_object('id', nid, 'extra', anchor, 'solo', true);
  sl := case when idx >= jsonb_array_length(sl) then sl || jsonb_build_array(src) else jsonb_insert(sl, array[idx::text], src) end;
  dk := deck_number(dk || jsonb_build_object('slides', sl));
  if length(dk::text) > 2000000 then raise exception 'Presentationen är för stor'; end if;

  insert into rounds (quiz_id, position, title)
    values (z, case when nx.id is null then floor(rd.position) + 1 else (rd.position + nx.position) / 2 end,
      'Fråga ' || (select s -> 'ref' ->> 'n' from jsonb_array_elements(dk -> 'slides') s where s ->> 'id' = nid)) returning id into rid;
  insert into questions (round_id, position, kind, label, fields, options, facit, live)
    values (rid, 1, 'text', qq.live ->> 'title', '{Svar}', '{}', '[""]', (qq.live - 'sent') || '{"extra":true}');
  update presentations set deck = dk, rev = rev + 1, updated_at = now() where quiz_id = z;
  update quizzes set display_rev = display_rev + 1 where id = z;   -- säg till de andra värdarna
  return nid;
end $$;

-- 4. Ångra: ta bort en extrafråga som inte har skickats
create or replace function live_less(p_question uuid) returns void
language plpgsql security definer set search_path = public as $$
declare z uuid; dk jsonb; qq questions; rd rounds; rn int; sid text; prev text;
begin
  z := live_ctx(p_question);
  select deck into dk from presentations where quiz_id = z for update;
  select * into qq from questions where id = p_question for update;
  if qq.id is null then return; end if;   -- den andra värden hann före
  if not qq.live ? 'extra' then raise exception 'Bara extrafrågor går att ta bort under kvällen'; end if;
  if qq.live ? 'sent' then raise exception 'Frågan är redan skickad till lagen'; end if;
  if exists (select 1 from bonuses where question_id = p_question) then raise exception 'Ni har delat ut bonus på frågan. Ta bort bonusen först.'; end if;
  select * into rd from rounds where id = qq.round_id;
  rn := (select count(*) from rounds where quiz_id = z and position <= rd.position);
  dk := deck_number(dk);
  select s ->> 'id', s ->> 'extra' into sid, prev from jsonb_array_elements(dk -> 'slides') s
    where s ? 'extra' and s ->> 'kind' = 'question' and (s -> 'ref' ->> 'r')::int = rn;
  delete from rounds where id = rd.id;
  if sid is not null then update presentations set deck = deck_number(deck_drop_extra(dk, sid)), rev = rev + 1, updated_at = now() where quiz_id = z; end if;
  -- Syns slajden på storbilden går den tillbaka till frågan före
  update quizzes set display_rev = display_rev + 1,
      display = case when display ->> 'mode' = 'slide' and display ->> 'slide' = sid then jsonb_build_object('mode', 'slide', 'slide', prev) else display end
    where id = z;
  -- Lagens mobiler hämtar rundorna på nytt när någon av dem ändras
  update rounds set rev = rev + 1 where id = (select id from rounds where quiz_id = z and position < rd.position order by position desc limit 1);
end $$;

-- 5. Ta bort alla extrafrågor ur ett quiz (vid nollställning och i kopior)
create or replace function live_strip(p_quiz uuid) returns void
language plpgsql security definer set search_path = public as $$
declare dk jsonb; s text;
begin
  delete from rounds r where r.quiz_id = p_quiz and exists (select 1 from questions q where q.round_id = r.id and q.live ? 'extra');
  select deck into dk from presentations where quiz_id = p_quiz for update;
  if dk is null or not exists (select 1 from jsonb_array_elements(dk -> 'slides') x where x ? 'extra') then return; end if;
  for s in select x ->> 'id' from jsonb_array_elements(dk -> 'slides') x where x ? 'extra' loop dk := deck_drop_extra(dk, s); end loop;
  update presentations set deck = deck_number(dk), rev = rev + 1, updated_at = now() where quiz_id = p_quiz;
end $$;

-- 6. Små tillägg i funktioner som redan finns. Resten av varje funktion är exakt som förut.
do $$
declare x record; src text;
begin
  for x in select * from (values
    ('reset_quiz(uuid, boolean)', 'update rounds set status = ''draft'' where quiz_id = p_quiz;',
     'perform live_strip(p_quiz);
  update rounds set status = ''draft'' where quiz_id = p_quiz;'),
    ('duplicate_quiz(uuid)', 'return c;', 'perform live_strip(nid);
  return c;'),
    ('copy_restore(jsonb, text)', 'return c;', 'perform live_strip(nid);
  return c;'),
    -- Slajden pekar på rundans ordning, inte på talet i position
    ('live_on_slide(uuid, jsonb, text)', 'join rounds r on r.quiz_id = p_quiz and r.position = (s -> ''ref'' ->> ''r'')::int',
     'join (select id, row_number() over (order by position) nr from rounds where quiz_id = p_quiz) r on r.nr = (s -> ''ref'' ->> ''r'')::int'),
    ('bet_on_slide(uuid, jsonb, text, jsonb)', 'join rounds r on r.quiz_id = p_quiz and r.position = (s -> ''ref'' ->> ''r'')::int',
     'join (select id, row_number() over (order by position) nr from rounds where quiz_id = p_quiz) r on r.nr = (s -> ''ref'' ->> ''r'')::int'),
    ('public_display(text)', 'jsonb_build_object(''round'', rnd.title,', 'jsonb_build_object(''round'', round_name(rnd.id),'),
    -- Har någon redigeraren öppen sedan före extrafrågan? Då får den varken hamna sist, komma tillbaka eller få fel nummer.
    ('patch_presentation(uuid, jsonb)', 'if idx is not null then
        sl := jsonb_set', 'if idx is null and o -> ''slide'' ? ''extra'' then continue; end if;
      if idx is not null then
        sl := jsonb_set'),
    ('patch_presentation(uuid, jsonb)', 'order by coalesce(p.pos, 1000000 + e.i))',
     'order by coalesce(p.pos, case when e.s ? ''extra'' then (select p2.pos + 0.5 from jsonb_array_elements(sl) with ordinality e2(s, i)
          join jsonb_array_elements_text(o -> ''ids'') with ordinality p2(id, pos) on p2.id = e2.s ->> ''id'' where e2.i < e.i order by e2.i desc limit 1) end, 1000000 + e.i), e.i)'),
    ('patch_presentation(uuid, jsonb)', 'dk := jsonb_set(dk, ''{slides}'', sl);', 'dk := jsonb_set(dk, ''{slides}'', sl);
  if exists (select 1 from jsonb_array_elements(sl) x where x ? ''extra'') then dk := deck_number(dk); end if;')
  ) v(fn, was, now_) loop
    -- Körs filen från Windows får raderna ett extra tecken på slutet (chr 13). Det spelar ingen roll här.
    src := replace(pg_get_functiondef(x.fn::regprocedure), chr(13), '');
    x.was := replace(x.was, chr(13), ''); x.now_ := replace(x.now_, chr(13), '');
    if position(x.now_ in src) > 0 then continue; end if;   -- redan tillagt
    if position(x.was in src) = 0 then raise exception 'Hittar inte rätt ställe i %', x.fn; end if;
    execute replace(src, x.was, x.now_);
  end loop;
end $$;

-- 7. Behörigheter
do $$
declare f text;
begin
  foreach f in array array['live_more(uuid)', 'live_less(uuid)'] loop
    execute format('revoke all on function %s from public', f);
    execute format('grant execute on function %s to anon, authenticated', f);
  end loop;
  foreach f in array array['deck_number(jsonb)', 'deck_drop_extra(jsonb, text)', 'round_name(uuid)', 'live_strip(uuid)'] loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
  end loop;
end $$;
notify pgrst, 'reload schema';
