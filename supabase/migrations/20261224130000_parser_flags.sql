-- Opt-in parser flags from the desktop app (right-click a message › Flag parsing
-- issue…). The app inserts one row per flag as the signed-in user via PostgREST:
--   POST {SUPABASE_URL}/rest/v1/parser_flags   (apikey + Authorization: Bearer <spaces-session JWT>)
-- RLS keeps each user on their own rows. A nightly job reads `status = 'new'`
-- rows to improve HTML / quote / signature / layout parsing.
-- Column checks cap row size so a client holding the anon key cannot insert
-- unbounded HTML.

create table if not exists public.parser_flags (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  app_version text not null,
  platform text not null,
  gmail_message_id text,
  rfc_message_id text,
  sender_domain text,
  subject text,
  category text not null default 'other' check (category in ('html', 'quote', 'signature', 'layout', 'smart_card', 'other')),
  description text not null check (char_length(description) between 1 and 4000),
  correction text check (correction is null or char_length(correction) <= 20000),
  raw_html text check (raw_html is null or octet_length(raw_html) <= 2097152),
  plain_text text check (plain_text is null or octet_length(plain_text) <= 524288),
  quoted_body text check (quoted_body is null or octet_length(quoted_body) <= 524288),
  signature_body text check (signature_body is null or octet_length(signature_body) <= 131072),
  parsed_html text check (parsed_html is null or octet_length(parsed_html) <= 1048576),
  parsed_meta jsonb not null default '{}'::jsonb,
  hints jsonb not null default '{}'::jsonb,
  content_sha256 text not null,
  status text not null default 'new' check (status in ('new', 'in_progress', 'fixed', 'wontfix')),
  resolution_notes text,
  pr_url text,
  resolved_in_version text,
  resolved_at timestamptz
);

create index if not exists idx_parser_flags_status_created
  on public.parser_flags (status, created_at desc);

create index if not exists idx_parser_flags_user_created
  on public.parser_flags (user_id, created_at desc);

create index if not exists idx_parser_flags_content_sha256
  on public.parser_flags (content_sha256);

alter table public.parser_flags enable row level security;

revoke all on table public.parser_flags from anon, authenticated, public;
grant select, insert, delete on table public.parser_flags to authenticated;

drop policy if exists "parser_flags_insert_own" on public.parser_flags;
create policy "parser_flags_insert_own"
  on public.parser_flags
  for insert
  to authenticated
  with check ((select auth.uid()) = user_id);

drop policy if exists "parser_flags_select_own" on public.parser_flags;
create policy "parser_flags_select_own"
  on public.parser_flags
  for select
  to authenticated
  using ((select auth.uid()) = user_id);

drop policy if exists "parser_flags_delete_own" on public.parser_flags;
create policy "parser_flags_delete_own"
  on public.parser_flags
  for delete
  to authenticated
  using ((select auth.uid()) = user_id);
