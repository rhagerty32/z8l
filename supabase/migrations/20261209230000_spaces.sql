-- z8l Spaces, synced per user.
--
-- Account: signing in to z8l with Google is enough. The spaces-session Edge Function verifies the Google
-- token, finds or creates the Supabase Auth user linked to Google's stable account id (`sub`), and mints a
-- one-hour JWT whose `sub` is that auth.users id. Every table below is RLS `user_id = auth.uid()`.
--
-- What lives here: Space config (name, description), thumbnail choice, rules (domains, single emails,
-- exclusions, keyword and label rules), muted people, pins, the Space note, and Spaces settings.
-- What never lives here: mail bodies, snippets, attachments, Calendar events, topic and search indexes,
-- and backfill progress. Those stay in the Mac's local cache (the 7-day body rule is unchanged).

-- ---------------------------------------------------------------------------------------------------
-- Google account -> Supabase Auth user. Service role only.
-- ---------------------------------------------------------------------------------------------------
create table public.z8l_google_accounts (
  google_sub text primary key check (google_sub ~ '^[0-9A-Za-z_-]{1,255}$'),
  user_id uuid not null unique references auth.users (id) on delete cascade,
  email text not null check (char_length(email) between 3 and 320),
  created_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now()
);

alter table public.z8l_google_accounts enable row level security;
revoke all on table public.z8l_google_accounts from public, anon, authenticated;
grant all on table public.z8l_google_accounts to service_role;

-- Linked user for a Google account, refreshing the email and last-seen time. Null when not linked yet.
create or replace function public.z8l_spaces_account(p_sub text, p_email text)
returns uuid
language sql
security definer
set search_path = public
as $$
  update public.z8l_google_accounts
     set email = lower(p_email), last_seen_at = now()
   where google_sub = p_sub
  returning user_id;
$$;

-- Existing Auth user for an email (someone who already had a Supabase account). Service role only.
create or replace function public.z8l_spaces_user_by_email(p_email text)
returns uuid
language sql
stable
security definer
set search_path = auth, public
as $$
  select id from auth.users where lower(email) = lower(p_email) order by created_at limit 1;
$$;

-- Link a Google account to an Auth user. A race between two first sign-ins keeps the first link.
create or replace function public.z8l_spaces_link(p_sub text, p_email text, p_user uuid)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  linked uuid;
begin
  insert into public.z8l_google_accounts (google_sub, user_id, email)
  values (p_sub, p_user, lower(p_email))
  on conflict (google_sub) do update set last_seen_at = now(), email = excluded.email
  returning user_id into linked;
  return linked;
end;
$$;

revoke all on function public.z8l_spaces_account(text, text) from public, anon, authenticated;
revoke all on function public.z8l_spaces_user_by_email(text) from public, anon, authenticated;
revoke all on function public.z8l_spaces_link(text, text, uuid) from public, anon, authenticated;
grant execute on function public.z8l_spaces_account(text, text) to service_role;
grant execute on function public.z8l_spaces_user_by_email(text) to service_role;
grant execute on function public.z8l_spaces_link(text, text, uuid) to service_role;

-- ---------------------------------------------------------------------------------------------------
-- Spaces. One row per Space. `updated_at` is the client's edit time; the newer edit wins.
-- `deleted_at` is a tombstone so a delete on one Mac reaches the others.
-- ---------------------------------------------------------------------------------------------------
create table public.spaces (
  id uuid primary key,
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  name text not null check (char_length(name) between 1 and 120),
  description text not null default '' check (char_length(description) <= 400),
  -- {"kind":"domain","domain":...} | {"kind":"monogram","letter"?,"color"?} | {"kind":"custom","dataURL":...}
  thumb jsonb not null default '{"kind":"monogram"}'::jsonb
    check (jsonb_typeof(thumb) = 'object' and thumb->>'kind' in ('domain', 'monogram', 'custom') and octet_length(thumb::text) <= 96000),
  -- {"domains":[],"emails":[],"exclusions":[],"keywordRules":[{"kind","value"}]}
  rules jsonb not null default '{"domains":[],"emails":[],"exclusions":[],"keywordRules":[]}'::jsonb
    check (jsonb_typeof(rules) = 'object' and octet_length(rules::text) <= 64000),
  muted jsonb not null default '[]'::jsonb check (jsonb_typeof(muted) = 'array' and octet_length(muted::text) <= 32000),
  pins jsonb not null default '[]'::jsonb check (jsonb_typeof(pins) = 'array' and octet_length(pins::text) <= 32000),
  note text not null default '' check (char_length(note) <= 20000),
  note_edited_at timestamptz,
  offline_attachments boolean not null default false,
  created_at timestamptz not null,
  updated_at timestamptz not null,
  deleted_at timestamptz,
  server_updated_at timestamptz not null default now()
);

create index spaces_user_idx on public.spaces (user_id, server_updated_at);

alter table public.spaces enable row level security;
revoke all on table public.spaces from public, anon, authenticated;
grant select, insert, update, delete on table public.spaces to authenticated;
grant all on table public.spaces to service_role;

create policy "spaces: owner reads" on public.spaces
  for select to authenticated using (user_id = (select auth.uid()));
create policy "spaces: owner inserts" on public.spaces
  for insert to authenticated with check (user_id = (select auth.uid()));
create policy "spaces: owner updates" on public.spaces
  for update to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy "spaces: owner deletes" on public.spaces
  for delete to authenticated using (user_id = (select auth.uid()));

create or replace function public.z8l_spaces_touch()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  new.server_updated_at := now();
  return new;
end;
$$;

create trigger spaces_touch before insert or update on public.spaces
  for each row execute function public.z8l_spaces_touch();

-- Newer edit wins. Runs as the caller, so RLS applies; user_id is always the caller.
-- Returns the rows it wrote. Older edits are skipped; the app pulls afterwards and adopts the newer copy.
create or replace function public.z8l_spaces_upsert(p_rows jsonb)
returns setof public.spaces
language plpgsql
security invoker
set search_path = public
as $$
declare
  me uuid := auth.uid();
begin
  if me is null then
    raise exception 'not signed in' using errcode = '28000';
  end if;
  if jsonb_typeof(p_rows) <> 'array' or jsonb_array_length(p_rows) > 500 then
    raise exception 'rows must be an array of at most 500' using errcode = '22023';
  end if;
  return query
  insert into public.spaces as s (
    id, user_id, name, description, thumb, rules, muted, pins, note, note_edited_at,
    offline_attachments, created_at, updated_at, deleted_at
  )
  select
    (r->>'id')::uuid, me, r->>'name', coalesce(r->>'description', ''),
    coalesce(r->'thumb', '{"kind":"monogram"}'::jsonb),
    coalesce(r->'rules', '{"domains":[],"emails":[],"exclusions":[],"keywordRules":[]}'::jsonb),
    coalesce(r->'muted', '[]'::jsonb), coalesce(r->'pins', '[]'::jsonb),
    coalesce(r->>'note', ''), (r->>'note_edited_at')::timestamptz,
    coalesce((r->>'offline_attachments')::boolean, false),
    (r->>'created_at')::timestamptz, (r->>'updated_at')::timestamptz, (r->>'deleted_at')::timestamptz
  from jsonb_array_elements(p_rows) as r
  on conflict (id) do update set
    name = excluded.name,
    description = excluded.description,
    thumb = excluded.thumb,
    rules = excluded.rules,
    muted = excluded.muted,
    pins = excluded.pins,
    note = excluded.note,
    note_edited_at = excluded.note_edited_at,
    offline_attachments = excluded.offline_attachments,
    updated_at = excluded.updated_at,
    deleted_at = excluded.deleted_at
  where s.user_id = me and s.updated_at < excluded.updated_at
  returning s.*;
end;
$$;

revoke all on function public.z8l_spaces_upsert(jsonb) from public, anon;
grant execute on function public.z8l_spaces_upsert(jsonb) to authenticated;

-- ---------------------------------------------------------------------------------------------------
-- Spaces settings. One row per user.
-- ---------------------------------------------------------------------------------------------------
create table public.space_settings (
  user_id uuid primary key default auth.uid() references auth.users (id) on delete cascade,
  -- {"calendarBannerDismissed":bool}
  settings jsonb not null default '{}'::jsonb check (jsonb_typeof(settings) = 'object' and octet_length(settings::text) <= 16000),
  updated_at timestamptz not null default now()
);

alter table public.space_settings enable row level security;
revoke all on table public.space_settings from public, anon, authenticated;
grant select, insert, update on table public.space_settings to authenticated;
grant all on table public.space_settings to service_role;

create policy "space_settings: owner reads" on public.space_settings
  for select to authenticated using (user_id = (select auth.uid()));
create policy "space_settings: owner inserts" on public.space_settings
  for insert to authenticated with check (user_id = (select auth.uid()));
create policy "space_settings: owner updates" on public.space_settings
  for update to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
