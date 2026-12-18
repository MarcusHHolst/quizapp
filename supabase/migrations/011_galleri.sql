-- Steg 13: miniatyrerna i "Mina quiz". Tabellen med presentationer är stängd för direkt läsning,
-- så galleriet hämtar första slajden (utan facit) via en funktion som bara värdarna kan anropa.
-- Kör hela filen i Supabase SQL Editor. Den går att köra flera gånger.

create or replace function quiz_gallery() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not is_host() then raise exception 'Bara värdarna ser galleriet'; end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'quiz_id', p.quiz_id,
      'first', (p.deck -> 'slides' -> 0) - 'q',
      'slides', jsonb_array_length(coalesce(p.deck -> 'slides', '[]')),
      'questions', (select count(*) from jsonb_array_elements(coalesce(p.deck -> 'slides', '[]')) s where s ->> 'kind' = 'question')))
    from presentations p), '[]'::jsonb);
end $$;

do $$ begin
  execute 'revoke all on function quiz_gallery() from public';
  execute 'grant execute on function quiz_gallery() to anon, authenticated';
end $$;
