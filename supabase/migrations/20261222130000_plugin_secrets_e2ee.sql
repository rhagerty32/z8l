-- z8l plugin secret sync, zero-knowledge end-to-end encryption.
-- The device encrypts the secret before upload. The server stores only ciphertext.
-- Additive only. Idempotent: safe to run twice.
-- The trigger function public.z8l_sync_touch() comes from the Milestone 1 migration.
-- This file adds no private schema, no Vault objects, and no Edge Function.

create table if not exists public.user_plugin_secrets (
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  plugin_id text not null
    check (plugin_id in ('grok', 'muse', 'hubspot', 'slack', 'linear', 'ticktick', 'gohighlevel')),
  ciphertext text not null                      -- standard base64 of AEAD ciphertext || 16-byte tag
    check (ciphertext ~ '^[A-Za-z0-9+/]+={0,2}$' and char_length(ciphertext) between 24 and 24000),
  nonce text not null                           -- standard base64 of a fresh 12-byte random nonce
    check (nonce ~ '^[A-Za-z0-9+/]{16}$'),
  key_fingerprint text not null                 -- first 16 hex chars of SHA-256(domain || master key)
    check (key_fingerprint ~ '^[0-9a-f]{16}$'),
  key_version integer not null default 1 check (key_version between 1 and 1000000),
  updated_at timestamptz not null default now(), -- client edit time (UTC), used for last-write-wins
  updated_by_device text not null default '' check (char_length(updated_by_device) <= 64),
  server_updated_at timestamptz not null default now(),  -- pull cursor, set by trigger
  primary key (user_id, plugin_id)
);

create index if not exists user_plugin_secrets_cursor_idx
  on public.user_plugin_secrets (user_id, server_updated_at);

drop trigger if exists user_plugin_secrets_touch on public.user_plugin_secrets;
create trigger user_plugin_secrets_touch before insert or update on public.user_plugin_secrets
  for each row execute function public.z8l_sync_touch();

alter table public.user_plugin_secrets enable row level security;
revoke all on table public.user_plugin_secrets from public, anon, authenticated;
grant select, insert, update, delete on table public.user_plugin_secrets to authenticated;
grant all on table public.user_plugin_secrets to service_role;

drop policy if exists "user_plugin_secrets: owner reads" on public.user_plugin_secrets;
create policy "user_plugin_secrets: owner reads" on public.user_plugin_secrets
  for select to authenticated using ((select auth.uid()) = user_id);
drop policy if exists "user_plugin_secrets: owner inserts" on public.user_plugin_secrets;
create policy "user_plugin_secrets: owner inserts" on public.user_plugin_secrets
  for insert to authenticated with check ((select auth.uid()) = user_id);
drop policy if exists "user_plugin_secrets: owner updates" on public.user_plugin_secrets;
create policy "user_plugin_secrets: owner updates" on public.user_plugin_secrets
  for update to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);
drop policy if exists "user_plugin_secrets: owner deletes" on public.user_plugin_secrets;
create policy "user_plugin_secrets: owner deletes" on public.user_plugin_secrets
  for delete to authenticated using ((select auth.uid()) = user_id);

-- Milestone 1 locked has_secret and secret_updated_at so only a server
-- function could write them. That function is not built. The owner now sets the flags.
grant insert (has_secret, secret_updated_at) on table public.user_plugin_configs to authenticated;
grant update (has_secret, secret_updated_at) on table public.user_plugin_configs to authenticated;
