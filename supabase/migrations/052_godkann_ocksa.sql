-- 052: "+ Godkänn också" i Trappan, Snabbhet och Live-frågan.
-- Kör hela filen i Supabase SQL Editor INNAN den nya versionen publiceras. Den går att köra flera gånger,
-- och befintliga frågor och svar ändras inte. Den gamla versionen av appen fungerar som förut efteråt.
--
-- Facit för svaret får vara en text, eller en lista när flera svar godkänns: ["Game of Thrones", "GOT"].
-- Det första är huvudsvaret. Fritext och Segment klarar det redan.

-- 1. Städa ett facit: text eller lista, utan tomma svar, högst 1 + 10 svar på 200 tecken. Tomt blir "".
create or replace function facit_svar(f jsonb) returns jsonb
language sql immutable set search_path = public as $$
  select case when jsonb_typeof(f) = 'array' then
    (select case when count(*) > 1 then jsonb_agg(v order by i) else coalesce(jsonb_agg(v) -> 0, '""') end
       from (select left(trim(x), 200) v, i from jsonb_array_elements_text(f) with ordinality e(x, i) where trim(x) <> '' order by i limit 11) s)
    else to_jsonb(left(trim(coalesce(f #>> '{}', '')), 200)) end;
$$;

-- 2. Små ändringar i funktioner som redan finns. Resten av varje funktion är exakt som förut.
do $do$
declare x record; src text;
begin
  for x in select * from (values
    ('save_quiz(uuid, jsonb)', $a$trim(coalesce(fac ->> 0, '')) = '' then raise exception$a$, $b$facit_svar(fac -> 0) = '""' then raise exception$b$),
    ('save_quiz(uuid, jsonb)', $a$to_jsonb(left(trim(fac ->> 0), 200))$a$, $b$facit_svar(fac -> 0)$b$),
    ('save_quiz(uuid, jsonb)', $a$lbl2 := trim(coalesce(q -> 'facit' ->> 0, ''));$a$, $b$lbl2 := facit_svar(q -> 'facit' -> 0) #>> '{}';$b$),
    ('save_quiz(uuid, jsonb)', $a$jsonb_build_array(left(lbl2, 200))$a$, $b$jsonb_build_array(facit_svar(q -> 'facit' -> 0))$b$),
    -- Live-frågan: extrasvaren ligger i egna fält i utkastet, a0–a9
    ('live_save(uuid, jsonb)', $a$'o5', 'right')$a$, $b$'o5', 'right', 'a0', 'a1', 'a2', 'a3', 'a4', 'a5', 'a6', 'a7', 'a8', 'a9')$b$),
    ('live_build(jsonb)', $a$jsonb_build_array(trim(coalesce(p_data ->> 'facit', '')))$a$,
     $b$jsonb_build_array(facit_svar(jsonb_build_array(coalesce(p_data ->> 'facit', '')) ||
      (select jsonb_agg(coalesce(p_data ->> ('a' || i), '') order by i) from generate_series(0, 9) i)))$b$)
  ) v(fn, was, now_) loop
    src := pg_get_functiondef(x.fn::regprocedure);
    if position(x.was in src) = 0 then
      if position(x.now_ in src) > 0 then continue; end if;   -- redan ändrat
      raise exception 'Hittar inte rätt ställe i %: %', x.fn, x.was;
    end if;
    execute replace(src, x.was, x.now_);
  end loop;
end $do$;
-- 3. Behörigheter: hjälpfunktionen används bara inifrån databasen
revoke all on function facit_svar(jsonb) from public, anon, authenticated;
notify pgrst, 'reload schema';
