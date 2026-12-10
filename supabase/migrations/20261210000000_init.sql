-- Message in a Bottle: database schema.
--
-- The browser never touches these tables directly. Row level security is on
-- with no policies, and table access is revoked from the public roles, so
-- the only way in is the `api` Edge Function, which enforces the rules.

create table public.profiles (
  id              uuid primary key references auth.users (id) on delete cascade,
  city            text not null check (char_length(city) between 1 and 60),
  country         text not null check (char_length(country) between 1 and 60),
  tz              text not null default 'UTC',
  -- a bottle a guest asked to keep before confirming their email
  pending_bottle  bigint,
  pending_guest   text,
  created_at      timestamptz not null default now()
);

create table public.bottles (
  id              bigint generated always as identity primary key,
  author_user     uuid references auth.users (id) on delete set null,
  author_guest    text,
  body            text not null check (char_length(body) between 1 and 2000),
  style           int not null,
  created_at      timestamptz not null default now(),
  local_day       date not null,
  status          text not null default 'sea' check (status in ('sea', 'held', 'kept', 'hidden')),
  holder_user     uuid,
  holder_guest    text,
  held_until      timestamptz,
  kept_by         uuid references auth.users (id) on delete set null,
  kept_at         timestamptz
);
create index bottles_status on public.bottles (status);
create index bottles_author_user on public.bottles (author_user);
create index bottles_author_guest on public.bottles (author_guest, local_day);
create index bottles_kept_by on public.bottles (kept_by);

create table public.openings (
  id          bigint generated always as identity primary key,
  bottle_id   bigint not null references public.bottles (id) on delete cascade,
  user_id     uuid references auth.users (id) on delete set null,
  guest       text not null,
  city        text,
  country     text,
  opened_at   timestamptz not null default now(),
  local_day   date not null
);
create index openings_bottle on public.openings (bottle_id);
create index openings_user_day on public.openings (user_id, local_day);
create index openings_guest_day on public.openings (guest, local_day);

create table public.replies (
  id          bigint generated always as identity primary key,
  bottle_id   bigint not null references public.bottles (id) on delete cascade,
  user_id     uuid references auth.users (id) on delete set null,
  guest       text not null,
  city        text,
  country     text,
  body        text not null check (char_length(body) between 1 and 2000),
  created_at  timestamptz not null default now(),
  hidden      boolean not null default false
);
create index replies_bottle on public.replies (bottle_id);

create table public.reports (
  id           bigint generated always as identity primary key,
  target_type  text not null check (target_type in ('bottle', 'reply')),
  target_id    bigint not null,
  reporter     text not null,
  reason       text,
  created_at   timestamptz not null default now(),
  unique (target_type, target_id, reporter)
);

create table public.rate_events (
  ip    text not null,
  kind  text not null,
  at    timestamptz not null default now()
);
create index rate_events_lookup on public.rate_events (ip, kind, at);

-- Lock everything away from the public API roles.
alter table public.profiles    enable row level security;
alter table public.bottles     enable row level security;
alter table public.openings    enable row level security;
alter table public.replies     enable row level security;
alter table public.reports     enable row level security;
alter table public.rate_events enable row level security;

revoke all on public.profiles, public.bottles, public.openings, public.replies,
  public.reports, public.rate_events from anon, authenticated;
