-- Refresh token and the last Gmail history id, so a quit Mac can be told who wrote
-- and what the subject was. Service role only, same as the device token.

alter table public.apns_devices
  add column if not exists refresh_token text,
  add column if not exists history_id text;
