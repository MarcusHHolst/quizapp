-- Steg 35: färg på mapparna i mediebiblioteket. Båda värdarna ser samma färg.
-- Kör hela filen i Supabase SQL Editor. Den går att köra flera gånger, och inget som finns ändras eller tas bort.

alter table media_folders add column if not exists color text;   -- namnet på en färg i src/library.js, eller tomt

-- Som förut, men med färgen
create or replace function media_list() returns jsonb
language plpgsql security definer set search_path = public, storage as $$
begin
  if not is_host() then raise exception 'Bara värdarna ser biblioteket'; end if;
  perform media_sync();
  return jsonb_build_object(
    'used', coalesce((select sum((metadata ->> 'size')::bigint) from storage.objects where bucket_id = 'media'), 0),
    'folders', coalesce((select jsonb_agg(jsonb_build_object('id', f.id, 'parent', f.parent, 'name', f.name, 'color', f.color)) from media_folders f), '[]'::jsonb),
    'files', coalesce((
      select jsonb_agg(to_jsonb(m) - 'hash' || jsonb_build_object('uses', coalesce(u.uses, '[]'::jsonb)) order by m.created_at desc)
      from media m left join (
        select file, jsonb_agg(jsonb_build_object('quiz', quiz_id, 'title', title, 'nr', nr) order by title, nr) as uses
        from media_uses() group by file) u on u.file = regexp_replace(m.path, '^.*/', '')), '[]'::jsonb));
end $$;

create or replace function media_folder_color(p_id uuid, p_color text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not is_host() then raise exception 'Bara värdarna kan ändra mapparna'; end if;
  if p_color !~ '^[a-z]{1,12}$' then raise exception 'Okänd färg'; end if;
  update media_folders set color = p_color where id = p_id;
end $$;

revoke all on function media_list() from public;
grant execute on function media_list() to anon, authenticated;
revoke all on function media_folder_color(uuid, text) from public;
grant execute on function media_folder_color(uuid, text) to anon, authenticated;
