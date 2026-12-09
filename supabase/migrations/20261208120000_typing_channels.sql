-- Typing bubbles on Supabase Realtime.
--
-- typing-join mints a one-hour JWT with iss = 'z8l-relay', role = 'authenticated', and
-- rooms = comma-separated opaque ids (HMAC of an RFC Message-ID). There is no `chan` claim, so this
-- token cannot receive Gmail push on gmail:<id>.
--
-- A client may receive and send broadcast events only on type:<id> topics named in its own rooms claim.
-- Presence stays off. Gmail push stays receive-only: that policy is a different topic prefix and is unchanged.
--
-- Also required in the dashboard: Realtime Settings -> "Allow public access" stays OFF.

drop policy if exists "z8l typing: receive granted rooms" on realtime.messages;
drop policy if exists "z8l typing: send granted rooms" on realtime.messages;

create policy "z8l typing: receive granted rooms"
on realtime.messages
for select
to authenticated
using (
  realtime.messages.extension = 'broadcast'
  and (select auth.jwt() ->> 'iss') = 'z8l-relay'
  and split_part((select realtime.topic()), ':', 1) = 'type'
  and split_part((select realtime.topic()), ':', 2) ~ '^[0-9a-f]{32}$'
  and split_part((select realtime.topic()), ':', 3) = ''
  and (',' || coalesce((select auth.jwt() ->> 'rooms'), '') || ',')
      like ('%,' || split_part((select realtime.topic()), ':', 2) || ',%')
);

create policy "z8l typing: send granted rooms"
on realtime.messages
for insert
to authenticated
with check (
  realtime.messages.extension = 'broadcast'
  and (select auth.jwt() ->> 'iss') = 'z8l-relay'
  and split_part((select realtime.topic()), ':', 1) = 'type'
  and split_part((select realtime.topic()), ':', 2) ~ '^[0-9a-f]{32}$'
  and split_part((select realtime.topic()), ':', 3) = ''
  and (',' || coalesce((select auth.jwt() ->> 'rooms'), '') || ',')
      like ('%,' || split_part((select realtime.topic()), ':', 2) || ',%')
);
