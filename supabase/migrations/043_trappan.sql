-- 043: Trappan. Ledtrådarna kommer en i taget och poängen faller för varje steg (5, 4, 3, 2, 1).
-- Kör hela filen i Supabase SQL Editor. Den går att köra flera gånger.
--
-- Laget väljer själv när det låser, och poängen beror på vilken ledtråd som visades just då.
-- Fel svar ger alltid noll, aldrig minus. Tre lägen per fråga, i layout {"trap": {n, mode}}:
--   text = ledtrådar i text, img = en bild som blir skarpare, snd = en låt som spelas längre för varje steg.
-- Facit = [rätt svar, ledtråd 1, ledtråd 2, ...]. En ledtråd är {"t": text}, {"i": bild} eller {"s": sekunder}.
-- Ledtrådarna ligger alltså bland facit, som lagen inte kan läsa. De lämnas ut en och en av trap_info.

-- 1. Vilken ledtråd som visas, och på vilken ledtråd varje lag låste
create table if not exists trap_state (
  question_id uuid primary key references questions on delete cascade,
  quiz_id uuid not null references quizzes on delete cascade,
  step int not null default 0,         -- 0 = ingen ledtråd än
  rev int not null default 0           -- ökar vid varje ändring, så att alla skärmar hämtar om
);
create table if not exists trap_locks (
  question_id uuid not null references questions on delete cascade,
  team_id uuid not null references teams on delete cascade,
  quiz_id uuid not null references quizzes on delete cascade,
  step int not null,
  primary key (question_id, team_id)
);
create index if not exists trap_state_quiz on trap_state (quiz_id);
create index if not exists trap_locks_quiz on trap_locks (quiz_id);
alter table answers add column if not exists trap_step int;   -- ledtråden som visades när svaret låstes

-- Alla får se hur långt trappan har kommit och vilka lag som har låst (det visas på storbilden), men inte svaren.
-- Ändringar går bara via funktionerna nedan.
alter table trap_state enable row level security;
alter table trap_locks enable row level security;
revoke all on trap_state, trap_locks from anon, authenticated;
grant select on trap_state, trap_locks to anon, authenticated;
drop policy if exists "alla kan läsa" on trap_state;
create policy "alla kan läsa" on trap_state for select using (true);
drop policy if exists "alla kan läsa" on trap_locks;
create policy "alla kan läsa" on trap_locks for select using (true);
do $$
declare t text;
begin
  foreach t in array array['trap_state', 'trap_locks'] loop
    begin
      execute format('alter publication supabase_realtime add table %I', t);
    exception when duplicate_object or undefined_object then null;
    end;
  end loop;
end $$;

-- 2. När ett svar låses skrivs det ner på vilken ledtråd det hände, oavsett hur det låstes (alla godkände, veto eller tiden)
create or replace function trap_stamp() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.locked_at is null then new.trap_step := null;
  elsif new.trap_step is null then
    -- Redan ifyllt = laget eller quizet hämtades tillbaka ur papperskorgen
    select greatest(coalesce(ts.step, 0), 1) into new.trap_step
      from questions qu left join trap_state ts on ts.question_id = qu.id
      where qu.id = new.question_id and coalesce(qu.layout ? 'trap', false);
  end if;
  return new;
end $$;
drop trigger if exists trap_stamp on answers;
create trigger trap_stamp before insert or update on answers for each row execute function trap_stamp();

create or replace function trap_flag() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'DELETE' then
    if old.trap_step is not null then delete from trap_locks where question_id = old.question_id and team_id = old.team_id; end if;
    return null;
  end if;
  if tg_op = 'UPDATE' and new.trap_step is not distinct from old.trap_step then return null; end if;
  if new.trap_step is null then
    delete from trap_locks where question_id = new.question_id and team_id = new.team_id;
  elsif exists (select 1 from unnest(new.vals) v where trim(v) <> '') then
    insert into trap_locks (question_id, team_id, quiz_id, step)
      select new.question_id, new.team_id, tm.quiz_id, new.trap_step from teams tm where tm.id = new.team_id
      on conflict (question_id, team_id) do update set step = excluded.step;
  end if;
  return null;
end $$;
drop trigger if exists trap_flag on answers;
create trigger trap_flag after insert or update or delete on answers for each row execute function trap_flag();

-- 3. Värdarna visar nästa ledtråd (eller backar en). p_from = steget värden såg när hen tryckte.
--    Trycker båda värdarna samtidigt räknas bara det första trycket, så att ingen ledtråd hoppas över.
create or replace function trap_step(p_question uuid, p_from int, p_to int) returns int
language plpgsql security definer set search_path = public as $$
declare qq questions; rr rounds; cur int;
begin
  select * into qq from questions where id = p_question;
  select * into rr from rounds where id = qq.round_id;
  if not can_control(rr.quiz_id) then raise exception 'Bara värdarna visar ledtrådar'; end if;
  if not coalesce(qq.layout ? 'trap', false) then raise exception 'Det är ingen trappa'; end if;
  if rr.status <> 'open' then raise exception 'Öppna frågan först'; end if;
  if abs(p_to - p_from) <> 1 or p_to not between 0 and (qq.layout -> 'trap' ->> 'n')::int then raise exception 'Den ledtråden finns inte'; end if;
  insert into trap_state (question_id, quiz_id) values (p_question, rr.quiz_id) on conflict do nothing;
  select step into cur from trap_state where question_id = p_question for update;
  if cur <> p_from then return cur; end if;
  update trap_state set step = p_to, rev = rev + 1 where question_id = p_question;
  return p_to;
end $$;

-- 4. Ledtrådarna som har visats. De andra lämnas inte ut, inte ens till den som frågar databasen direkt.
create or replace function trap_info(p_quiz uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object('question_id', q.id, 'step', coalesce(ts.step, 0), 'clues', (
      select coalesce(jsonb_agg(e.c order by e.i), '[]') from jsonb_array_elements(q.facit) with ordinality e(c, i)
      where e.i > 1 and (q.revealed_at is not null or e.i <= coalesce(ts.step, 0) + 1)))), '[]')
  from questions q join rounds r on r.id = q.round_id left join trap_state ts on ts.question_id = q.id
  where r.quiz_id = p_quiz and r.status <> 'draft' and q.layout ? 'trap'
$$;

-- 5. Är ledtråden rätt ifylld?
create or replace function trap_clue_ok(p_mode text, c jsonb) returns boolean
language sql immutable set search_path = public as $$
  select coalesce(case p_mode
    when 'text' then trim(c ->> 't') <> '' and length(c ->> 't') <= 300
    when 'img' then c ->> 'i' ~ '^https://[^\s"''()<>\\]+$' or (length(c ->> 'i') < 60000 and c ->> 'i' ~ '^data:image/(webp|jpeg|png);base64,[A-Za-z0-9+/=]+$')
    when 'snd' then jsonb_typeof(c -> 's') = 'number' and (c ->> 's')::numeric between 0.2 and 600
    end, false)
$$;

-- 6. Tillägg i funktioner som redan finns. Bara det nya byts ut, resten är orört.
do $patch$
declare x record; src text;
begin
  for x in select * from (values
    -- Spara quiz: ny gren för Trappan
    ('save_quiz(uuid,jsonb)', 'trap_clue_ok',
     $a$      elsif q ->> 'kind' = 'text' and jsonb_typeof(q -> 'layout' -> 'buzz') = 'object' then$a$,
     $b$      elsif q ->> 'kind' = 'text' and jsonb_typeof(q -> 'layout' -> 'trap') = 'object' then
        -- Trappan: ledtrådarna ligger efter svaret i facit och lämnas ut en i taget av trap_info
        s := q -> 'layout' -> 'trap'; fac := q -> 'facit'; nr := coalesce((s ->> 'n')::int, 0);
        if coalesce(s ->> 'mode', '') not in ('text', 'img', 'snd') then raise exception 'Runda %, fråga %: välj text, bild eller låt', rp, qp; end if;
        if nr not between 2 and 6 then raise exception 'Runda %, fråga %: trappan ska ha 2–6 ledtrådar', rp, qp; end if;
        if jsonb_typeof(fac) is distinct from 'array' or trim(coalesce(fac ->> 0, '')) = '' then raise exception 'Runda %, fråga %: skriv rätt svar', rp, qp; end if;
        if jsonb_array_length(fac) <> nr + 1 or exists (select 1 from jsonb_array_elements(fac) with ordinality e(c, i) where e.i > 1 and not trap_clue_ok(s ->> 'mode', e.c)) then
          raise exception 'Runda %, fråga %: någon ledtråd saknas', rp, qp;
        end if;
        insert into questions (round_id, position, kind, label, fields, options, facit, layout)
          values (rid, qp, 'text', lbl, '{Svar}', '{}', jsonb_set(fac, '{0}', to_jsonb(left(trim(fac ->> 0), 200))),
            jsonb_build_object('trap', jsonb_build_object('n', nr, 'mode', s ->> 'mode')));
      elsif q ->> 'kind' = 'text' and jsonb_typeof(q -> 'layout' -> 'buzz') = 'object' then$b$),
    -- Ingen kan svara innan första ledtråden har visats
    ('play_ctx(uuid)', 'trap_state',
     $a$  me := me_for(p_question);$a$,
     $b$  if coalesce(qq.layout ? 'trap', false) and coalesce((select ts.step from trap_state ts where ts.question_id = qq.id), 0) = 0 then
    raise exception 'Första ledtråden har inte visats än';
  end if;
  me := me_for(p_question);$b$),
    -- Den som låste får inte ångra när en ny ledtråd har visats
    ('undo_veto(uuid)', 'trap_state',
     $a$  update answers set locked_at = null, locked_reason = null$a$,
     $b$  if exists (select 1 from trap_state ts join answers an on an.question_id = ts.question_id and an.team_id = me.team_id
             where ts.question_id = p_question and an.trap_step < ts.step) then
    raise exception 'En ny ledtråd har visats, så svaret ligger fast';
  end if;
  update answers set locked_at = null, locked_reason = null$b$),
    -- Svaret sparas tillsammans med ledtråden det låstes på. Olåst när frågan stängs = den sista som visades.
    ('finalize_round(uuid)', 'trap_state',
     $a$          fin := to_jsonb(a.vals);
        end if;
      elsif mc_multi$a$,
     $b$          fin := to_jsonb(a.vals);
          if coalesce(q.layout ? 'trap', false) then
            fin := to_jsonb(array[a.vals[1], greatest(coalesce(a.trap_step, (select ts.step from trap_state ts where ts.question_id = q.id), 1), 1)::text]);
          end if;
        end if;
      elsif mc_multi$b$),
    ('max_points(uuid)', $a$'trap'$a$,
     $a$              when mc_multi(q.layout)$a$,
     $b$              when coalesce(q.layout ? 'trap', false) then (q.layout -> 'trap' ->> 'n')::numeric
              when mc_multi(q.layout)$b$),
    ('reset_quiz(uuid,boolean)', 'trap_state',
     $a$  update rounds set status = 'draft' where quiz_id = p_quiz;$a$,
     $b$  delete from trap_locks where quiz_id = p_quiz;
  update trap_state set step = 0, rev = rev + 1 where quiz_id = p_quiz;
  update rounds set status = 'draft' where quiz_id = p_quiz;$b$),
    -- Papperskorgen tar med steget. Lagens flaggor på trappan byggs upp igen av svaren.
    ('quiz_parts()', 'trap_state',
     $a$    (15, 'live_state',     'x.quiz_id = $1')$a$,
     $b$    (15, 'live_state',     'x.quiz_id = $1'),
    (16, 'trap_state',     'x.quiz_id = $1')$b$),
    -- Bilden i en trappa räknas som använd i biblioteket
    ('media_uses()', 'q.facit',
     $a$regexp_matches(coalesce(q.layout::text, ''), $a$,
     $b$regexp_matches(coalesce(q.layout::text, '') || case when q.layout ? 'trap' then q.facit::text else '' end, $b$)
  ) v(fn, done, a, b) loop
    src := pg_get_functiondef(x.fn::regprocedure);
    if position(x.done in src) > 0 then continue; end if;       -- redan gjort
    if position(x.a in src) = 0 then raise exception 'Hittar inte rätt ställe i %', x.fn; end if;
    execute replace(src, x.a, x.b);
  end loop;
end $patch$;

-- 7. Behörigheter
do $$
declare f text;
begin
  foreach f in array array['trap_step(uuid,int,int)', 'trap_info(uuid)'] loop
    execute format('revoke all on function %s from public', f);
    execute format('grant execute on function %s to anon, authenticated', f);
  end loop;
end $$;
revoke all on function trap_stamp() from public, anon, authenticated;
revoke all on function trap_flag() from public, anon, authenticated;
revoke all on function trap_clue_ok(text, jsonb) from public, anon, authenticated;
notify pgrst, 'reload schema';
