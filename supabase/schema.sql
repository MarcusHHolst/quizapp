-- Quizappen: databasschema (utkast, steg 2). Körs inte förrän steg 4.
-- Behörigheter (row level security) läggs till när vi kopplar ihop appen.

create table quizzes (
  id uuid primary key default gen_random_uuid(),
  title text not null,
  quiz_date date,
  join_code text unique not null,          -- koden i quizets QR-länk
  created_at timestamptz default now()
);

create table rounds (
  id uuid primary key default gen_random_uuid(),
  quiz_id uuid not null references quizzes on delete cascade,
  position int not null,
  title text not null,
  status text not null default 'draft' check (status in ('draft','open','closed')),
  unique (quiz_id, position)
);

create table questions (
  id uuid primary key default gen_random_uuid(),
  round_id uuid not null references rounds on delete cascade,
  position int not null,
  kind text not null check (kind in ('text','mc')),
  label text not null,
  fields text[] not null default '{}',      -- fritext: t.ex. {Låt,Artist}
  options text[] not null default '{}',     -- flerval: alternativen
  facit jsonb not null,                     -- fritext: ["Dancing Queen","ABBA"], flerval: "2012". Flera godkända svar i ett fält: ["Dancing Queen",["ABBA","Agnetha"]]
  unique (round_id, position)
);

create table teams (
  id uuid primary key default gen_random_uuid(),
  quiz_id uuid not null references quizzes on delete cascade,
  name text not null,
  join_code text unique not null,           -- lagets egen QR-kod
  created_at timestamptz default now(),
  unique (quiz_id, name)
);

create table members (
  id uuid primary key default gen_random_uuid(),
  team_id uuid not null references teams on delete cascade,
  name text not null,
  joined_at timestamptz not null default clock_timestamp(),  -- ordningen avgör kapten och styrman
  last_seen timestamptz not null default now()               -- aktiv = sedd senaste 30 s
);
-- Max 5 per lag kontrolleras när någon går med (läggs som funktion i steg 4).

create table answers (
  team_id uuid not null references teams on delete cascade,
  question_id uuid not null references questions on delete cascade,
  vals text[] not null default '{}',        -- det delade svarsfältet, ett värde per fält
  approved_by uuid[] not null default '{}', -- nollställs när någon ändrar svaret
  locked_at timestamptz,
  locked_reason text,                       -- 'alla godkände' eller 'veto'
  captain_pick text,                        -- flerval vid oavgjort
  updated_by uuid references members,
  updated_at timestamptz default now(),
  primary key (team_id, question_id)
);

create table votes (
  question_id uuid not null references questions on delete cascade,
  member_id uuid not null references members on delete cascade,
  team_id uuid not null references teams on delete cascade,
  choice text not null,
  voted_at timestamptz not null default clock_timestamp(),
  primary key (question_id, member_id)
);

create table grades (
  team_id uuid not null references teams on delete cascade,
  question_id uuid not null references questions on delete cascade,
  final jsonb,                              -- svaret som gällde när rundan stängdes
  suggested numeric(3,1) not null default 0,
  points numeric(3,1) not null default 0,   -- värdarnas beslut, halvpoäng tillåtna
  primary key (team_id, question_id)
);
