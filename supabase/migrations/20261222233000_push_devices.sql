-- iOS (and other remote) push tokens for cross-device notification dismiss.
-- Keyed by mailbox email + device token. Only the service role used by Edge Functions
-- can read or write it. Mac banners stay on public.apns_devices.

create table if not exists public.push_devices (
  email text not null,
  device_token text not null,
  platform text not null default 'ios',
  bundle_id text,
  sandbox boolean not null default false,
  updated_at timestamptz not null default now(),
  primary key (email, device_token)
);

create index if not exists push_devices_email_idx on public.push_devices (email);

alter table public.push_devices enable row level security;
revoke all on table public.push_devices from public, anon, authenticated;
grant all on table public.push_devices to service_role;
