-- 031: Styr Kör quiz från en surfplatta eller mobil.
-- Kör hela filen i Supabase SQL Editor. Den går att köra flera gånger. Inga svar, poäng eller frågor ändras.
--
-- Så funkar det: en inloggad värd skapar en engångskod i Kör quiz (QR eller 8 tecken, gäller 5 minuter).
-- Plattan som använder koden får styra just det quizet i 12 timmar, eller tills värdarna kopplar bort den.
-- En kopplad platta får köra kvällen (storbild, rundor, timer, spak, rättning, lag), men kan inte ändra
-- frågor eller presentationer, se andra quiz, ta bort quiz eller koppla fler plattor.
--
-- TÄNK PÅ i kommande filer: funktionerna i listan i del 5 ska använda can_control(...) och inte is_host(),
-- annars slutar de fungera från plattan.

-- 1. Koderna och de kopplade plattorna. Ingen kan läsa tabellerna direkt, bara via funktionerna nedan.
create table if not exists host_codes (
  code text primary key,
  quiz_id uuid not null references quizzes(id) on delete cascade,
  created_by uuid not null,
  expires_at timestamptz not null
);
create table if not exists host_devices (
  id uuid primary key default gen_random_uuid(),
  quiz_id uuid not null references quizzes(id) on delete cascade,
  user_id uuid not null,
  name text not null,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  unique (quiz_id, user_id)
);
create index if not exists host_devices_user on host_devices (user_id);
-- Hemligt kanalnamn per quiz, så att bara värdar och kopplade plattor kan styra ljudet på datorn
create table if not exists host_rooms (
  quiz_id uuid primary key references quizzes(id) on delete cascade,
  secret text not null
);
alter table host_codes enable row level security;
alter table host_devices enable row level security;
alter table host_rooms enable row level security;
revoke all on host_codes, host_devices, host_rooms from public, anon, authenticated;

-- 2. Får jag styra det här quizet? Värdarna alltid, en kopplad platta bara sitt quiz och bara ikväll.
create or replace function can_control(p_quiz uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select is_host() or exists (
    select 1 from host_devices d where d.quiz_id = p_quiz and d.user_id = auth.uid() and d.expires_at > now());
$$;

-- Frågorna en kopplad platta får se svar och poäng för (tomt för alla andra)
create or replace function device_questions() returns setof uuid
language plpgsql stable security definer set search_path = public as $$
begin
  if not exists (select 1 from host_devices d where d.user_id = auth.uid() and d.expires_at > now()) then return; end if;
  return query select q.id from questions q join rounds r on r.id = q.round_id
    join host_devices d on d.quiz_id = r.quiz_id
    where d.user_id = auth.uid() and d.expires_at > now();
end $$;

drop policy if exists "kopplad platta" on answers;
create policy "kopplad platta" on answers for select using (question_id in (select device_questions()));
drop policy if exists "kopplad platta" on votes;
create policy "kopplad platta" on votes for select using (question_id in (select device_questions()));
drop policy if exists "kopplad platta" on grades;
create policy "kopplad platta" on grades for select using (question_id in (select device_questions()));

-- 3. Skapa, avbryta och använda en kod
create or replace function create_host_code(p_quiz uuid) returns json
language plpgsql security definer set search_path = public as $$
declare abc constant text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; b bytea; c text := ''; e timestamptz := now() + interval '5 minutes';
begin
  if not is_host() then raise exception 'Bara värdarna kan koppla en platta'; end if;
  if not exists (select 1 from quizzes where id = p_quiz) then raise exception 'Quizet finns inte'; end if;
  delete from host_codes where expires_at <= now() or (quiz_id = p_quiz and created_by = auth.uid());
  b := sha256(convert_to(gen_random_uuid()::text || gen_random_uuid()::text, 'UTF8'));   -- slump från databasen
  for i in 0..7 loop c := c || substr(abc, get_byte(b, i) % 32 + 1, 1); end loop;
  insert into host_codes (code, quiz_id, created_by, expires_at) values (c, p_quiz, auth.uid(), e);
  return json_build_object('code', c, 'secs', 300);
end $$;

create or replace function cancel_host_code(p_quiz uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not is_host() then raise exception 'Bara värdarna kan koppla en platta'; end if;
  delete from host_codes where quiz_id = p_quiz and created_by = auth.uid();
end $$;

create or replace function claim_host_code(p_code text, p_name text) returns json
language plpgsql security definer set search_path = public as $$
declare c host_codes; z quizzes;
begin
  if auth.uid() is null then raise exception 'Ladda om sidan och försök igen'; end if;
  delete from host_codes where code = upper(regexp_replace(coalesce(p_code, ''), '[^A-Za-z0-9]', '', 'g')) returning * into c;
  if c.code is null or c.expires_at <= now() then raise exception 'Koden gäller inte längre. Visa en ny kod på datorn och försök igen.'; end if;
  insert into host_devices (quiz_id, user_id, name, expires_at)
    values (c.quiz_id, auth.uid(), left(coalesce(nullif(trim(p_name), ''), 'Platta'), 40), now() + interval '12 hours')
    on conflict (quiz_id, user_id) do update set name = excluded.name, expires_at = excluded.expires_at, created_at = now();
  delete from host_devices where expires_at <= now();
  update quizzes set display_rev = display_rev + 1 where id = c.quiz_id returning * into z;   -- datorn ser den direkt
  return json_build_object('quiz', z.join_code, 'title', z.title);
end $$;

-- 4. Vilka är kopplade, och koppla bort
create or replace function my_control(p_quiz_code text) returns json
language sql stable security definer set search_path = public as $$
  select json_build_object('id', d.id, 'name', d.name, 'until', d.expires_at)
  from host_devices d join quizzes z on z.id = d.quiz_id
  where z.join_code = p_quiz_code and d.user_id = auth.uid() and d.expires_at > now();
$$;

create or replace function host_remotes(p_quiz uuid) returns json
language plpgsql security definer set search_path = public as $$
declare s text;
begin
  if not can_control(p_quiz) then raise exception 'Plattan är bortkopplad'; end if;
  insert into host_rooms (quiz_id, secret) values (p_quiz, replace(gen_random_uuid()::text, '-', '')) on conflict do nothing;
  select secret into s from host_rooms where quiz_id = p_quiz;
  return json_build_object('room', s, 'list', coalesce((
    select json_agg(json_build_object('id', d.id, 'name', d.name, 'at', d.created_at) order by d.created_at)
    from host_devices d where d.quiz_id = p_quiz and d.expires_at > now()), '[]'));
end $$;

-- Värdarna kan koppla bort alla plattor. En platta kan bara koppla bort sig själv.
create or replace function drop_host_device(p_device uuid) returns void
language plpgsql security definer set search_path = public as $$
declare z uuid;
begin
  delete from host_devices where id = p_device and (is_host() or user_id = auth.uid()) returning quiz_id into z;
  if z is null then return; end if;
  update host_rooms set secret = replace(gen_random_uuid()::text, '-', '') where quiz_id = z;   -- den gamla plattan kan inte lyssna kvar
  update quizzes set display_rev = display_rev + 1 where id = z;
end $$;

-- 5. Funktionerna som kör kvällen släpper också in en kopplad platta, men bara för det egna quizet.
--    Resten av varje funktion är exakt som förut: bara kontrollen på första raden byts.
do $$
declare x record; src text; new text;
  by_round constant text := 'can_control((select r_.quiz_id from rounds r_ where r_.id = p_round))';
  by_q constant text := 'can_control((select r_.quiz_id from questions q_ join rounds r_ on r_.id = q_.round_id where q_.id = p_question))';
  by_team constant text := 'can_control((select t_.quiz_id from teams t_ where t_.id = p_team))';
begin
  for x in select * from (values
    ('set_display(uuid, jsonb)', 'can_control(p_quiz)'),
    ('get_presentation(uuid)', 'can_control(p_quiz)'),
    ('set_reactions(uuid, boolean)', 'can_control(p_quiz)'),
    ('set_test_mode(uuid, boolean)', 'can_control(p_quiz)'),
    ('reset_quiz(uuid, boolean)', 'can_control(p_quiz)'),
    ('set_round_status(uuid, text)', by_round),
    ('host_facit(uuid)', by_round),
    ('apply_suggestions(uuid, jsonb)', by_round),
    ('set_points(uuid, uuid, numeric)', by_q),
    ('set_marks(uuid, uuid, numeric, jsonb)', by_q),
    ('start_timer(uuid, integer)', by_q),
    ('timer_ctl(uuid, text)', by_q),
    ('buzz_release(uuid)', by_q),
    ('buzz_reset(uuid)', by_q),
    ('buzz_judge(uuid, uuid, text)', by_q),
    ('buzz_undo(uuid)', by_q),
    ('host_flag(uuid, text)', by_team),
    ('move_member(uuid, uuid)', by_team)
  ) v(fn, chk) loop
    src := pg_get_functiondef(x.fn::regprocedure);
    if position('can_control(' in src) > 0 then continue; end if;   -- redan bytt
    new := replace(src, 'not is_host()', 'not ' || x.chk);
    if new = src then raise exception 'Hittar inte värdkontrollen i %', x.fn; end if;
    execute new;
  end loop;
end $$;

-- 6. Behörigheter
do $$
declare f text;
begin
  foreach f in array array['can_control(uuid)', 'device_questions()', 'create_host_code(uuid)', 'cancel_host_code(uuid)',
                           'claim_host_code(text, text)', 'my_control(text)', 'host_remotes(uuid)', 'drop_host_device(uuid)'] loop
    execute format('revoke all on function %s from public', f);
    execute format('grant execute on function %s to anon, authenticated', f);
  end loop;
end $$;
