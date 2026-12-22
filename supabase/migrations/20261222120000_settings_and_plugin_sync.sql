-- z8l settings sync and non-secret plugin config sync.
-- Additive only. Reuses the spaces-session JWT: RLS keys on auth.uid().
-- Idempotent: safe to run twice.
-- Plugin API keys and tokens are not stored here.

-- ---------------------------------------------------------------------------
-- 1. user_settings: one row per setting key (and per list stored as one value).
-- ---------------------------------------------------------------------------
create table if not exists public.user_settings (
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  scope text not null default 'global'
    check (scope = 'global' or scope ~ '^account:[^@\s]{1,64}@[^@\s]{1,255}$'),
  setting_key text not null check (setting_key ~ '^[a-z0-9_]+(\.[a-z0-9_]+)*$' and char_length(setting_key) <= 64),
  value jsonb not null check (octet_length(value::text) <= 65536),
  updated_at timestamptz not null,                 -- client edit time (UTC), used for last-write-wins
  updated_by_device text not null default '' check (char_length(updated_by_device) <= 64),
  deleted boolean not null default false,          -- tombstone: "reset to default" reaches other devices
  server_updated_at timestamptz not null default now(),  -- pull cursor, set by trigger
  primary key (user_id, scope, setting_key)
);

create index if not exists user_settings_cursor_idx
  on public.user_settings (user_id, server_updated_at);

-- ---------------------------------------------------------------------------
-- 2. user_plugin_configs: plugin on/off and non-secret options. Never a key.
-- ---------------------------------------------------------------------------
create table if not exists public.user_plugin_configs (
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  plugin_id text not null
    check (plugin_id in ('grok', 'muse', 'hubspot', 'slack', 'linear', 'ticktick', 'gohighlevel')),
  enabled boolean not null default false,
  settings jsonb not null default '{}'::jsonb
    check (jsonb_typeof(settings) = 'object' and octet_length(settings::text) <= 16000),
  has_secret boolean not null default false,
  secret_updated_at timestamptz,
  updated_at timestamptz not null,
  updated_by_device text not null default '' check (char_length(updated_by_device) <= 64),
  server_updated_at timestamptz not null default now(),
  primary key (user_id, plugin_id)
);

create index if not exists user_plugin_configs_cursor_idx
  on public.user_plugin_configs (user_id, server_updated_at);

-- Clients may change enabled/settings, but never has_secret/secret_updated_at.
revoke all on table public.user_plugin_configs from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 3. server_updated_at trigger and clock clamp (a device with a wrong clock
--    cannot pin a value in the future).
-- ---------------------------------------------------------------------------
create or replace function public.z8l_sync_touch()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  new.server_updated_at := now();
  if new.updated_at > now() + interval '5 minutes' then
    new.updated_at := now();
  end if;
  return new;
end;
$$;

revoke all on function public.z8l_sync_touch() from public, anon, authenticated;

drop trigger if exists user_settings_touch on public.user_settings;
create trigger user_settings_touch before insert or update on public.user_settings
  for each row execute function public.z8l_sync_touch();

drop trigger if exists user_plugin_configs_touch on public.user_plugin_configs;
create trigger user_plugin_configs_touch before insert or update on public.user_plugin_configs
  for each row execute function public.z8l_sync_touch();

-- ---------------------------------------------------------------------------
-- 4. RLS and grants for the client-readable tables.
-- ---------------------------------------------------------------------------
alter table public.user_settings enable row level security;
revoke all on table public.user_settings from public, anon, authenticated;
grant select, insert, update on table public.user_settings to authenticated;
grant all on table public.user_settings to service_role;

drop policy if exists "user_settings: owner reads" on public.user_settings;
create policy "user_settings: owner reads" on public.user_settings
  for select to authenticated using ((select auth.uid()) = user_id);
drop policy if exists "user_settings: owner inserts" on public.user_settings;
create policy "user_settings: owner inserts" on public.user_settings
  for insert to authenticated with check ((select auth.uid()) = user_id);
drop policy if exists "user_settings: owner updates" on public.user_settings;
create policy "user_settings: owner updates" on public.user_settings
  for update to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

alter table public.user_plugin_configs enable row level security;
grant select on table public.user_plugin_configs to authenticated;
grant insert (user_id, plugin_id, enabled, settings, updated_at, updated_by_device) on table public.user_plugin_configs to authenticated;
grant update (enabled, settings, updated_at, updated_by_device) on table public.user_plugin_configs to authenticated;
grant all on table public.user_plugin_configs to service_role;

drop policy if exists "user_plugin_configs: owner reads" on public.user_plugin_configs;
create policy "user_plugin_configs: owner reads" on public.user_plugin_configs
  for select to authenticated using ((select auth.uid()) = user_id);
drop policy if exists "user_plugin_configs: owner inserts" on public.user_plugin_configs;
create policy "user_plugin_configs: owner inserts" on public.user_plugin_configs
  for insert to authenticated with check ((select auth.uid()) = user_id);
drop policy if exists "user_plugin_configs: owner updates" on public.user_plugin_configs;
create policy "user_plugin_configs: owner updates" on public.user_plugin_configs
  for update to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

-- No DELETE grant on either table. Clients write deleted = true instead.
