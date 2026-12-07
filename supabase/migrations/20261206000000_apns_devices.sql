-- Device tokens for Apple push. Keyed by the same opaque channel id as Gmail realtime,
-- never by email address. Only the service role used by Edge Functions can read or write it.

create table public.apns_devices (
  token text primary key,
  channel text not null,
  last_seen_at timestamptz not null default now()
);

create index apns_devices_channel_idx on public.apns_devices (channel, last_seen_at);

alter table public.apns_devices enable row level security;
revoke all on table public.apns_devices from public, anon, authenticated;
grant all on table public.apns_devices to service_role;
