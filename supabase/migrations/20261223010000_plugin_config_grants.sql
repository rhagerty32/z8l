-- Plugin config sync writes enabled flags and non-secret options such as the
-- Grok Bot webhook URL. The table already has owner RLS policies, but
-- authenticated only received SELECT. Upserts then fail with 42501, Mac
-- settings-sync never uploads plugin configs, and iOS pairing cannot restore
-- Grok Bot.

grant select, insert, update, delete on table public.user_plugin_configs to authenticated;
