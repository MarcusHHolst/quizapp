-- 019: Reglage, laget gissar ett tal (t.ex. ett årtal) på ett reglage.
-- Var och en kan lägga ett eget förslag (en färgad markör) och flytta det fritt tills hen låser det.
-- Bara låsta förslag går att rösta på. Majoritet av de aktiva låser lagets svar, kaptenen kan alltid välja
-- (vid oavgjort eller som veto). Stängs rundan utan låst svar gäller kaptenens förslag, annars det med flest röster.
-- Frågan sparas som fritext med layout {"slider": {min, max, step, unit}} och facit [värde, ± full poäng, ± halv poäng].
-- Tabellen proposals är byggd för att också fungera för "Fäst svar" (två tal: x och y) längre fram.

create table if not exists proposals (
  question_id uuid not null references questions on delete cascade,
  member_id uuid not null references members on delete cascade,
  team_id uuid not null references teams on delete cascade,
  vals numeric[] not null,
  locked_at timestamptz,
  created_at timestamptz not null default clock_timestamp(),
  primary key (question_id, member_id)
);
alter table proposals enable row level security;
drop policy if exists "eget lag eller värd" on proposals;
create policy "eget lag eller värd" on proposals for select
  using (is_host() or team_id in (select team_id from members where user_id = auth.uid()));
grant select on proposals to anon, authenticated;
alter table proposals replica identity full;
do $$ begin
  alter publication supabase_realtime add table proposals;
exception when duplicate_object or undefined_object then null;
end $$;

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

-- Är frågan ett reglage? Ger reglagets inställningar, annars null
create or replace function slider_of(p_question uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select layout -> 'slider' from questions where id = p_question and kind = 'text';
$$;

-- Lås lagets svar till ett förslag
create or replace function lock_to_proposal(p_team uuid, p_question uuid, p_owner uuid, p_reason text) returns void
language plpgsql security definer set search_path = public as $$
declare v numeric[];
begin
  select vals into v from proposals where question_id = p_question and member_id = p_owner and locked_at is not null;
  if v is null then raise exception 'Förslaget finns inte eller är inte låst'; end if;
  insert into answers (team_id, question_id, vals) values (p_team, p_question, '{}') on conflict do nothing;
  update answers set vals = array(select x::text from unnest(v) x), locked_at = now(), locked_reason = p_reason,
      updated_by = p_owner, updated_at = now()
    where team_id = p_team and question_id = p_question and locked_at is null;
end $$;

-- Har något låst förslag fått röster från mer än hälften av de aktiva? Då låses lagets svar.
create or replace function check_proposals(p_team uuid, p_question uuid) returns void
language plpgsql security definer set search_path = public as $$
declare act int; best record;
begin
  if exists (select 1 from answers where team_id = p_team and question_id = p_question and locked_at is not null) then return; end if;
  select count(*) into act from members where team_id = p_team and last_seen > now() - interval '40 seconds';
  select p.member_id, count(*) n into best
    from votes v join proposals p on p.question_id = v.question_id and p.member_id::text = v.choice and p.locked_at is not null
    join members m on m.id = v.member_id and m.last_seen > now() - interval '40 seconds'
    where v.question_id = p_question and v.team_id = p_team
    group by p.member_id order by n desc limit 1;
  if best.member_id is not null and best.n * 2 > act then
    perform lock_to_proposal(p_team, p_question, best.member_id, 'majoritet');
  end if;
end $$;

-- Lås fritextsvar där alla aktiva har godkänt, och reglage där ett förslag har majoritet
-- (körs också från heartbeat, så att det räcker med färre röster när någon har gått)
create or replace function check_locks(p_team uuid) returns void
language plpgsql security definer set search_path = public as $$
declare q record;
begin
  update answers a set locked_at = now(), locked_reason = 'alla godkände'
  from questions q join rounds r on r.id = q.round_id
  where a.question_id = q.id and a.team_id = p_team and r.status = 'open' and q.kind = 'text'
    and not coalesce(q.layout ? 'slider', false)
    and a.locked_at is null
    and exists (select 1 from unnest(a.vals) v where trim(v) <> '')
    and (select array_agg(id) from members where team_id = p_team and last_seen > now() - interval '40 seconds') <@ a.approved_by;
  for q in select distinct p.question_id from proposals p join questions qq on qq.id = p.question_id join rounds r on r.id = qq.round_id
           where p.team_id = p_team and r.status = 'open' and p.locked_at is not null loop
    perform check_proposals(p_team, q.question_id);
  end loop;
end $$;

-- Lägg eller flytta mitt förslag (bara så länge det inte är låst)
create or replace function propose(p_question uuid, p_vals numeric[]) returns void
language plpgsql security definer set search_path = public as $$
declare me members; s jsonb; v numeric; p proposals;
begin
  me := play_ctx(p_question);
  s := slider_of(p_question);
  if s is null then raise exception 'Fel frågetyp'; end if;
  if exists (select 1 from answers where team_id = me.team_id and question_id = p_question and locked_at is not null) then
    raise exception 'Lagets svar är redan låst';
  end if;
  if cardinality(p_vals) <> 1 then raise exception 'Fel antal värden'; end if;
  v := greatest((s ->> 'min')::numeric, least((s ->> 'max')::numeric, p_vals[1]));
  select * into p from proposals where question_id = p_question and member_id = me.id;
  if p.locked_at is not null then raise exception 'Ditt förslag är låst. Ta bort det om du vill lägga ett nytt.'; end if;
  insert into proposals (question_id, member_id, team_id, vals) values (p_question, me.id, me.team_id, array[v])
    on conflict (question_id, member_id) do update set vals = excluded.vals;
end $$;

-- Lås mitt förslag så att laget kan rösta på det. Jag röstar själv på det.
create or replace function lock_proposal(p_question uuid) returns void
language plpgsql security definer set search_path = public as $$
declare me members;
begin
  me := play_ctx(p_question);
  update proposals set locked_at = now() where question_id = p_question and member_id = me.id and locked_at is null;
  if not found then raise exception 'Du har inget olåst förslag'; end if;
  insert into votes (question_id, member_id, team_id, choice) values (p_question, me.id, me.team_id, me.id::text)
    on conflict (question_id, member_id) do update set choice = excluded.choice, voted_at = clock_timestamp();
  perform check_proposals(me.team_id, p_question);
end $$;

-- Ta bort mitt förslag. Rösterna på det försvinner också.
create or replace function remove_proposal(p_question uuid) returns void
language plpgsql security definer set search_path = public as $$
declare me members;
begin
  me := play_ctx(p_question);
  if exists (select 1 from answers where team_id = me.team_id and question_id = p_question and locked_at is not null) then
    raise exception 'Lagets svar är redan låst';
  end if;
  delete from proposals where question_id = p_question and member_id = me.id;
  delete from votes where question_id = p_question and team_id = me.team_id and choice = me.id::text;
end $$;

-- Rösta på ett låst förslag
create or replace function vote_proposal(p_question uuid, p_owner uuid) returns void
language plpgsql security definer set search_path = public as $$
declare me members;
begin
  me := play_ctx(p_question);
  if exists (select 1 from answers where team_id = me.team_id and question_id = p_question and locked_at is not null) then
    raise exception 'Lagets svar är redan låst';
  end if;
  if not exists (select 1 from proposals where question_id = p_question and member_id = p_owner and team_id = me.team_id and locked_at is not null) then
    raise exception 'Förslaget finns inte eller är inte låst';
  end if;
  insert into votes (question_id, member_id, team_id, choice) values (p_question, me.id, me.team_id, p_owner::text)
    on conflict (question_id, member_id) do update set choice = excluded.choice, voted_at = clock_timestamp();
  perform check_proposals(me.team_id, p_question);
end $$;

-- Kaptenen väljer ett låst förslag (vid oavgjort, eller som veto)
create or replace function pick_proposal(p_question uuid, p_owner uuid) returns void
language plpgsql security definer set search_path = public as $$
declare me members;
begin
  me := play_ctx(p_question);
  if me.id <> captain_of(me.team_id) then raise exception 'Bara kaptenen kan välja'; end if;
  if exists (select 1 from answers where team_id = me.team_id and question_id = p_question and locked_at is not null) then
    raise exception 'Lagets svar är redan låst';
  end if;
  perform lock_to_proposal(me.team_id, p_question, p_owner, 'kaptenen ' || me.name || ' valde');
end $$;

-- Fritext och ordning: reglage skrivs bara via förslagen
create or replace function set_answer_field(p_question uuid, p_index int, p_value text)
returns void language plpgsql security definer set search_path = public as $$
declare me members; q questions; a answers;
begin
  me := play_ctx(p_question);
  select * into q from questions where id = p_question;
  if q.kind <> 'text' or coalesce(q.layout ? 'slider', false) then raise exception 'Fel frågetyp'; end if;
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

-- Räkna ut lagets slutliga svar när en runda stängs. Nytt: reglage utan låst svar.
create or replace function finalize_round(p_round uuid) returns void
language plpgsql security definer set search_path = public as $$
declare t record; q record; a answers; fin jsonb; tied text[]; pv numeric[];
begin
  for t in select tm.id from teams tm join rounds r on r.quiz_id = tm.quiz_id where r.id = p_round loop
    for q in select * from questions where round_id = p_round loop
      select * into a from answers where team_id = t.id and question_id = q.id;
      fin := null;
      if q.kind = 'text' and coalesce(q.layout ? 'slider', false) then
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

-- Nollställ: ta också bort förslagen
create or replace function reset_quiz(p_quiz uuid, p_teams boolean) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not is_host() then raise exception 'Bara värdarna kan nollställa'; end if;
  delete from answers where question_id in (select q.id from questions q join rounds r on r.id = q.round_id where r.quiz_id = p_quiz);
  delete from votes   where question_id in (select q.id from questions q join rounds r on r.id = q.round_id where r.quiz_id = p_quiz);
  delete from proposals where question_id in (select q.id from questions q join rounds r on r.id = q.round_id where r.quiz_id = p_quiz);
  delete from grades  where question_id in (select q.id from questions q join rounds r on r.id = q.round_id where r.quiz_id = p_quiz);
  update rounds set status = 'draft' where quiz_id = p_quiz;
  update questions set revealed_at = null where round_id in (select id from rounds where quiz_id = p_quiz);
  if p_teams then delete from teams where quiz_id = p_quiz; end if;
  update quizzes set display = '{"mode":"lobby"}', display_rev = display_rev + 1 where id = p_quiz;
end $$;

do $$
declare f text;
begin
  foreach f in array array['save_quiz(uuid, jsonb)', 'propose(uuid, numeric[])', 'lock_proposal(uuid)', 'remove_proposal(uuid)',
    'vote_proposal(uuid, uuid)', 'pick_proposal(uuid, uuid)', 'set_answer_field(uuid, int, text)', 'reset_quiz(uuid, boolean)'] loop
    execute format('revoke all on function %s from public', f);
    execute format('grant execute on function %s to anon, authenticated', f);
  end loop;
  foreach f in array array['slider_of(uuid)', 'lock_to_proposal(uuid, uuid, uuid, text)', 'check_proposals(uuid, uuid)', 'check_locks(uuid)', 'finalize_round(uuid)'] loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
  end loop;
end $$;
