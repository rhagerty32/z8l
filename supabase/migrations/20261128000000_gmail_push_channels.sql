-- z8l Gmail push relay: who may join which private Realtime channel.
--
-- No tables are created. The gmail-register Edge Function mints a one-hour JWT with
--   iss = 'z8l-relay', role = 'authenticated', chan = <opaque 32-hex channel id>.
-- The gmail-push Edge Function broadcasts "changed" pings with the service key (which bypasses RLS), to the
-- private topic 'gmail:<chan>'. A client can join a topic only if it equals 'gmail:' || its own chan claim.
--
-- There is deliberately NO insert policy: a client can listen but can never broadcast, so one user cannot
-- fake a ping to another. Presence is not allowed either (extension must be 'broadcast').
--
-- Row Level Security is already on for realtime.messages; do not add ALTER TABLE ... ENABLE ROW LEVEL SECURITY
-- here (it fails with "must be owner"). Policies are allowed.
--
-- Also required in the dashboard: Realtime Settings -> turn OFF "Allow public access", so private channels
-- are enforced. See supabase/README.md.

drop policy if exists "z8l gmail push: receive own channel only" on realtime.messages;

create policy "z8l gmail push: receive own channel only"
on realtime.messages
for select
to authenticated
using (
  realtime.messages.extension = 'broadcast'
  and (select auth.jwt() ->> 'iss') = 'z8l-relay'
  and (select auth.jwt() ->> 'chan') ~ '^[0-9a-f]{32}$'
  and (select realtime.topic()) = 'gmail:' || (select auth.jwt() ->> 'chan')
);
