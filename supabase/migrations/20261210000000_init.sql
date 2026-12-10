-- Message in a Bottle: database schema.
--
-- Everyone is a Supabase Auth user: each browser starts with an anonymous
-- user, which can later be linked to Google. The browser never touches these
-- tables directly. Row level security is on with no policies, and table
-- access is revoked from the public roles, so the only way in is the `api`
-- Edge Function, which enforces the rules.
--
-- No IP addresses or coordinates are stored anywhere: only a city and
-- country, worked out by the host from the request and signed before it
-- reaches the database.

create table public.profiles (
  id                uuid primary key references auth.users (id) on delete cascade,
  city              text check (char_length(city) between 1 and 80),
  country           text check (char_length(country) between 1 and 80),
  hide_city         boolean not null default false,  -- show the country only
  place_seen        boolean not null default false,  -- has seen "Others may see you're in…"
  suggested_google  boolean not null default false,  -- has been offered Google once
  tz                text not null default 'UTC',
  created_at        timestamptz not null default now()
);

create table public.bottles (
  id          bigint generated always as identity primary key,
  author      uuid references auth.users (id) on delete set null,
  body        text not null check (char_length(body) between 1 and 2000),
  style       int not null,
  created_at  timestamptz not null default now(),
  local_day   date not null,
  status      text not null default 'sea' check (status in ('sea', 'held', 'kept', 'hidden')),
  holder      uuid references auth.users (id) on delete set null,
  held_until  timestamptz,
  kept_by     uuid references auth.users (id) on delete set null,
  kept_at     timestamptz
);
create index bottles_status on public.bottles (status);
create index bottles_author_day on public.bottles (author, local_day);
create index bottles_kept_by on public.bottles (kept_by);
create index bottles_holder on public.bottles (holder);

-- City and country are a snapshot of where the reader was at the time.
create table public.openings (
  id          bigint generated always as identity primary key,
  bottle_id   bigint not null references public.bottles (id) on delete cascade,
  user_id     uuid references auth.users (id) on delete set null,
  city        text,
  country     text,
  opened_at   timestamptz not null default now(),
  local_day   date not null
);
create index openings_bottle on public.openings (bottle_id);
create index openings_user_day on public.openings (user_id, local_day);

create table public.replies (
  id          bigint generated always as identity primary key,
  bottle_id   bigint not null references public.bottles (id) on delete cascade,
  user_id     uuid references auth.users (id) on delete set null,
  city        text,
  country     text,
  body        text not null check (char_length(body) between 1 and 2000),
  created_at  timestamptz not null default now(),
  hidden      boolean not null default false
);
create index replies_bottle on public.replies (bottle_id);
create index replies_user on public.replies (user_id);

create table public.reports (
  id           bigint generated always as identity primary key,
  target_type  text not null check (target_type in ('bottle', 'reply')),
  target_id    bigint not null,
  reporter     uuid not null references auth.users (id) on delete cascade,
  reason       text,
  created_at   timestamptz not null default now(),
  unique (target_type, target_id, reporter)
);
create index reports_reporter on public.reports (reporter, created_at);

-- A one-time ticket that lets a Google account take over this device's
-- anonymous shelf, when that Google account already had a shelf of its own.
create table public.merge_tickets (
  token_hash  text primary key,
  user_id     uuid not null references auth.users (id) on delete cascade,
  expires_at  timestamptz not null
);

-- Lock everything away from the public API roles.
alter table public.profiles      enable row level security;
alter table public.bottles       enable row level security;
alter table public.openings      enable row level security;
alter table public.replies       enable row level security;
alter table public.reports       enable row level security;
alter table public.merge_tickets enable row level security;

revoke all on public.profiles, public.bottles, public.openings, public.replies,
  public.reports, public.merge_tickets from anon, authenticated;
