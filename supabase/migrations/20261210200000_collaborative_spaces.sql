-- z8l Collaborative Spaces: invite-only shared Spaces for a small team (Supabase Free + Cloudflare R2).
--
-- Postgres holds the lean index and permissions. Cloudflare R2 (private bucket, Ryan's account) holds gzipped
-- bodies and attachments; bytes go straight between the Mac and R2 through short-lived presigned URLs signed
-- by the spaces-share Edge Function, which re-verifies the Google token and live membership on every call.
--
-- Rules this file enforces (see the frozen implementation Page):
--   * Membership is checked live through a SECURITY DEFINER STABLE helper, never from the JWT.
--   * authenticated gets SELECT only on shared tables; every write goes through an RPC.
--   * Sharing is per message. People and domain rules only (never keyword, label or subject rules), never Bcc,
--     never a public mail domain rule. Manual add is enforced by the exact msg_key the contributor set.
--   * Precedence: excluded (any row) > hard refusals (older than 90 days, internal-only)
--     > manual_add > rule match. One person's Restore never lifts another person's veto.
--   * Invites expire after 7 days and are redeemed against the JWT's email (Gmail dot/plus variants
--     normalized). Roster invites also need the caller's verified Google Workspace hd.
--   * Blobs: 50 MB per file, 100 MB per message, a per-user daily byte budget. archived_reason is 'ttl'
--     (aged out at 90 days) or 'storage' (evicted to stay under the free tier). Pinned blobs live under
--     pinned/ and are never evicted; nothing uploaded in the last 24 hours is ever evicted.
--   * Leaving removes mail only you contributed (with its pins); the last member leaving deletes the Space.
-- R2 keys are derived here, never sent by a client:
--   objects/<space_uuid>/<sha256-of-stored-bytes>.<gen>   90-day lifecycle rule + storage eviction
--   pinned/<space_uuid>/<sha256-of-stored-bytes>          no rule, never evicted

-- ---------------------------------------------------------------------------------------------------
-- Workspace identity: Google's verified hosted domain (hd), written by spaces-session at session mint.
-- ---------------------------------------------------------------------------------------------------
alter table public.z8l_google_accounts
  add column if not exists hd text check (hd is null or hd = lower(hd)),
  add column if not exists hd_checked_at timestamptz;

create or replace function public.z8l_spaces_set_hd(p_sub text, p_hd text)
returns void
language sql
security definer
set search_path = public
as $$
  update public.z8l_google_accounts
     set hd = nullif(lower(btrim(coalesce(p_hd, ''))), ''), hd_checked_at = now()
   where google_sub = p_sub;
$$;
revoke all on function public.z8l_spaces_set_hd(text, text) from public, anon, authenticated;
grant execute on function public.z8l_spaces_set_hd(text, text) to service_role;

-- ---------------------------------------------------------------------------------------------------
-- Pure helpers
-- ---------------------------------------------------------------------------------------------------

-- Gmail ignores dots and +tags in the local part, so le.na+z8l@gmail.com and lena@gmail.com are one inbox.
create or replace function public.z8l_norm_email(p_email text)
returns text
language plpgsql
immutable
set search_path = public
as $$
declare
  e text := lower(btrim(coalesce(p_email, '')));
  l text;
  d text;
begin
  if position('@' in e) = 0 then return e; end if;
  l := split_part(e, '@', 1);
  d := split_part(e, '@', 2);
  if d in ('gmail.com', 'googlemail.com') then
    l := replace(split_part(l, '+', 1), '.', '');
    d := 'gmail.com';
  end if;
  return l || '@' || d;
end;
$$;

create or replace function public.z8l_is_public_mail_domain(p_domain text)
returns boolean
language sql
immutable
set search_path = public
as $$
  select lower(btrim(coalesce(p_domain, ''), ' @')) = any (array[
    'gmail.com','googlemail.com','yahoo.com','ymail.com','outlook.com','hotmail.com','live.com','msn.com',
    'icloud.com','me.com','mac.com','aol.com','proton.me','protonmail.com','pm.me','gmx.com','gmx.net',
    'yandex.com','mail.com','zoho.com','fastmail.com','hey.com','comcast.net','att.net','verizon.net'
  ]);
$$;

-- People and domain rules only: {"domains":[],"emails":[],"exclusions":[]}. Anything else is refused.
create or replace function public.z8l_shared_rules_clean(p_rules jsonb)
returns jsonb
language plpgsql
immutable
set search_path = public
as $$
declare
  k text;
  v text;
  domains text[] := '{}';
  emails text[] := '{}';
  exclusions text[] := '{}';
begin
  if p_rules is null or jsonb_typeof(p_rules) <> 'object' then
    raise exception 'rules must be an object' using errcode = '22023';
  end if;
  for k in select jsonb_object_keys(p_rules) loop
    if k not in ('domains', 'emails', 'exclusions') then
      raise exception 'shared Spaces use people and domain rules only (got %)', k using errcode = '22023';
    end if;
    if jsonb_typeof(p_rules -> k) <> 'array' or jsonb_array_length(p_rules -> k) > 200 then
      raise exception '% must be a list of at most 200', k using errcode = '22023';
    end if;
  end loop;
  for v in select lower(btrim(x, ' ')) from jsonb_array_elements_text(coalesce(p_rules -> 'domains', '[]')) x loop
    v := ltrim(v, '@');
    if v !~ '^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$' then
      raise exception 'not a domain: %', v using errcode = '22023';
    end if;
    if public.z8l_is_public_mail_domain(v) then
      raise exception 'public mail domain rule: % (add specific people on % instead)', v, v using errcode = '22023';
    end if;
    if not v = any (domains) then domains := domains || v; end if;
  end loop;
  for v in select lower(btrim(x, ' ')) from jsonb_array_elements_text(coalesce(p_rules -> 'emails', '[]')) x loop
    if v !~ '^[^@\s]+@[a-z0-9.-]+\.[a-z]{2,}$' then
      raise exception 'not an email address: %', v using errcode = '22023';
    end if;
    if not v = any (emails) then emails := emails || v; end if;
  end loop;
  for v in select lower(btrim(x, ' ')) from jsonb_array_elements_text(coalesce(p_rules -> 'exclusions', '[]')) x loop
    if v = '' or v = '@' or char_length(v) > 320 or position('@' in v) = 0 then
      raise exception 'not an exclusion: %', v using errcode = '22023';
    end if;
    if not v = any (exclusions) then exclusions := exclusions || v; end if;
  end loop;
  return jsonb_build_object('domains', to_jsonb(domains), 'emails', to_jsonb(emails), 'exclusions', to_jsonb(exclusions));
end;
$$;

-- An exclusion is a full address, '@domain' (and its subdomains) or 'localpart@' on any domain.
create or replace function public.z8l_addr_excluded(p_rules jsonb, p_addr text)
returns boolean
language sql
immutable
set search_path = public
as $$
  select exists (
    select 1 from jsonb_array_elements_text(coalesce(p_rules -> 'exclusions', '[]')) x
    where lower(p_addr) = x
       or (left(x, 1) = '@' and (split_part(lower(p_addr), '@', 2) = substr(x, 2) or split_part(lower(p_addr), '@', 2) like '%.' || substr(x, 2)))
       or (right(x, 1) = '@' and split_part(lower(p_addr), '@', 1) || '@' = x)
  );
$$;

create or replace function public.z8l_addr_included(p_rules jsonb, p_addr text)
returns boolean
language sql
immutable
set search_path = public
as $$
  select exists (select 1 from jsonb_array_elements_text(coalesce(p_rules -> 'emails', '[]')) e where e = lower(p_addr))
      or exists (
        select 1 from jsonb_array_elements_text(coalesce(p_rules -> 'domains', '[]')) d
        where split_part(lower(p_addr), '@', 2) = d or split_part(lower(p_addr), '@', 2) like '%.' || d
      );
$$;

create or replace function public.z8l_in_domain(p_addr text, p_domain text)
returns boolean
language sql
immutable
set search_path = public
as $$
  select p_domain is not null and (split_part(lower(p_addr), '@', 2) = p_domain or split_part(lower(p_addr), '@', 2) like '%.' || p_domain);
$$;

-- ---------------------------------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------------------------------
create table public.shared_spaces (
  id uuid primary key default gen_random_uuid(),
  org_domain text not null check (org_domain = lower(org_domain)),
  name text not null check (char_length(name) between 1 and 120),
  description text not null default '' check (char_length(description) <= 400),
  -- people rules only: no keyword or label rules ever
  rules jsonb not null check (
    jsonb_typeof(rules) = 'object'
    and (rules - 'domains' - 'emails' - 'exclusions') = '{}'::jsonb
    and octet_length(rules::text) <= 32000),
  created_by uuid not null references auth.users (id),
  created_at timestamptz not null default now(),
  server_updated_at timestamptz not null default now(),
  deleted_at timestamptz
);

create table public.shared_space_members (
  space_id uuid not null references public.shared_spaces (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  email text not null check (email = lower(email)),
  role text not null default 'member' check (role in ('owner', 'member')),
  status text not null default 'active' check (status in ('active', 'left', 'removed')),
  contribute boolean not null default true,
  consent_version int not null check (consent_version >= 1),
  consented_at timestamptz not null default now(),
  joined_at timestamptz not null default now(),
  left_at timestamptz,
  primary key (space_id, user_id)
);
create index shared_space_members_user_idx on public.shared_space_members (user_id) where status = 'active';
create unique index shared_space_members_one_owner on public.shared_space_members (space_id) where role = 'owner' and status = 'active';

create table public.shared_space_invites (
  id uuid primary key default gen_random_uuid(),
  space_id uuid not null references public.shared_spaces (id) on delete cascade,
  invited_email text not null check (invited_email = lower(invited_email)),
  shown_email text not null check (char_length(shown_email) <= 320),
  kind text not null default 'email' check (kind in ('email', 'roster')),
  invited_by uuid not null references auth.users (id),
  status text not null default 'pending' check (status in ('pending', 'accepted', 'declined', 'revoked', 'expired')),
  created_at timestamptz not null default now(),
  -- invites expire after 7 days (matches CS2)
  expires_at timestamptz not null default now() + interval '7 days',
  responded_at timestamptz
);
create unique index shared_space_invites_pending on public.shared_space_invites (space_id, invited_email) where status = 'pending';
create index shared_space_invites_email_idx on public.shared_space_invites (invited_email) where status = 'pending';

create table public.blobs (
  id uuid primary key default gen_random_uuid(),
  space_id uuid not null references public.shared_spaces (id) on delete cascade,
  kind text not null check (kind in ('body', 'attachment', 'inline')),
  sha256 text not null check (sha256 ~ '^[0-9a-f]{64}$'),            -- of STORED bytes = R2 key component
  plain_sha256 text check (plain_sha256 ~ '^[0-9a-f]{64}$'),         -- attachments: dedupe key
  gen int not null default 1 check (gen >= 1),
  enc text not null default 'none' check (enc in ('none', 'gzip')),
  size bigint not null check (size between 1 and 52428800),           -- 50 MB ceiling (Gmail receive limit)
  mime text check (char_length(mime) <= 200),
  tier text not null default 'hot' check (tier in ('hot', 'pinned', 'archived')),
  uploaded_by uuid references auth.users (id) on delete set null,
  uploaded_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '90 days',
  committed_at timestamptz,
  -- blob lifecycle: ttl = aged out at 90 days, storage = evicted to free space
  archived_at timestamptz,
  archived_reason text check (archived_reason in ('ttl', 'storage')),
  pinned_at timestamptz,
  server_updated_at timestamptz not null default now(),
  unique (space_id, sha256, gen),
  check ((tier = 'archived') = (archived_reason is not null))
);
create index blobs_evict_idx on public.blobs (uploaded_at) where tier = 'hot' and committed_at is not null;
create index blobs_expire_idx on public.blobs (expires_at) where tier = 'hot';
create index blobs_pull_idx on public.blobs (space_id, server_updated_at);
create unique index blobs_attachment_dedupe on public.blobs (space_id, plain_sha256)
  where kind <> 'body' and tier <> 'archived' and committed_at is not null and plain_sha256 is not null;

create table public.shared_messages (
  space_id uuid not null references public.shared_spaces (id) on delete cascade,
  msg_key text not null check (msg_key ~ '^[0-9a-f]{64}$'),
  in_reply_to_key text check (in_reply_to_key ~ '^[0-9a-f]{64}$'),
  root_key text check (root_key ~ '^[0-9a-f]{64}$'),
  subject text check (char_length(subject) <= 300),
  from_addr text not null check (char_length(from_addr) <= 320),
  from_name text check (char_length(from_name) <= 200),
  to_addrs text[] not null default '{}' check (cardinality(to_addrs) <= 200),   -- never bcc
  cc_addrs text[] not null default '{}' check (cardinality(cc_addrs) <= 200),   -- never bcc
  sent_at timestamptz not null,                                                   -- Date header, not internalDate
  snippet text check (char_length(snippet) <= 180),
  body_blob uuid references public.blobs (id) on delete set null,
  attachment_count int not null default 0 check (attachment_count between 0 and 100),
  first_contributor uuid not null references auth.users (id),
  created_at timestamptz not null default now(),
  server_updated_at timestamptz not null default now(),
  primary key (space_id, msg_key)
);
create index shared_messages_time_idx on public.shared_messages (space_id, sent_at desc);
create index shared_messages_root_idx on public.shared_messages (space_id, root_key);
create index shared_messages_pull_idx on public.shared_messages (space_id, server_updated_at);
create index shared_messages_body_idx on public.shared_messages (body_blob);

create table public.shared_attachments (
  space_id uuid not null,
  msg_key text not null,
  idx int not null check (idx between 0 and 99),
  filename text not null check (char_length(filename) <= 300),
  mime text check (char_length(mime) <= 200),
  size bigint not null check (size >= 0),
  blob_id uuid references public.blobs (id) on delete set null,
  skipped_reason text check (skipped_reason in ('too_large', 'budget', 'inline_dropped', 'error')),
  primary key (space_id, msg_key, idx),
  foreign key (space_id, msg_key) references public.shared_messages (space_id, msg_key) on delete cascade
);
create index shared_attachments_blob_idx on public.shared_attachments (blob_id);

create table public.message_sources (
  space_id uuid not null,
  msg_key text not null,
  user_id uuid not null references auth.users (id) on delete cascade,
  reason text not null default 'rule' check (reason in ('rule', 'manual')),
  contributed_at timestamptz not null default now(),
  primary key (space_id, msg_key, user_id),
  foreign key (space_id, msg_key) references public.shared_messages (space_id, msg_key) on delete cascade
);
create index message_sources_user_idx on public.message_sources (user_id, space_id);

-- manual add and exclude: one row per setter so one person's Restore never lifts another person's veto
create table public.shared_overrides (
  space_id uuid not null references public.shared_spaces (id) on delete cascade,
  key_type text not null check (key_type in ('message', 'thread')),  -- msg_key or root_key
  key text not null check (key ~ '^[0-9a-f]{64}$'),
  mode text not null check (mode in ('manual_add', 'excluded')),
  set_by uuid not null references auth.users (id) on delete cascade,
  set_at timestamptz not null default now(),
  primary key (space_id, key_type, key, set_by)
);
create index shared_overrides_key_idx on public.shared_overrides (space_id, key) where mode = 'excluded';

-- setter-only; never put the subject in the member-readable override row
create table public.shared_override_labels (
  space_id uuid not null references public.shared_spaces (id) on delete cascade,
  key text not null check (key ~ '^[0-9a-f]{64}$'),
  set_by uuid not null references auth.users (id) on delete cascade,
  label text check (char_length(label) <= 200),
  sender text check (char_length(sender) <= 200),
  sent_at timestamptz,
  primary key (space_id, key, set_by)
);

-- pins: blob_id null = whole message (body and files), non-null = one file (CS4)
create table public.shared_pins (
  id uuid primary key default gen_random_uuid(),
  space_id uuid not null,
  msg_key text not null,
  blob_id uuid references public.blobs (id) on delete cascade,
  pinned_by uuid references auth.users (id) on delete set null,
  pinned_at timestamptz not null default now(),
  foreign key (space_id, msg_key) references public.shared_messages (space_id, msg_key) on delete cascade
);
create unique index shared_pins_one on public.shared_pins (space_id, msg_key, coalesce(blob_id, '00000000-0000-0000-0000-000000000000'::uuid));

create table public.space_activity (
  id bigint generated always as identity primary key,
  space_id uuid not null references public.shared_spaces (id) on delete cascade,
  at timestamptz not null default now(),
  actor uuid references auth.users (id) on delete set null,
  kind text not null check (kind in ('invite', 'invite_revoked', 'join', 'leave', 'removed',
    'exclude', 'restore', 'manual_add', 'pin', 'unpin', 'archived', 'evicted',
    'owner_changed', 'contribute_on', 'contribute_off', 'rules_changed', 'loop_in_ask')),
  target uuid references auth.users (id) on delete set null,
  n int,
  meta jsonb not null default '{}' check (jsonb_typeof(meta) = 'object' and octet_length(meta::text) <= 2000)
);
create index space_activity_idx on public.space_activity (space_id, id desc);

-- Deleted shared messages, so every member's cache drops them on its next pull. Pruned after 30 days.
create table public.shared_tombstones (
  space_id uuid not null references public.shared_spaces (id) on delete cascade,
  msg_key text not null,
  deleted_at timestamptz not null default now(),
  primary key (space_id, msg_key)
);
create index shared_tombstones_pull_idx on public.shared_tombstones (space_id, deleted_at);

-- One-row storage budget config. Proposed values for Ryan to confirm (Page, Not verified).
create table public.shared_storage_config (
  id boolean primary key default true check (id),
  budget_bytes bigint not null default 10000000000,          -- R2 free tier, 10 GB
  alert_bytes bigint not null default 7000000000,            -- alert Ryan at 7 GB
  evict_trigger_bytes bigint not null default 9000000000,    -- start evicting at 9 GB
  evict_target_bytes bigint not null default 8000000000,     -- evict down to 8 GB
  pin_limit_bytes bigint not null default 6000000000,        -- refuse new pins past 6 GB pinned
  daily_user_bytes bigint not null default 1000000000,       -- per-user daily upload budget, 1 GB
  max_file_bytes bigint not null default 52428800,           -- 50 MB per file
  max_message_bytes bigint not null default 104857600,       -- 100 MB per message
  eviction_floor interval not null default interval '24 hours',
  share_window interval not null default interval '90 days',
  check (evict_target_bytes < evict_trigger_bytes and evict_trigger_bytes <= budget_bytes)
);
insert into public.shared_storage_config (id) values (true);

-- Bytes each user planned per UTC day (daily budget). Service role only.
create table public.shared_upload_budget (
  user_id uuid not null references auth.users (id) on delete cascade,
  day date not null,
  bytes bigint not null default 0,
  primary key (user_id, day)
);

-- R2 keys queued for deletion (orphans, storage eviction, archived, leave). Service role only.
create table public.blob_gc (
  r2_key text primary key check (r2_key ~ '^(objects|pinned)/[0-9a-f-]{36}/[0-9a-f]{64}(\.[0-9]+)?$'),
  space_id uuid,
  reason text not null,
  enqueued_at timestamptz not null default now(),
  attempts int not null default 0
);

-- ---------------------------------------------------------------------------------------------------
-- Grants and RLS. Every table: enable RLS, revoke everything, then grant explicitly.
-- ---------------------------------------------------------------------------------------------------
do $$
declare t text;
begin
  foreach t in array array['shared_spaces','shared_space_members','shared_space_invites','blobs','shared_messages',
    'shared_attachments','message_sources','shared_overrides','shared_override_labels','shared_pins',
    'space_activity','shared_tombstones','shared_storage_config','shared_upload_budget','blob_gc'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on table public.%I from public, anon, authenticated', t);
    execute format('grant all on table public.%I to service_role', t);
  end loop;
  foreach t in array array['shared_spaces','shared_space_members','shared_space_invites','blobs','shared_messages',
    'shared_attachments','message_sources','shared_overrides','shared_override_labels','shared_pins',
    'space_activity','shared_tombstones'] loop
    execute format('grant select on table public.%I to authenticated', t);
  end loop;
end
$$;

-- membership is checked live, never from the JWT
create or replace function public.z8l_is_member(p_space uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (select 1 from public.shared_space_members m
                 where m.space_id = p_space
                   and m.user_id = (select auth.uid())
                   and m.status = 'active');
$$;
revoke all on function public.z8l_is_member(uuid) from public, anon;
grant execute on function public.z8l_is_member(uuid) to authenticated, service_role;

create or replace function public.z8l_my_email()
returns text
language sql
stable
set search_path = public
as $$
  select public.z8l_norm_email(coalesce((select auth.jwt()) ->> 'email', ''));
$$;
revoke all on function public.z8l_my_email() from public, anon;
grant execute on function public.z8l_my_email() to authenticated, service_role;

create policy "shared_spaces: members read" on public.shared_spaces
  for select to authenticated using (public.z8l_is_member(id));
create policy "shared_space_members: own row or space mates" on public.shared_space_members
  for select to authenticated using (user_id = (select auth.uid()) or public.z8l_is_member(space_id));
create policy "shared_space_invites: own email or space mates" on public.shared_space_invites
  for select to authenticated using (invited_email = (select public.z8l_my_email()) or public.z8l_is_member(space_id));
create policy "blobs: members read" on public.blobs
  for select to authenticated using (public.z8l_is_member(space_id));
create policy "shared_messages: members read" on public.shared_messages
  for select to authenticated using (public.z8l_is_member(space_id));
create policy "shared_attachments: members read" on public.shared_attachments
  for select to authenticated using (public.z8l_is_member(space_id));
create policy "message_sources: members read" on public.message_sources
  for select to authenticated using (public.z8l_is_member(space_id));
create policy "shared_overrides: members read" on public.shared_overrides
  for select to authenticated using (public.z8l_is_member(space_id));
create policy "shared_override_labels: setter only" on public.shared_override_labels
  for select to authenticated using (set_by = (select auth.uid()) and public.z8l_is_member(space_id));
create policy "shared_pins: members read" on public.shared_pins
  for select to authenticated using (public.z8l_is_member(space_id));
create policy "space_activity: members read" on public.space_activity
  for select to authenticated using (public.z8l_is_member(space_id));
create policy "shared_tombstones: members read" on public.shared_tombstones
  for select to authenticated using (public.z8l_is_member(space_id));

-- ---------------------------------------------------------------------------------------------------
-- Internal helpers (definer, not granted to clients)
-- ---------------------------------------------------------------------------------------------------
create or replace function public.z8l_member_as(p_space uuid, p_user uuid)
returns public.shared_space_members
language sql
stable
security definer
set search_path = public
as $$
  select m.* from public.shared_space_members m
   where m.space_id = p_space and m.user_id = p_user and m.status = 'active';
$$;

create or replace function public.z8l_require_member(p_space uuid, p_user uuid)
returns public.shared_space_members
language plpgsql
stable
security definer
set search_path = public
as $$
declare m public.shared_space_members;
begin
  if p_user is null then raise exception 'not signed in' using errcode = '28000'; end if;
  select * into m from public.z8l_member_as(p_space, p_user);
  if m.user_id is null then raise exception 'not a member of this Space' using errcode = '42501'; end if;
  return m;
end;
$$;

create or replace function public.z8l_hd_of(p_user uuid)
returns text
language sql
stable
security definer
set search_path = public
as $$
  select hd from public.z8l_google_accounts where user_id = p_user;
$$;

create or replace function public.z8l_log(p_space uuid, p_actor uuid, p_kind text, p_target uuid default null, p_n int default null, p_meta jsonb default '{}')
returns void
language sql
security definer
set search_path = public
as $$
  insert into public.space_activity (space_id, actor, kind, target, n, meta)
  values (p_space, p_actor, p_kind, p_target, p_n, coalesce(p_meta, '{}'));
$$;

-- Keep the newest 200 activity rows per Space.
create or replace function public.z8l_activity_prune()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  delete from public.space_activity a
   where a.space_id = new.space_id
     and a.id < (select min(id) from (select id from public.space_activity where space_id = new.space_id order by id desc limit 200) newest);
  return null;
end;
$$;
create trigger space_activity_prune after insert on public.space_activity
  for each row execute function public.z8l_activity_prune();

create or replace function public.z8l_touch_server_updated()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  new.server_updated_at := now();
  return new;
end;
$$;
create trigger shared_spaces_touch before update on public.shared_spaces for each row execute function public.z8l_touch_server_updated();
create trigger shared_messages_touch before update on public.shared_messages for each row execute function public.z8l_touch_server_updated();
create trigger blobs_touch before update on public.blobs for each row execute function public.z8l_touch_server_updated();

-- A deleted shared message leaves a tombstone so members' caches drop it.
create or replace function public.z8l_message_tombstone()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.shared_tombstones (space_id, msg_key) values (old.space_id, old.msg_key)
  on conflict (space_id, msg_key) do update set deleted_at = now();
  return null;
end;
$$;
create trigger shared_messages_tombstone after delete on public.shared_messages
  for each row when (pg_trigger_depth() < 2) execute function public.z8l_message_tombstone();

-- A re-shared message clears its tombstone.
create or replace function public.z8l_message_untombstone()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  delete from public.shared_tombstones where space_id = new.space_id and msg_key = new.msg_key;
  return null;
end;
$$;
create trigger shared_messages_untombstone after insert on public.shared_messages
  for each row execute function public.z8l_message_untombstone();

-- The R2 key of a blob. Derived server-side only.
create or replace function public.z8l_blob_key(p_space uuid, p_sha text, p_gen int, p_tier text)
returns text
language sql
immutable
set search_path = public
as $$
  select case when p_tier = 'pinned' then 'pinned/' || p_space || '/' || p_sha
              else 'objects/' || p_space || '/' || p_sha || '.' || p_gen end;
$$;

-- A blob is pinned while any pin references it directly or through its message.
create or replace function public.z8l_blob_pin_count(p_blob uuid)
returns int
language sql
stable
security definer
set search_path = public
as $$
  select count(*)::int from public.shared_pins p
   where p.blob_id = p_blob
      or (p.blob_id is null and exists (
            select 1 from public.shared_messages m
             where m.space_id = p.space_id and m.msg_key = p.msg_key
               and (m.body_blob = p_blob or exists (select 1 from public.shared_attachments a
                                                     where a.space_id = m.space_id and a.msg_key = m.msg_key and a.blob_id = p_blob))));
$$;

-- Committed blobs in a Space no message points at go to blob_gc; uncommitted ones after a day.
create or replace function public.z8l_gc_orphans(p_space uuid)
returns int
language plpgsql
security definer
set search_path = public
as $$
declare n int;
begin
  with gone as (
    delete from public.blobs b
     where b.space_id = p_space
       and (b.committed_at is not null or b.uploaded_at < now() - interval '1 day')
       and not exists (select 1 from public.shared_messages m where m.body_blob = b.id)
       and not exists (select 1 from public.shared_attachments a where a.blob_id = b.id)
    returning b.space_id, b.sha256, b.gen, b.tier, b.committed_at
  ), queued as (
    insert into public.blob_gc (r2_key, space_id, reason)
    select public.z8l_blob_key(space_id, sha256, gen, case when tier = 'pinned' then 'pinned' else 'hot' end), space_id, 'orphan' from gone
    on conflict (r2_key) do nothing
    returning 1
  )
  select count(*) into n from gone;
  return n;
end;
$$;

-- Messages left with no contributor go, with their pins and attachments (FK cascade); then orphan blobs.
create or replace function public.z8l_drop_sourceless(p_space uuid)
returns int
language plpgsql
security definer
set search_path = public
as $$
declare n int;
begin
  delete from public.shared_messages m
   where m.space_id = p_space
     and not exists (select 1 from public.message_sources s where s.space_id = m.space_id and s.msg_key = m.msg_key);
  get diagnostics n = row_count;
  perform public.z8l_gc_orphans(p_space);
  return n;
end;
$$;

-- Is a key (message or thread) excluded by anyone?
create or replace function public.z8l_key_excluded(p_space uuid, p_keys text[])
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (select 1 from public.shared_overrides o
                  where o.space_id = p_space and o.mode = 'excluded' and o.key = any (p_keys));
$$;

do $$
declare f text;
begin
  foreach f in array array['z8l_member_as(uuid, uuid)','z8l_require_member(uuid, uuid)','z8l_hd_of(uuid)',
    'z8l_log(uuid, uuid, text, uuid, int, jsonb)','z8l_gc_orphans(uuid)','z8l_drop_sourceless(uuid)',
    'z8l_key_excluded(uuid, text[])','z8l_blob_pin_count(uuid)','z8l_activity_prune()','z8l_message_tombstone()',
    'z8l_message_untombstone()'] loop
    execute format('revoke all on function public.%s from public, anon, authenticated', f);
    execute format('grant execute on function public.%s to service_role', f);
  end loop;
end
$$;

-- ---------------------------------------------------------------------------------------------------
-- Spaces, members and invites (authenticated RPCs; PostgREST, no Edge invocation)
-- ---------------------------------------------------------------------------------------------------

-- z8l users with the caller's verified hd. Empty when the caller has no recorded hd.
create or replace function public.z8l_org_roster()
returns table (user_id uuid, email text)
language sql
stable
security definer
set search_path = public
as $$
  select g.user_id, g.email from public.z8l_google_accounts g
   where g.hd is not null and g.hd = public.z8l_hd_of((select auth.uid()))
   order by g.email;
$$;

create or replace function public.z8l_space_create(p_name text, p_rules jsonb, p_consent_version int, p_description text default '')
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  me uuid := auth.uid();
  my_hd text := public.z8l_hd_of(auth.uid());
  sid uuid;
begin
  if me is null then raise exception 'not signed in' using errcode = '28000'; end if;
  if my_hd is null then
    raise exception 'shared Spaces need a Google Workspace account (verified hd)' using errcode = '42501';
  end if;
  if coalesce(p_consent_version, 0) < 1 then raise exception 'consent required' using errcode = '22023'; end if;
  insert into public.shared_spaces (org_domain, name, description, rules, created_by)
  values (my_hd, btrim(p_name), coalesce(p_description, ''), public.z8l_shared_rules_clean(p_rules), me)
  returning id into sid;
  insert into public.shared_space_members (space_id, user_id, email, role, consent_version)
  values (sid, me, lower(coalesce(auth.jwt() ->> 'email', '')), 'owner', p_consent_version);
  perform public.z8l_log(sid, me, 'join');
  return sid;
end;
$$;

create or replace function public.z8l_space_set_rules(p_space uuid, p_rules jsonb, p_name text default null)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  m public.shared_space_members := public.z8l_require_member(p_space, auth.uid());
  clean jsonb := public.z8l_shared_rules_clean(p_rules);
begin
  if m.role <> 'owner' then raise exception 'only the owner can change rules' using errcode = '42501'; end if;
  update public.shared_spaces set rules = clean, name = coalesce(nullif(btrim(p_name), ''), name) where id = p_space;
  perform public.z8l_log(p_space, auth.uid(), 'rules_changed');
  return clean;
end;
$$;

create or replace function public.z8l_expire_invites(p_space uuid default null)
returns void
language sql
security definer
set search_path = public
as $$
  update public.shared_space_invites set status = 'expired'
   where status = 'pending' and expires_at <= now() and (p_space is null or space_id = p_space);
$$;
revoke all on function public.z8l_expire_invites(uuid) from public, anon, authenticated;
grant execute on function public.z8l_expire_invites(uuid) to service_role;

create or replace function public.z8l_space_invite(p_space uuid, p_emails text[])
returns setof public.shared_space_invites
language plpgsql
security definer
set search_path = public
as $$
declare
  me uuid := auth.uid();
  e text;
  normalized text;
  out_row public.shared_space_invites;
begin
  perform public.z8l_require_member(p_space, me);
  if p_emails is null or cardinality(p_emails) = 0 or cardinality(p_emails) > 50 then
    raise exception 'between 1 and 50 emails' using errcode = '22023';
  end if;
  perform public.z8l_expire_invites(p_space);
  foreach e in array p_emails loop
    e := lower(btrim(e));
    if e !~ '^[^@\s]+@[a-z0-9.-]+\.[a-z]{2,}$' then raise exception 'not an email address: %', e using errcode = '22023'; end if;
    normalized := public.z8l_norm_email(e);
    if exists (select 1 from public.shared_space_members m where m.space_id = p_space and m.status = 'active'
                and public.z8l_norm_email(m.email) = normalized) then
      continue;
    end if;
    insert into public.shared_space_invites (space_id, invited_email, shown_email, kind, invited_by)
    values (p_space, normalized, e, 'email', me)
    on conflict (space_id, invited_email) where status = 'pending' do update set created_at = now(), expires_at = now() + interval '7 days'
    returning * into out_row;
    perform public.z8l_log(p_space, me, 'invite', null, 1, jsonb_build_object('kind', 'email'));
    return next out_row;
  end loop;
end;
$$;

-- Invite every z8l user with the Space's org hd who is not in it yet.
create or replace function public.z8l_space_invite_all(p_space uuid)
returns setof public.shared_space_invites
language plpgsql
security definer
set search_path = public
as $$
declare
  me uuid := auth.uid();
  org text;
  r record;
  out_row public.shared_space_invites;
  n int := 0;
begin
  perform public.z8l_require_member(p_space, me);
  select org_domain into org from public.shared_spaces where id = p_space;
  if public.z8l_hd_of(me) is distinct from org then
    raise exception 'only members of % can invite the team', org using errcode = '42501';
  end if;
  perform public.z8l_expire_invites(p_space);
  for r in
    select g.user_id, g.email from public.z8l_google_accounts g
     where g.hd = org
       and not exists (select 1 from public.shared_space_members m where m.space_id = p_space and m.user_id = g.user_id and m.status = 'active')
  loop
    insert into public.shared_space_invites (space_id, invited_email, shown_email, kind, invited_by)
    values (p_space, public.z8l_norm_email(r.email), lower(r.email), 'roster', me)
    on conflict (space_id, invited_email) where status = 'pending' do update set kind = 'roster', created_at = now(), expires_at = now() + interval '7 days'
    returning * into out_row;
    n := n + 1;
    return next out_row;
  end loop;
  if n > 0 then perform public.z8l_log(p_space, me, 'invite', null, n, jsonb_build_object('kind', 'roster')); end if;
end;
$$;

-- For the invited email only: what the CS3 preview needs. No member list.
create or replace function public.z8l_space_invite_preview(p_invite uuid)
returns table (invite_id uuid, space_id uuid, name text, description text, org_domain text, inviter_email text,
               member_count int, rules jsonb, expires_at timestamptz)
language sql
stable
security definer
set search_path = public
as $$
  select i.id, s.id, s.name, s.description, s.org_domain,
         (select m.email from public.shared_space_members m where m.space_id = s.id and m.user_id = i.invited_by),
         (select count(*)::int from public.shared_space_members m where m.space_id = s.id and m.status = 'active'),
         s.rules, i.expires_at
    from public.shared_space_invites i
    join public.shared_spaces s on s.id = i.space_id
   where i.id = p_invite
     and i.status = 'pending'
     and i.expires_at > now()
     and i.invited_email = public.z8l_my_email();
$$;

create or replace function public.z8l_space_accept_invite(p_invite uuid, p_consent_version int)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  me uuid := auth.uid();
  inv public.shared_space_invites;
  org text;
begin
  if me is null then raise exception 'not signed in' using errcode = '28000'; end if;
  if coalesce(p_consent_version, 0) < 1 then raise exception 'consent required' using errcode = '22023'; end if;
  select * into inv from public.shared_space_invites where id = p_invite for update;
  if inv.id is null or inv.invited_email <> public.z8l_my_email() then
    raise exception 'invite not found' using errcode = '42501';
  end if;
  if inv.status <> 'pending' then raise exception 'invite is %', inv.status using errcode = '42501'; end if;
  if inv.expires_at <= now() then
    update public.shared_space_invites set status = 'expired' where id = inv.id;
    raise exception 'invite expired' using errcode = '42501';
  end if;
  select org_domain into org from public.shared_spaces where id = inv.space_id and deleted_at is null;
  if org is null then raise exception 'Space not found' using errcode = '42501'; end if;
  if inv.kind = 'roster' and public.z8l_hd_of(me) is distinct from org then
    raise exception 'this invite is for % accounts', org using errcode = '42501';
  end if;
  insert into public.shared_space_members (space_id, user_id, email, role, status, contribute, consent_version, consented_at, joined_at, left_at)
  values (inv.space_id, me, lower(coalesce(auth.jwt() ->> 'email', '')), 'member', 'active', true, p_consent_version, now(), now(), null)
  on conflict (space_id, user_id) do update set status = 'active', role = 'member', contribute = true,
    consent_version = excluded.consent_version, consented_at = now(), joined_at = now(), left_at = null, email = excluded.email;
  update public.shared_space_invites set status = 'accepted', responded_at = now() where id = inv.id;
  perform public.z8l_log(inv.space_id, me, 'join');
  return inv.space_id;
end;
$$;

create or replace function public.z8l_space_decline_invite(p_invite uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  update public.shared_space_invites set status = 'declined', responded_at = now()
   where id = p_invite and status = 'pending' and invited_email = public.z8l_my_email();
  if not found then raise exception 'invite not found' using errcode = '42501'; end if;
end;
$$;

-- Resend resets created_at and expires_at; owner or inviter.
create or replace function public.z8l_space_invite_resend(p_invite uuid)
returns public.shared_space_invites
language plpgsql
security definer
set search_path = public
as $$
declare
  inv public.shared_space_invites;
  m public.shared_space_members;
begin
  select * into inv from public.shared_space_invites where id = p_invite;
  if inv.id is null then raise exception 'invite not found' using errcode = '42501'; end if;
  m := public.z8l_require_member(inv.space_id, auth.uid());
  if m.role <> 'owner' and inv.invited_by <> auth.uid() then raise exception 'owner or inviter only' using errcode = '42501'; end if;
  if inv.status not in ('pending', 'expired') then raise exception 'invite is %', inv.status using errcode = '42501'; end if;
  if inv.status = 'expired' and exists (select 1 from public.shared_space_invites x where x.space_id = inv.space_id
                                         and x.invited_email = inv.invited_email and x.status = 'pending') then
    raise exception 'a newer invite is pending' using errcode = '23505';
  end if;
  update public.shared_space_invites set status = 'pending', created_at = now(), expires_at = now() + interval '7 days'
   where id = p_invite returning * into inv;
  return inv;
end;
$$;

create or replace function public.z8l_space_invite_revoke(p_invite uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  inv public.shared_space_invites;
  m public.shared_space_members;
begin
  select * into inv from public.shared_space_invites where id = p_invite;
  if inv.id is null then raise exception 'invite not found' using errcode = '42501'; end if;
  m := public.z8l_require_member(inv.space_id, auth.uid());
  if m.role <> 'owner' and inv.invited_by <> auth.uid() then raise exception 'owner or inviter only' using errcode = '42501'; end if;
  update public.shared_space_invites set status = 'revoked', responded_at = now() where id = p_invite and status = 'pending';
  if found then perform public.z8l_log(inv.space_id, auth.uid(), 'invite_revoked', null, 1); end if;
end;
$$;

-- One row per active member, plus a totals row (user_id null). Threads = distinct coalesce(root_key, msg_key).
create or replace function public.z8l_space_stats(p_space uuid)
returns table (user_id uuid, threads int, messages int, members int)
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  perform public.z8l_require_member(p_space, auth.uid());
  return query
    select m.user_id,
           (select count(distinct coalesce(sm.root_key, sm.msg_key))::int from public.message_sources s
              join public.shared_messages sm on sm.space_id = s.space_id and sm.msg_key = s.msg_key
             where s.space_id = p_space and s.user_id = m.user_id),
           (select count(*)::int from public.message_sources s where s.space_id = p_space and s.user_id = m.user_id),
           null::int
      from public.shared_space_members m where m.space_id = p_space and m.status = 'active'
    union all
    select null::uuid,
           (select count(distinct coalesce(root_key, msg_key))::int from public.shared_messages where space_id = p_space),
           (select count(*)::int from public.shared_messages where space_id = p_space),
           (select count(*)::int from public.shared_space_members where space_id = p_space and status = 'active');
end;
$$;

create or replace function public.z8l_space_storage(p_space uuid)
returns table (space_bytes_hot bigint, space_bytes_pinned bigint, files int, pinned_files int, bucket_bytes bigint,
               budget_bytes bigint, alert_bytes bigint, evict_trigger_bytes bigint, evict_target_bytes bigint, max_file_bytes bigint)
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  perform public.z8l_require_member(p_space, auth.uid());
  return query
    select coalesce(sum(b.size) filter (where b.space_id = p_space and b.tier = 'hot'), 0)::bigint,
           coalesce(sum(b.size) filter (where b.space_id = p_space and b.tier = 'pinned'), 0)::bigint,
           (count(*) filter (where b.space_id = p_space and b.kind <> 'body' and b.tier <> 'archived'))::int,
           (count(*) filter (where b.space_id = p_space and b.kind <> 'body' and b.tier = 'pinned'))::int,
           coalesce(sum(b.size) filter (where b.tier in ('hot', 'pinned')), 0)::bigint,
           c.budget_bytes, c.alert_bytes, c.evict_trigger_bytes, c.evict_target_bytes, c.max_file_bytes
      from public.shared_storage_config c
      left join public.blobs b on b.committed_at is not null and b.tier in ('hot', 'pinned', 'archived')
     group by c.budget_bytes, c.alert_bytes, c.evict_trigger_bytes, c.evict_target_bytes, c.max_file_bytes;
end;
$$;

create or replace function public.z8l_my_contribution(p_space uuid)
returns table (threads int, messages int, excluded_by_me int, contribute boolean)
language plpgsql
stable
security definer
set search_path = public
as $$
declare me uuid := auth.uid();
  m public.shared_space_members := public.z8l_require_member(p_space, auth.uid());
begin
  return query
    select (select count(distinct coalesce(sm.root_key, sm.msg_key))::int from public.message_sources s
              join public.shared_messages sm on sm.space_id = s.space_id and sm.msg_key = s.msg_key
             where s.space_id = p_space and s.user_id = me),
           (select count(*)::int from public.message_sources s where s.space_id = p_space and s.user_id = me),
           (select count(distinct key)::int from public.shared_overrides o
             where o.space_id = p_space and o.set_by = me and o.mode = 'excluded' and o.key_type = 'message'),
           m.contribute;
end;
$$;

-- Off deletes my sources (the same cleanup as leaving, but I stay a member) and logs activity.
create or replace function public.z8l_space_set_contribute_as(p_user uuid, p_space uuid, p_on boolean)
returns int
language plpgsql
security definer
set search_path = public
as $$
declare
  m public.shared_space_members := public.z8l_require_member(p_space, p_user);
  n int := 0;
begin
  if m.contribute = p_on then return 0; end if;
  update public.shared_space_members set contribute = p_on where space_id = p_space and user_id = p_user;
  if not p_on then
    delete from public.message_sources where space_id = p_space and user_id = p_user;
    get diagnostics n = row_count;
    perform public.z8l_drop_sourceless(p_space);
  end if;
  perform public.z8l_log(p_space, p_user, case when p_on then 'contribute_on' else 'contribute_off' end, null, nullif(n, 0));
  return n;
end;
$$;

create or replace function public.z8l_space_set_contribute(p_space uuid, p_on boolean)
returns int
language sql
security definer
set search_path = public
as $$ select public.z8l_space_set_contribute_as(auth.uid(), p_space, p_on); $$;

-- CS6b impact lines.
create or replace function public.z8l_space_leave_preview(p_space uuid)
returns table (threads_leave int, threads_stay int, messages_leave int, pins_dropped int, is_owner boolean,
               is_last_member boolean, space_bytes bigint, pinned_bytes bigint, space_threads int)
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  me uuid := auth.uid();
  m public.shared_space_members := public.z8l_require_member(p_space, auth.uid());
begin
  return query
  with mine as (
    select sm.msg_key, coalesce(sm.root_key, sm.msg_key) as thread,
           not exists (select 1 from public.message_sources o where o.space_id = s.space_id and o.msg_key = s.msg_key and o.user_id <> me) as only_me
      from public.message_sources s join public.shared_messages sm on sm.space_id = s.space_id and sm.msg_key = s.msg_key
     where s.space_id = p_space and s.user_id = me
  ), thread_state as (
    select t.thread,
           bool_and(t.only_me) and not exists (
             select 1 from public.shared_messages x where x.space_id = p_space and coalesce(x.root_key, x.msg_key) = t.thread
               and not exists (select 1 from mine y where y.msg_key = x.msg_key)) as leaves
      from mine t group by t.thread
  )
  select (select count(*)::int from thread_state where leaves),
         (select count(*)::int from thread_state where not leaves),
         (select count(*)::int from mine where only_me),
         (select count(*)::int from public.shared_pins p where p.space_id = p_space and p.msg_key in (select msg_key from mine where only_me)),
         m.role = 'owner',
         (select count(*) from public.shared_space_members x where x.space_id = p_space and x.status = 'active') = 1,
         (select coalesce(sum(size), 0)::bigint from public.blobs where space_id = p_space and tier in ('hot', 'pinned') and committed_at is not null),
         (select coalesce(sum(size), 0)::bigint from public.blobs where space_id = p_space and tier = 'pinned'),
         (select count(distinct coalesce(root_key, msg_key))::int from public.shared_messages where space_id = p_space);
end;
$$;

-- One transaction: mark left, delete my sources, delete zero-source messages and their pins, queue orphan
-- blobs. An owner must hand over to an active member whose hd is the Space's org_domain; the last member
-- dissolves the Space (every R2 key, pinned included, goes to blob_gc).
create or replace function public.z8l_space_leave_as(p_user uuid, p_space uuid, p_new_owner uuid default null)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  m public.shared_space_members := public.z8l_require_member(p_space, p_user);
  org text;
  others int;
  removed int := 0;
  dropped int := 0;
begin
  select org_domain into org from public.shared_spaces where id = p_space for update;
  select count(*) into others from public.shared_space_members where space_id = p_space and status = 'active' and user_id <> p_user;
  if others = 0 then
    insert into public.blob_gc (r2_key, space_id, reason)
    select public.z8l_blob_key(space_id, sha256, gen, case when tier = 'pinned' then 'pinned' else 'hot' end), space_id, 'dissolve'
      from public.blobs where space_id = p_space
    on conflict (r2_key) do nothing;
    delete from public.shared_spaces where id = p_space;
    return jsonb_build_object('dissolved', true);
  end if;
  if m.role = 'owner' then
    if p_new_owner is null then raise exception 'choose a new owner before you leave' using errcode = '22023'; end if;
    if not exists (select 1 from public.shared_space_members x where x.space_id = p_space and x.user_id = p_new_owner
                    and x.status = 'active' and x.user_id <> p_user) then
      raise exception 'new owner must be an active member' using errcode = '22023';
    end if;
    if public.z8l_hd_of(p_new_owner) is distinct from org then
      raise exception 'new owner must have a % account', org using errcode = '22023';
    end if;
    update public.shared_space_members set role = 'member' where space_id = p_space and user_id = p_user;
    update public.shared_space_members set role = 'owner' where space_id = p_space and user_id = p_new_owner;
    perform public.z8l_log(p_space, p_user, 'owner_changed', p_new_owner);
  end if;
  update public.shared_space_members set status = 'left', left_at = now(), role = 'member' where space_id = p_space and user_id = p_user;
  delete from public.message_sources where space_id = p_space and user_id = p_user;
  get diagnostics removed = row_count;
  dropped := public.z8l_drop_sourceless(p_space);
  perform public.z8l_log(p_space, p_user, 'leave', null, dropped);
  return jsonb_build_object('dissolved', false, 'sources_removed', removed, 'messages_removed', dropped);
end;
$$;

create or replace function public.z8l_space_leave(p_space uuid, p_new_owner uuid default null)
returns jsonb
language sql
security definer
set search_path = public
as $$ select public.z8l_space_leave_as(auth.uid(), p_space, p_new_owner); $$;

create or replace function public.z8l_space_remove_member(p_space uuid, p_user uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare m public.shared_space_members := public.z8l_require_member(p_space, auth.uid());
begin
  if m.role <> 'owner' then raise exception 'only the owner can remove members' using errcode = '42501'; end if;
  if p_user = auth.uid() then raise exception 'use Leave to remove yourself' using errcode = '22023'; end if;
  update public.shared_space_members set status = 'removed', left_at = now() where space_id = p_space and user_id = p_user and status = 'active';
  if not found then raise exception 'not an active member' using errcode = '22023'; end if;
  delete from public.message_sources where space_id = p_space and user_id = p_user;
  perform public.z8l_drop_sourceless(p_space);
  perform public.z8l_log(p_space, auth.uid(), 'removed', p_user);
end;
$$;

-- Optional activity row for "Ask X to loop me in" (the email itself is sent by the user from Gmail).
create or replace function public.z8l_space_log_loop_in(p_space uuid, p_target uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  perform public.z8l_require_member(p_space, auth.uid());
  perform public.z8l_require_member(p_space, p_target);
  perform public.z8l_log(p_space, auth.uid(), 'loop_in_ask', p_target);
end;
$$;

-- ---------------------------------------------------------------------------------------------------
-- Overrides: manual add, exclude, restore
-- ---------------------------------------------------------------------------------------------------
create or replace function public.z8l_override_manual_add_as(p_user uuid, p_space uuid, p_msg_keys text[])
returns int
language plpgsql
security definer
set search_path = public
as $$
declare
  m public.shared_space_members := public.z8l_require_member(p_space, p_user);
  n int;
begin
  if not m.contribute then raise exception 'sharing is off for you in this Space' using errcode = '42501'; end if;
  if p_msg_keys is null or cardinality(p_msg_keys) = 0 or cardinality(p_msg_keys) > 200 then
    raise exception 'between 1 and 200 messages' using errcode = '22023';
  end if;
  insert into public.shared_overrides (space_id, key_type, key, mode, set_by)
  select p_space, 'message', k, 'manual_add', p_user from unnest(p_msg_keys) k
   where k ~ '^[0-9a-f]{64}$' and not public.z8l_key_excluded(p_space, array[k])
  on conflict do nothing;
  get diagnostics n = row_count;
  return n;
end;
$$;

-- Exclude deletes shared rows, sources, pins and attachments for everyone, queues orphan blobs, blocks
-- re-sharing (including replies by in_reply_to_key / root_key) and writes a setter-only label.
-- p_items: [{"key_type":"message"|"thread","key":"<hex64>","label":"subject","sender":"name","sent_at":"..."}]
create or replace function public.z8l_override_exclude_as(p_user uuid, p_space uuid, p_items jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  m public.shared_space_members := public.z8l_require_member(p_space, p_user);
  it jsonb;
  kt text;
  k text;
  keys text[] := '{}';
  n_rows int := 0;
  removed int := 0;
begin
  if jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 or jsonb_array_length(p_items) > 500 then
    raise exception 'between 1 and 500 items' using errcode = '22023';
  end if;
  for it in select * from jsonb_array_elements(p_items) loop
    kt := it ->> 'key_type';
    k := it ->> 'key';
    if kt not in ('message', 'thread') or k !~ '^[0-9a-f]{64}$' then raise exception 'bad override key' using errcode = '22023'; end if;
    insert into public.shared_overrides (space_id, key_type, key, mode, set_by) values (p_space, kt, k, 'excluded', p_user)
    on conflict (space_id, key_type, key, set_by) do update set mode = 'excluded', set_at = now();
    delete from public.shared_overrides where space_id = p_space and key = k and mode = 'manual_add' and set_by = p_user and key_type = kt;
    if it ? 'label' or it ? 'sender' then
      insert into public.shared_override_labels (space_id, key, set_by, label, sender, sent_at)
      values (p_space, k, p_user, left(it ->> 'label', 200), left(it ->> 'sender', 200), (it ->> 'sent_at')::timestamptz)
      on conflict (space_id, key, set_by) do update set label = excluded.label, sender = excluded.sender, sent_at = excluded.sent_at;
    end if;
    keys := keys || k;
    if kt = 'message' then n_rows := n_rows + 1; end if;
  end loop;
  delete from public.shared_messages sm
   where sm.space_id = p_space
     and (sm.msg_key = any (keys) or sm.root_key = any (keys) or sm.in_reply_to_key = any (keys));
  get diagnostics removed = row_count;
  perform public.z8l_gc_orphans(p_space);
  -- the activity feed shows the count, never the subject
  perform public.z8l_log(p_space, p_user, 'exclude', null, greatest(n_rows, 1), jsonb_build_object('removed', removed));
  return jsonb_build_object('excluded', jsonb_array_length(p_items), 'removed', removed);
end;
$$;

-- Restore deletes only that setter's rows and label. While anyone else's excluded row exists the key stays blocked.
create or replace function public.z8l_override_restore_as(p_user uuid, p_space uuid, p_key text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare n int;
begin
  perform public.z8l_require_member(p_space, p_user);
  delete from public.shared_overrides where space_id = p_space and key = p_key and set_by = p_user and mode = 'excluded';
  get diagnostics n = row_count;
  delete from public.shared_override_labels where space_id = p_space and key = p_key and set_by = p_user;
  if n > 0 then perform public.z8l_log(p_space, p_user, 'restore', null, 1); end if;
  return jsonb_build_object('restored', n, 'still_blocked', public.z8l_key_excluded(p_space, array[p_key]));
end;
$$;

create or replace function public.z8l_override_manual_add(p_space uuid, p_msg_keys text[])
returns int language sql security definer set search_path = public
as $$ select public.z8l_override_manual_add_as(auth.uid(), p_space, p_msg_keys); $$;
create or replace function public.z8l_override_exclude(p_space uuid, p_items jsonb)
returns jsonb language sql security definer set search_path = public
as $$ select public.z8l_override_exclude_as(auth.uid(), p_space, p_items); $$;
create or replace function public.z8l_override_restore(p_space uuid, p_key text)
returns jsonb language sql security definer set search_path = public
as $$ select public.z8l_override_restore_as(auth.uid(), p_space, p_key); $$;

-- ---------------------------------------------------------------------------------------------------
-- Storage: nightly 90-day archive and eviction near the free-tier cap
-- ---------------------------------------------------------------------------------------------------

-- Blobs past expires_at are archived with reason ttl. Subject, people and date stay (Decision 5); the
-- 180-character snippet goes with the body.
create or replace function public.z8l_archive_expired()
returns int
language plpgsql
security definer
set search_path = public
as $$
declare
  n int := 0;
  r record;
begin
  create temporary table if not exists z8l_archived_now (id uuid, space_id uuid, kind text, sha256 text, gen int) on commit drop;
  truncate z8l_archived_now;
  with done as (
    update public.blobs set tier = 'archived', archived_reason = 'ttl', archived_at = now()
     where tier = 'hot' and expires_at <= now()
    returning id, space_id, kind, sha256, gen
  )
  insert into z8l_archived_now select * from done;
  get diagnostics n = row_count;
  update public.shared_messages sm set snippet = null
   where sm.body_blob in (select id from z8l_archived_now where kind = 'body') and sm.snippet is not null;
  insert into public.blob_gc (r2_key, space_id, reason)
  select public.z8l_blob_key(space_id, sha256, gen, 'hot'), space_id, 'ttl' from z8l_archived_now
  on conflict (r2_key) do nothing;
  for r in select space_id, count(*)::int c from z8l_archived_now group by space_id loop
    perform public.z8l_log(r.space_id, null, 'archived', null, r.c, jsonb_build_object('reason', 'ttl'));
  end loop;
  return n;
end;
$$;

-- Evict the oldest hot blobs, attachments before bodies, until the bucket is back under the target.
-- Never pinned blobs, never anything uploaded inside the 24-hour floor. Returns bytes freed.
create or replace function public.z8l_storage_evict()
returns bigint
language plpgsql
security definer
set search_path = public
as $$
declare
  c public.shared_storage_config;
  total bigint;
  need bigint;
  freed bigint := 0;
  r record;
begin
  select * into c from public.shared_storage_config where id;
  select coalesce(sum(size), 0) into total from public.blobs where tier in ('hot', 'pinned') and committed_at is not null;
  if total <= c.evict_trigger_bytes then return 0; end if;
  need := total - c.evict_target_bytes;
  create temporary table if not exists z8l_evicted_now (id uuid, space_id uuid, kind text, sha256 text, gen int, size bigint) on commit drop;
  truncate z8l_evicted_now;
  for r in
    select id, space_id, kind, sha256, gen, size from public.blobs
     where tier = 'hot' and committed_at is not null and uploaded_at < now() - c.eviction_floor
     order by (kind = 'body'), uploaded_at, size desc
  loop
    exit when freed >= need;
    insert into z8l_evicted_now values (r.id, r.space_id, r.kind, r.sha256, r.gen, r.size);
    freed := freed + r.size;
  end loop;
  update public.blobs set tier = 'archived', archived_reason = 'storage', archived_at = now()
   where id in (select id from z8l_evicted_now);
  update public.shared_messages set snippet = null
   where body_blob in (select id from z8l_evicted_now where kind = 'body') and snippet is not null;
  insert into public.blob_gc (r2_key, space_id, reason)
  select public.z8l_blob_key(space_id, sha256, gen, 'hot'), space_id, 'storage' from z8l_evicted_now
  on conflict (r2_key) do nothing;
  for r in select space_id, count(*)::int n, sum(size)::bigint b from z8l_evicted_now group by space_id loop
    perform public.z8l_log(r.space_id, null, 'evicted', null, r.n, jsonb_build_object('reason', 'storage', 'bytes', r.b));
  end loop;
  return freed;
end;
$$;

-- ---------------------------------------------------------------------------------------------------
-- Share pipeline (service role only, called by the spaces-share Edge Function after R2 work)
-- ---------------------------------------------------------------------------------------------------

-- p_items: [{"msg_key", "root_key"?, "in_reply_to_key"?, "reason":"rule"|"manual",
--            "body":{"sha256","size","enc"}?, "attachments":[{"idx","sha256","plain_sha256","size","enc","mime","kind"}]}]
-- Returns per item: {"msg_key","status":"have"|"upload"|"refused","reason"?, "body":{blob_id,key,gen,put}?, "attachments":[...]}
create or replace function public.z8l_share_plan_as(p_user uuid, p_space uuid, p_items jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  m public.shared_space_members := public.z8l_require_member(p_space, p_user);
  c public.shared_storage_config;
  it jsonb;
  att jsonb;
  out jsonb := '[]';
  res jsonb;
  atts jsonb;
  msg_bytes bigint;
  used bigint;
  existing uuid;
  b public.blobs;
  next_gen int;
  bid uuid;
begin
  if not m.contribute then raise exception 'sharing is off for you in this Space' using errcode = '42501'; end if;
  if jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) > 50 then
    raise exception 'items must be an array of at most 50' using errcode = '22023';
  end if;
  select * into c from public.shared_storage_config where id;
  perform public.z8l_storage_evict();
  select coalesce(bytes, 0) into used from public.shared_upload_budget where user_id = p_user and day = (now() at time zone 'utc')::date;
  used := coalesce(used, 0);
  for it in select * from jsonb_array_elements(p_items) loop
    if coalesce(it ->> 'msg_key', '') !~ '^[0-9a-f]{64}$' then raise exception 'bad msg_key' using errcode = '22023'; end if;
    if public.z8l_key_excluded(p_space, array_remove(array[it ->> 'msg_key', it ->> 'root_key', it ->> 'in_reply_to_key'], null)) then
      out := out || jsonb_build_object('msg_key', it ->> 'msg_key', 'status', 'refused', 'reason', 'excluded');
      continue;
    end if;
    if coalesce(it ->> 'reason', 'rule') = 'manual' and not exists (
      select 1 from public.shared_overrides o where o.space_id = p_space and o.key_type = 'message'
         and o.key = it ->> 'msg_key' and o.mode = 'manual_add' and o.set_by = p_user) then
      out := out || jsonb_build_object('msg_key', it ->> 'msg_key', 'status', 'refused', 'reason', 'not_added');
      continue;
    end if;
    if exists (select 1 from public.shared_messages where space_id = p_space and msg_key = it ->> 'msg_key') then
      out := out || jsonb_build_object('msg_key', it ->> 'msg_key', 'status', 'have');
      continue;
    end if;
    msg_bytes := coalesce((it -> 'body' ->> 'size')::bigint, 0)
      + coalesce((select sum((a ->> 'size')::bigint) from jsonb_array_elements(coalesce(it -> 'attachments', '[]')) a
                   where (a ->> 'size')::bigint <= c.max_file_bytes), 0);
    if msg_bytes > c.max_message_bytes then
      out := out || jsonb_build_object('msg_key', it ->> 'msg_key', 'status', 'refused', 'reason', 'too_large');
      continue;
    end if;
    res := jsonb_build_object('msg_key', it ->> 'msg_key', 'status', 'upload');
    -- body
    if it ? 'body' and jsonb_typeof(it -> 'body') = 'object' then
      if (it -> 'body' ->> 'size')::bigint > c.max_file_bytes then
        out := out || jsonb_build_object('msg_key', it ->> 'msg_key', 'status', 'refused', 'reason', 'too_large');
        continue;
      end if;
      select * into b from public.blobs where space_id = p_space and sha256 = it -> 'body' ->> 'sha256'
        and tier <> 'archived' and committed_at is not null order by gen desc limit 1;
      if b.id is not null then
        res := res || jsonb_build_object('body', jsonb_build_object('blob_id', b.id, 'have', true));
      else
        if used + (it -> 'body' ->> 'size')::bigint > c.daily_user_bytes then
          out := out || jsonb_build_object('msg_key', it ->> 'msg_key', 'status', 'refused', 'reason', 'budget');
          continue;
        end if;
        select coalesce(max(gen), 0) + 1 into next_gen from public.blobs where space_id = p_space and sha256 = it -> 'body' ->> 'sha256';
        insert into public.blobs (space_id, kind, sha256, gen, enc, size, mime, uploaded_by)
        values (p_space, 'body', it -> 'body' ->> 'sha256', next_gen, coalesce(it -> 'body' ->> 'enc', 'gzip'),
                (it -> 'body' ->> 'size')::bigint, 'application/json', p_user)
        returning id into bid;
        used := used + (it -> 'body' ->> 'size')::bigint;
        res := res || jsonb_build_object('body', jsonb_build_object('blob_id', bid, 'have', false,
                 'key', public.z8l_blob_key(p_space, it -> 'body' ->> 'sha256', next_gen, 'hot')));
      end if;
    end if;
    -- attachments: dedupe by plain_sha256 in Postgres, never by probing R2
    atts := '[]';
    for att in select * from jsonb_array_elements(coalesce(it -> 'attachments', '[]')) loop
      if (att ->> 'size')::bigint > c.max_file_bytes then
        atts := atts || jsonb_build_object('idx', (att ->> 'idx')::int, 'skipped', 'too_large');
        continue;
      end if;
      existing := null;
      select id into existing from public.blobs
       where space_id = p_space and kind <> 'body' and tier <> 'archived' and committed_at is not null
         and (plain_sha256 = att ->> 'plain_sha256' or sha256 = att ->> 'sha256')
       order by gen desc limit 1;
      if existing is not null then
        atts := atts || jsonb_build_object('idx', (att ->> 'idx')::int, 'blob_id', existing, 'have', true);
        continue;
      end if;
      if used + (att ->> 'size')::bigint > c.daily_user_bytes then
        atts := atts || jsonb_build_object('idx', (att ->> 'idx')::int, 'skipped', 'budget');
        continue;
      end if;
      select coalesce(max(gen), 0) + 1 into next_gen from public.blobs where space_id = p_space and sha256 = att ->> 'sha256';
      insert into public.blobs (space_id, kind, sha256, plain_sha256, gen, enc, size, mime, uploaded_by)
      values (p_space, case when att ->> 'kind' = 'inline' then 'inline' else 'attachment' end, att ->> 'sha256', att ->> 'plain_sha256',
              next_gen, coalesce(att ->> 'enc', 'none'), (att ->> 'size')::bigint, left(att ->> 'mime', 200), p_user)
      returning id into bid;
      used := used + (att ->> 'size')::bigint;
      atts := atts || jsonb_build_object('idx', (att ->> 'idx')::int, 'blob_id', bid, 'have', false,
                'key', public.z8l_blob_key(p_space, att ->> 'sha256', next_gen, 'hot'));
    end loop;
    out := out || (res || jsonb_build_object('attachments', atts));
  end loop;
  insert into public.shared_upload_budget (user_id, day, bytes) values (p_user, (now() at time zone 'utc')::date, used)
  on conflict (user_id, day) do update set bytes = excluded.bytes;
  return out;
end;
$$;

-- Commit rows after the Edge Function has HEAD-verified each uploaded key. Re-checks membership, contribute,
-- exclusions, the 90-day window, internal-only (never shared, even by hand), then per-message eligibility
-- (rule: a From/To/Cc address matches the Space's people rules; manual: this contributor's manual_add row
-- for the exact msg_key). First writer wins on the message row; later contributors only add a source.
-- p_rows: [{msg_key, in_reply_to_key, root_key, subject, from_addr, from_name, to_addrs[], cc_addrs[], sent_at,
--           snippet, reason, body_blob, attachments:[{idx, filename, mime, size, blob_id, skipped_reason}]}]
create or replace function public.z8l_share_commit_as(p_user uuid, p_space uuid, p_rows jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  m public.shared_space_members := public.z8l_require_member(p_space, p_user);
  s public.shared_spaces;
  c public.shared_storage_config;
  r jsonb;
  a jsonb;
  addrs text[];
  reason text;
  sent timestamptz;
  ok boolean;
  out jsonb := '[]';
  committed int := 0;
  manual int := 0;
  body uuid;
  att_blob uuid;
begin
  if not m.contribute then raise exception 'sharing is off for you in this Space' using errcode = '42501'; end if;
  if jsonb_typeof(p_rows) <> 'array' or jsonb_array_length(p_rows) > 50 then
    raise exception 'rows must be an array of at most 50' using errcode = '22023';
  end if;
  select * into s from public.shared_spaces where id = p_space;
  select * into c from public.shared_storage_config where id;
  for r in select * from jsonb_array_elements(p_rows) loop
    reason := coalesce(r ->> 'reason', 'rule');
    if coalesce(r ->> 'msg_key', '') !~ '^[0-9a-f]{64}$' or reason not in ('rule', 'manual') then
      raise exception 'bad row' using errcode = '22023';
    end if;
    if r ? 'bcc_addrs' or r ? 'bcc' then
      out := out || jsonb_build_object('msg_key', r ->> 'msg_key', 'status', 'refused', 'reason', 'bcc');
      continue;
    end if;
    if public.z8l_key_excluded(p_space, array_remove(array[r ->> 'msg_key', r ->> 'root_key', r ->> 'in_reply_to_key'], null)) then
      out := out || jsonb_build_object('msg_key', r ->> 'msg_key', 'status', 'refused', 'reason', 'excluded');
      continue;
    end if;
    sent := (r ->> 'sent_at')::timestamptz;
    if sent is null or sent < now() - c.share_window or sent > now() + interval '1 day' then
      out := out || jsonb_build_object('msg_key', r ->> 'msg_key', 'status', 'refused', 'reason', 'window');
      continue;
    end if;
    addrs := array_remove(array[lower(r ->> 'from_addr')]
      || coalesce((select array_agg(lower(x)) from jsonb_array_elements_text(coalesce(r -> 'to_addrs', '[]')) x), '{}')
      || coalesce((select array_agg(lower(x)) from jsonb_array_elements_text(coalesce(r -> 'cc_addrs', '[]')) x), '{}'), null);
    -- Internal team mail is a hard refusal for rule matches and manual adds alike.
    if not exists (select 1 from unnest(addrs) x where not public.z8l_in_domain(x, s.org_domain)) then
      out := out || jsonb_build_object('msg_key', r ->> 'msg_key', 'status', 'refused', 'reason', 'internal_only');
      continue;
    end if;
    if reason = 'manual' then
      ok := exists (select 1 from public.shared_overrides o where o.space_id = p_space and o.key_type = 'message'
                     and o.key = r ->> 'msg_key' and o.mode = 'manual_add' and o.set_by = p_user);
      if not ok then
        out := out || jsonb_build_object('msg_key', r ->> 'msg_key', 'status', 'refused', 'reason', 'not_added');
        continue;
      end if;
    else
      ok := exists (select 1 from unnest(addrs) x where public.z8l_addr_included(s.rules, x) and not public.z8l_addr_excluded(s.rules, x));
      if not ok then
        out := out || jsonb_build_object('msg_key', r ->> 'msg_key', 'status', 'refused', 'reason', 'no_rule_match');
        continue;
      end if;
    end if;
    if not exists (select 1 from public.shared_messages where space_id = p_space and msg_key = r ->> 'msg_key') then
      body := nullif(r ->> 'body_blob', '')::uuid;
      if body is not null and not exists (select 1 from public.blobs where id = body and space_id = p_space and kind = 'body'
                                            and tier <> 'archived' and (committed_at is not null or uploaded_by = p_user)) then
        out := out || jsonb_build_object('msg_key', r ->> 'msg_key', 'status', 'refused', 'reason', 'bad_blob');
        continue;
      end if;
      update public.blobs set committed_at = coalesce(committed_at, now()) where id = body;
      insert into public.shared_messages (space_id, msg_key, in_reply_to_key, root_key, subject, from_addr, from_name,
                                          to_addrs, cc_addrs, sent_at, snippet, body_blob, attachment_count, first_contributor)
      values (p_space, r ->> 'msg_key', nullif(r ->> 'in_reply_to_key', ''), nullif(r ->> 'root_key', ''),
              left(r ->> 'subject', 300), lower(r ->> 'from_addr'), left(r ->> 'from_name', 200),
              coalesce((select array_agg(lower(x)) from jsonb_array_elements_text(coalesce(r -> 'to_addrs', '[]')) x), '{}'),
              coalesce((select array_agg(lower(x)) from jsonb_array_elements_text(coalesce(r -> 'cc_addrs', '[]')) x), '{}'),
              sent, left(r ->> 'snippet', 180), body, jsonb_array_length(coalesce(r -> 'attachments', '[]')), p_user)
      on conflict (space_id, msg_key) do nothing;
      for a in select * from jsonb_array_elements(coalesce(r -> 'attachments', '[]')) loop
        att_blob := nullif(a ->> 'blob_id', '')::uuid;
        if att_blob is not null and not exists (select 1 from public.blobs where id = att_blob and space_id = p_space and kind <> 'body'
                                                 and tier <> 'archived' and (committed_at is not null or uploaded_by = p_user)) then
          att_blob := null;
        end if;
        update public.blobs set committed_at = coalesce(committed_at, now()) where id = att_blob;
        insert into public.shared_attachments (space_id, msg_key, idx, filename, mime, size, blob_id, skipped_reason)
        values (p_space, r ->> 'msg_key', (a ->> 'idx')::int, left(coalesce(a ->> 'filename', 'file'), 300), left(a ->> 'mime', 200),
                coalesce((a ->> 'size')::bigint, 0), att_blob,
                case when att_blob is null then coalesce(nullif(a ->> 'skipped_reason', ''), 'error') end)
        on conflict do nothing;
      end loop;
    end if;
    insert into public.message_sources (space_id, msg_key, user_id, reason) values (p_space, r ->> 'msg_key', p_user, reason)
    on conflict (space_id, msg_key, user_id) do update set reason = case when message_sources.reason = 'manual' or excluded.reason = 'manual' then 'manual' else 'rule' end;
    committed := committed + 1;
    if reason = 'manual' then manual := manual + 1; end if;
    out := out || jsonb_build_object('msg_key', r ->> 'msg_key', 'status', 'committed');
  end loop;
  if manual > 0 then perform public.z8l_log(p_space, p_user, 'manual_add', null, manual); end if;
  return jsonb_build_object('committed', committed, 'rows', out);
end;
$$;

-- Removes the caller's copy (Trash, Gmail delete, rule change). Messages left with no source go.
create or replace function public.z8l_unshare_as(p_user uuid, p_space uuid, p_msg_keys text[])
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  n int;
  dropped int;
begin
  perform public.z8l_require_member(p_space, p_user);
  delete from public.message_sources where space_id = p_space and user_id = p_user and msg_key = any (coalesce(p_msg_keys, '{}'));
  get diagnostics n = row_count;
  dropped := public.z8l_drop_sourceless(p_space);
  return jsonb_build_object('unshared', n, 'removed', dropped);
end;
$$;

-- /read: live membership and tier. Returns key for live blobs, or archived with its reason.
create or replace function public.z8l_read_as(p_user uuid, p_space uuid, p_blob_ids uuid[])
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
begin
  perform public.z8l_require_member(p_space, p_user);
  if cardinality(coalesce(p_blob_ids, '{}')) > 20 then raise exception 'at most 20 blobs' using errcode = '22023'; end if;
  return coalesce((
    select jsonb_agg(case
      when b.tier = 'archived' or (b.tier = 'hot' and b.expires_at <= now()) then
        jsonb_build_object('blob_id', b.id, 'status', 'archived', 'reason', coalesce(b.archived_reason, 'ttl'))
      when b.committed_at is null then jsonb_build_object('blob_id', b.id, 'status', 'missing')
      else jsonb_build_object('blob_id', b.id, 'status', 'ok', 'key', public.z8l_blob_key(b.space_id, b.sha256, b.gen, b.tier),
                              'enc', b.enc, 'size', b.size, 'mime', b.mime, 'sha256', b.sha256)
      end)
      from public.blobs b where b.space_id = p_space and b.id = any (p_blob_ids)), '[]'::jsonb);
end;
$$;

-- Uploads this contributor has planned but not committed, so the Edge Function can HEAD-verify each key
-- (exists, right size, right checksum) before the commit step marks it committed.
create or replace function public.z8l_blob_pending_as(p_user uuid, p_space uuid, p_blob_ids uuid[])
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
begin
  perform public.z8l_require_member(p_space, p_user);
  if cardinality(coalesce(p_blob_ids, '{}')) > 600 then raise exception 'too many blobs' using errcode = '22023'; end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object('blob_id', b.id, 'key', public.z8l_blob_key(b.space_id, b.sha256, b.gen, 'hot'),
                                        'size', b.size, 'sha256', b.sha256))
      from public.blobs b
     where b.space_id = p_space and b.id = any (p_blob_ids) and b.committed_at is null and b.uploaded_by = p_user), '[]'::jsonb);
end;
$$;

-- Which R2 copies a pin needs. p_blob null = the whole message (body and files). Refuses archived or nearly
-- expired items (within an hour of expiry), and new pins once pinned bytes pass the pin limit.
create or replace function public.z8l_pin_targets(p_space uuid, p_msg_key text, p_blob uuid)
returns setof public.blobs
language sql
stable
security definer
set search_path = public
as $$
  select b.* from public.blobs b
   where b.space_id = p_space and b.committed_at is not null
     and case when p_blob is not null then b.id = p_blob and b.id in (
                select body_blob from public.shared_messages where space_id = p_space and msg_key = p_msg_key
                union select blob_id from public.shared_attachments where space_id = p_space and msg_key = p_msg_key)
              else b.id in (
                select body_blob from public.shared_messages where space_id = p_space and msg_key = p_msg_key
                union select blob_id from public.shared_attachments where space_id = p_space and msg_key = p_msg_key) end;
$$;

create or replace function public.z8l_pin_plan_as(p_user uuid, p_space uuid, p_msg_key text, p_blob uuid default null)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  c public.shared_storage_config;
  pinned bigint;
  copies jsonb;
begin
  perform public.z8l_require_member(p_space, p_user);
  select * into c from public.shared_storage_config where id;
  if not exists (select 1 from public.shared_messages where space_id = p_space and msg_key = p_msg_key) then
    return jsonb_build_object('status', 'error', 'reason', 'not_found');
  end if;
  if p_blob is not null and not exists (select 1 from public.z8l_pin_targets(p_space, p_msg_key, p_blob)) then
    return jsonb_build_object('status', 'error', 'reason', 'not_found');
  end if;
  if exists (select 1 from public.z8l_pin_targets(p_space, p_msg_key, p_blob) t
              where t.tier = 'archived' or (t.tier = 'hot' and t.expires_at <= now() + interval '1 hour')) then
    return jsonb_build_object('status', 'archived');
  end if;
  select coalesce(sum(size), 0) into pinned from public.blobs where tier = 'pinned';
  if pinned >= c.pin_limit_bytes then return jsonb_build_object('status', 'error', 'reason', 'pin_limit'); end if;
  select coalesce(jsonb_agg(jsonb_build_object('blob_id', t.id,
           'from_key', public.z8l_blob_key(t.space_id, t.sha256, t.gen, 'hot'),
           'to_key', public.z8l_blob_key(t.space_id, t.sha256, t.gen, 'pinned'))), '[]')
    into copies
    from public.z8l_pin_targets(p_space, p_msg_key, p_blob) t where t.tier = 'hot';
  return jsonb_build_object('status', 'ok', 'copies', copies);
end;
$$;

-- After the R2 copies to pinned/ succeeded: record the pin and move the blobs to tier pinned.
create or replace function public.z8l_pin_as(p_user uuid, p_space uuid, p_msg_key text, p_blob uuid default null)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  plan jsonb := public.z8l_pin_plan_as(p_user, p_space, p_msg_key, p_blob);
begin
  if plan ->> 'status' <> 'ok' then return plan; end if;
  insert into public.shared_pins (space_id, msg_key, blob_id, pinned_by) values (p_space, p_msg_key, p_blob, p_user)
  on conflict do nothing;
  update public.blobs set tier = 'pinned', pinned_at = now()
   where id in (select id from public.z8l_pin_targets(p_space, p_msg_key, p_blob)) and tier = 'hot';
  perform public.z8l_log(p_space, p_user, 'pin', null, 1, jsonb_build_object('file', p_blob is not null));
  return jsonb_build_object('status', 'pinned', 'copied', plan -> 'copies');
end;
$$;

-- Which blobs drop out of pinned/ when this pin goes (no other pin references them). Each is copied back
-- to objects/ under a new generation, which gives it a fresh 90 days.
create or replace function public.z8l_unpin_plan_as(p_user uuid, p_space uuid, p_msg_key text, p_blob uuid default null)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  pin_id uuid;
  copies jsonb;
begin
  perform public.z8l_require_member(p_space, p_user);
  select id into pin_id from public.shared_pins
   where space_id = p_space and msg_key = p_msg_key and blob_id is not distinct from p_blob;
  if pin_id is null then return jsonb_build_object('status', 'error', 'reason', 'not_pinned'); end if;
  select coalesce(jsonb_agg(jsonb_build_object('blob_id', t.id,
           'from_key', public.z8l_blob_key(t.space_id, t.sha256, t.gen, 'pinned'),
           'to_key', public.z8l_blob_key(t.space_id, t.sha256,
                      (select coalesce(max(x.gen), 0) + 1 from public.blobs x where x.space_id = t.space_id and x.sha256 = t.sha256), 'hot'),
           'gen', (select coalesce(max(x.gen), 0) + 1 from public.blobs x where x.space_id = t.space_id and x.sha256 = t.sha256))), '[]')
    into copies
    from public.z8l_pin_targets(p_space, p_msg_key, p_blob) t
   where t.tier = 'pinned' and public.z8l_blob_pin_count(t.id) <= 1;
  return jsonb_build_object('status', 'ok', 'copies', copies);
end;
$$;

-- After the copies back to objects/ succeeded: drop the pin, re-heat the blobs with a fresh 90 days and queue
-- the old pinned/ keys for deletion.
create or replace function public.z8l_unpin_as(p_user uuid, p_space uuid, p_msg_key text, p_blob uuid default null)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  plan jsonb := public.z8l_unpin_plan_as(p_user, p_space, p_msg_key, p_blob);
  cp jsonb;
begin
  if plan ->> 'status' <> 'ok' then return plan; end if;
  delete from public.shared_pins where space_id = p_space and msg_key = p_msg_key and blob_id is not distinct from p_blob;
  for cp in select * from jsonb_array_elements(plan -> 'copies') loop
    insert into public.blob_gc (r2_key, space_id, reason) values (cp ->> 'from_key', p_space, 'unpin') on conflict (r2_key) do nothing;
    update public.blobs set tier = 'hot', pinned_at = null, gen = (cp ->> 'gen')::int, uploaded_at = now(),
                            expires_at = now() + interval '90 days'
     where id = (cp ->> 'blob_id')::uuid;
  end loop;
  perform public.z8l_log(p_space, p_user, 'unpin', null, 1, jsonb_build_object('file', p_blob is not null));
  return jsonb_build_object('status', 'unpinned', 'copied', plan -> 'copies');
end;
$$;

-- blob_gc drain: claim a batch (attempts bumped), then report deleted keys.
create or replace function public.z8l_blob_gc_next(p_limit int default 100)
returns setof text
language sql
security definer
set search_path = public
as $$
  update public.blob_gc g set attempts = attempts + 1
   where g.r2_key in (select r2_key from public.blob_gc where attempts < 10 order by enqueued_at limit least(greatest(p_limit, 1), 1000))
  returning g.r2_key;
$$;

create or replace function public.z8l_blob_gc_done(p_keys text[])
returns int
language plpgsql
security definer
set search_path = public
as $$
declare n int;
begin
  delete from public.blob_gc where r2_key = any (coalesce(p_keys, '{}'));
  get diagnostics n = row_count;
  return n;
end;
$$;

-- Nightly upkeep in SQL: expire invites, archive aged-out blobs, evict near the cap, prune tombstones,
-- drop orphan uncommitted blobs and old budget rows.
create or replace function public.z8l_spaces_nightly()
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  archived int;
  freed bigint;
  sid uuid;
begin
  perform public.z8l_expire_invites(null);
  archived := public.z8l_archive_expired();
  freed := public.z8l_storage_evict();
  delete from public.shared_tombstones where deleted_at < now() - interval '30 days';
  delete from public.shared_upload_budget where day < (now() at time zone 'utc')::date - 7;
  for sid in select id from public.shared_spaces loop
    perform public.z8l_gc_orphans(sid);
  end loop;
  return jsonb_build_object('archived', archived, 'freed', freed);
end;
$$;

-- ---------------------------------------------------------------------------------------------------
-- Function grants
-- ---------------------------------------------------------------------------------------------------
do $$
declare f text;
begin
  -- authenticated (PostgREST): membership, invites, stats, overrides
  foreach f in array array[
    'z8l_org_roster()', 'z8l_space_create(text, jsonb, int, text)', 'z8l_space_set_rules(uuid, jsonb, text)',
    'z8l_space_invite(uuid, text[])', 'z8l_space_invite_all(uuid)', 'z8l_space_invite_preview(uuid)',
    'z8l_space_accept_invite(uuid, int)', 'z8l_space_decline_invite(uuid)', 'z8l_space_invite_resend(uuid)',
    'z8l_space_invite_revoke(uuid)', 'z8l_space_stats(uuid)', 'z8l_space_storage(uuid)', 'z8l_my_contribution(uuid)',
    'z8l_space_set_contribute(uuid, boolean)', 'z8l_space_leave_preview(uuid)', 'z8l_space_leave(uuid, uuid)',
    'z8l_space_remove_member(uuid, uuid)', 'z8l_space_log_loop_in(uuid, uuid)', 'z8l_override_manual_add(uuid, text[])',
    'z8l_override_exclude(uuid, jsonb)', 'z8l_override_restore(uuid, text)'] loop
    execute format('revoke all on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated, service_role', f);
  end loop;
  -- service role only (spaces-share Edge Function and cron)
  foreach f in array array[
    'z8l_space_set_contribute_as(uuid, uuid, boolean)', 'z8l_space_leave_as(uuid, uuid, uuid)',
    'z8l_override_manual_add_as(uuid, uuid, text[])', 'z8l_override_exclude_as(uuid, uuid, jsonb)',
    'z8l_override_restore_as(uuid, uuid, text)', 'z8l_archive_expired()', 'z8l_storage_evict()',
    'z8l_share_plan_as(uuid, uuid, jsonb)', 'z8l_share_commit_as(uuid, uuid, jsonb)', 'z8l_unshare_as(uuid, uuid, text[])',
    'z8l_read_as(uuid, uuid, uuid[])', 'z8l_blob_pending_as(uuid, uuid, uuid[])', 'z8l_pin_targets(uuid, text, uuid)', 'z8l_pin_plan_as(uuid, uuid, text, uuid)',
    'z8l_pin_as(uuid, uuid, text, uuid)', 'z8l_unpin_plan_as(uuid, uuid, text, uuid)', 'z8l_unpin_as(uuid, uuid, text, uuid)',
    'z8l_blob_gc_next(int)', 'z8l_blob_gc_done(text[])', 'z8l_spaces_nightly()', 'z8l_touch_server_updated()'] loop
    execute format('revoke all on function public.%s from public, anon, authenticated', f);
    execute format('grant execute on function public.%s to service_role', f);
  end loop;
end
$$;

-- ---------------------------------------------------------------------------------------------------
-- Cron: nightly upkeep in SQL, and a blob_gc drain through spaces-share (DeleteObject is free). The drain
-- posts {"cron":"gc"} with the ingest key from Vault, the same pattern as scheduled-mail. It stays a no-op
-- until the vault secrets spaces_share_function_url, spaces_share_ingest_key and spaces_share_apikey exist.
-- ---------------------------------------------------------------------------------------------------
create schema if not exists spaces_share;
revoke all on schema spaces_share from public, anon, authenticated;

do $$
begin
  if to_regnamespace('net') is null or to_regnamespace('vault') is null then
    raise notice 'pg_net or vault missing: blob_gc drain cron not installed';
    return;
  end if;
  execute $fn$
    create or replace function spaces_share.invoke_gc()
    returns void
    language plpgsql
    security definer
    set search_path = vault, net, public
    as $body$
    declare
      fn_url text;
      ingest text;
      api_key text;
    begin
      if not exists (select 1 from public.blob_gc where attempts < 10) then return; end if;
      select decrypted_secret into fn_url from vault.decrypted_secrets where name = 'spaces_share_function_url';
      select decrypted_secret into ingest from vault.decrypted_secrets where name = 'spaces_share_ingest_key';
      select decrypted_secret into api_key from vault.decrypted_secrets where name = 'spaces_share_apikey';
      if fn_url is null or ingest is null or api_key is null then return; end if;
      perform net.http_post(
        url := fn_url || '/gc',
        headers := jsonb_build_object('Content-Type', 'application/json', 'apikey', api_key, 'Authorization', 'Bearer ' || ingest),
        body := '{"cron":"gc"}'::jsonb
      );
    end;
    $body$
  $fn$;
  execute 'revoke all on function spaces_share.invoke_gc() from public, anon, authenticated';
end
$$;

do $$
begin
  if to_regclass('cron.job') is null then
    raise notice 'pg_cron missing: Collaborative Spaces cron jobs not scheduled';
    return;
  end if;
  if exists (select 1 from cron.job where jobname = 'z8l-spaces-nightly') then perform cron.unschedule('z8l-spaces-nightly'); end if;
  perform cron.schedule('z8l-spaces-nightly', '17 9 * * *', 'select public.z8l_spaces_nightly()');
  if exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'spaces_share' and p.proname = 'invoke_gc') then
    if exists (select 1 from cron.job where jobname = 'z8l-spaces-gc') then perform cron.unschedule('z8l-spaces-gc'); end if;
    perform cron.schedule('z8l-spaces-gc', '*/10 * * * *', 'select spaces_share.invoke_gc()');
  end if;
end
$$;
