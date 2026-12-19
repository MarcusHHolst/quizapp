-- Steg 17: redigera tillsammans. I stället för att spara hela presentationen skickas bara det
-- som ändrats, slajd för slajd, och databasen lägger ihop det. Då kan två värdar jobba samtidigt
-- utan att skriva över varandra. Samma regler finns i appen (src/deckops.js).
--   { op: 'slide', slide, after }  lägg in eller ersätt en slajd
--   { op: 'del', id }              ta bort en slajd
--   { op: 'order', ids }           ny ordning
--   { op: 'meta', meta }           allt utom slajdarna
-- Kör hela filen i Supabase SQL Editor. Den går att köra flera gånger.

alter table presentations add column if not exists rev bigint not null default 0;

create or replace function patch_presentation(p_quiz uuid, p_ops jsonb) returns bigint
language plpgsql security definer set search_path = public as $$
declare dk jsonb; sl jsonb; o jsonb; idx int; r bigint;
begin
  if not is_host() then raise exception 'Bara värdarna kan ändra presentationen'; end if;
  if jsonb_typeof(p_ops) <> 'array' then raise exception 'Fel format på ändringarna'; end if;
  insert into presentations (quiz_id, deck) values (p_quiz, '{"slides":[]}') on conflict (quiz_id) do nothing;
  -- Lås raden så två värdar som sparar samtidigt hamnar i tur och ordning
  select deck into dk from presentations where quiz_id = p_quiz for update;
  dk := coalesce(dk, '{}'::jsonb);
  sl := coalesce(dk -> 'slides', '[]'::jsonb);

  for o in select value from jsonb_array_elements(p_ops) loop
    if o ->> 'op' = 'slide' and o -> 'slide' ->> 'id' is not null then
      select e.i - 1 into idx from jsonb_array_elements(sl) with ordinality e(s, i) where e.s ->> 'id' = o -> 'slide' ->> 'id' limit 1;
      if idx is not null then
        sl := jsonb_set(sl, array[idx::text], o -> 'slide');
      else
        if o ->> 'after' is null then idx := 0;
        else
          select e.i into idx from jsonb_array_elements(sl) with ordinality e(s, i) where e.s ->> 'id' = o ->> 'after' limit 1;
          idx := coalesce(idx, jsonb_array_length(sl));
        end if;
        if idx >= jsonb_array_length(sl) then sl := sl || jsonb_build_array(o -> 'slide');
        else sl := jsonb_insert(sl, array[idx::text], o -> 'slide'); end if;
      end if;
    elsif o ->> 'op' = 'del' then
      sl := coalesce((select jsonb_agg(e.s order by e.i) from jsonb_array_elements(sl) with ordinality e(s, i) where e.s ->> 'id' is distinct from o ->> 'id'), '[]'::jsonb);
    elsif o ->> 'op' = 'order' and jsonb_typeof(o -> 'ids') = 'array' then
      sl := coalesce((select jsonb_agg(e.s order by coalesce(p.pos, 1000000 + e.i))
        from jsonb_array_elements(sl) with ordinality e(s, i)
        left join jsonb_array_elements_text(o -> 'ids') with ordinality p(id, pos) on p.id = e.s ->> 'id'), '[]'::jsonb);
    elsif o ->> 'op' = 'meta' and jsonb_typeof(o -> 'meta') = 'object' then
      dk := (o -> 'meta') - 'slides';
    end if;
  end loop;

  dk := jsonb_set(dk, '{slides}', sl);
  if length(dk::text) > 2000000 then raise exception 'Presentationen är för stor'; end if;
  update presentations set deck = dk, rev = rev + 1, updated_at = now() where quiz_id = p_quiz returning rev into r;
  -- Visas en bild på storbilden just nu syns ändringen direkt
  update quizzes set display_rev = display_rev + 1 where id = p_quiz and display ->> 'mode' = 'slide';
  return r;
end $$;

do $$ begin
  execute 'revoke all on function patch_presentation(uuid, jsonb) from public';
  execute 'grant execute on function patch_presentation(uuid, jsonb) to anon, authenticated';
end $$;
