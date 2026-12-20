-- Muse job inbox. z8l drops a thread id and a prompt here. Muse polls the watch URL,
-- then reads and acks jobs with the inbox key. Mail bodies never leave the Mac.

create table public.muse_inboxes (
  id uuid primary key default gen_random_uuid(),
  google_sub text not null unique check (google_sub ~ '^[0-9A-Za-z_-]{1,255}$'),
  email text not null check (char_length(email) between 3 and 320),
  key_hash text not null check (key_hash ~ '^[0-9a-f]{64}$'),
  watch_hash text not null unique check (watch_hash ~ '^[0-9a-f]{64}$'),
  created_at timestamptz not null default now(),
  rotated_at timestamptz not null default now()
);

create table public.muse_jobs (
  seq bigserial primary key,
  id uuid not null unique default gen_random_uuid(),
  inbox_id uuid not null references public.muse_inboxes (id) on delete cascade,
  thread_id text not null default '' check (char_length(thread_id) <= 128),
  prompt text not null check (char_length(prompt) between 1 and 8000),
  is_test boolean not null default false,
  created_at timestamptz not null default now(),
  acked_at timestamptz
);

create index muse_jobs_pending on public.muse_jobs (inbox_id, seq) where acked_at is null;

alter table public.muse_inboxes enable row level security;
alter table public.muse_jobs enable row level security;
revoke all on table public.muse_inboxes from public, anon, authenticated;
revoke all on table public.muse_jobs from public, anon, authenticated;
grant all on table public.muse_inboxes to service_role;
grant all on table public.muse_jobs to service_role;
grant usage, select on sequence public.muse_jobs_seq_seq to service_role;
