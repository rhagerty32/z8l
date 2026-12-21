-- Opt-in usage statistics from the desktop app (Settings › General › Usage statistics,
-- off by default, separate from crash reports, same anonymous install ID).
-- Aggregate daily counters only: no addresses, subjects, content, thread ids,
-- recipients or search queries. One append-only batch row per upload (a day can
-- have several rows: quit-time partial + next-launch remainder); sum per day.
-- Anon may INSERT only, like crash_reports. Plugin counts are fixed columns, not
-- free-form keys, so no arbitrary string can be stored.
--
-- Dashboard queries (SQL editor; service role / dashboard bypasses RLS):
--
--   -- DAU / WAU / MAU (distinct anonymous installs)
--   select count(distinct install_id) as dau from public.usage_stats where day = current_date;
--   select count(distinct install_id) as wau from public.usage_stats where day >= current_date - 6;
--   select count(distinct install_id) as mau from public.usage_stats where day >= current_date - 29;
--
--   -- Daily actives + totals, last 30 days
--   select day, count(distinct install_id) as installs,
--          sum(emails_sent) as sent, sum(emails_received) as received,
--          sum(session_minutes) as session_minutes, sum(launches) as launches
--   from public.usage_stats where day >= current_date - 29
--   group by day order by day;
--
--   -- Plugin usage ranking, last 30 days
--   select 'grok' as plugin, sum(plugin_grok) as uses from public.usage_stats where day >= current_date - 29
--   union all select 'muse', sum(plugin_muse) from public.usage_stats where day >= current_date - 29
--   union all select 'slack', sum(plugin_slack) from public.usage_stats where day >= current_date - 29
--   union all select 'linear', sum(plugin_linear) from public.usage_stats where day >= current_date - 29
--   union all select 'ticktick', sum(plugin_ticktick) from public.usage_stats where day >= current_date - 29
--   union all select 'hubspot', sum(plugin_hubspot) from public.usage_stats where day >= current_date - 29
--   order by uses desc;
--
--   -- Error rate per app version (errors per install-day and per launch)
--   select app_version, count(distinct install_id) as installs,
--          sum(errors) as errors, sum(launches) as launches,
--          round(sum(errors)::numeric / nullif(sum(launches), 0), 3) as errors_per_launch
--   from public.usage_stats group by app_version order by app_version desc;
--
--   -- Crash groups (from crash_reports): top fingerprints, last 30 days
--   select fingerprint, error_type, count(*) as reports, count(distinct install_id) as installs,
--          max(created_at) as last_seen
--   from public.crash_reports where created_at >= now() - interval '30 days'
--   group by fingerprint, error_type order by reports desc limit 20;

create table public.usage_stats (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  day date not null check (day >= current_date - 180 and day <= current_date + 1),
  install_id uuid not null,
  app_version text not null check (char_length(app_version) between 1 and 64),
  macos_version text not null check (char_length(macos_version) between 1 and 64),
  emails_sent integer not null default 0 check (emails_sent between 0 and 100000),
  emails_received integer not null default 0 check (emails_received between 0 and 100000),
  errors integer not null default 0 check (errors between 0 and 100000),
  launches integer not null default 0 check (launches between 0 and 10000),
  session_minutes integer not null default 0 check (session_minutes between 0 and 100000),
  plugin_grok integer not null default 0 check (plugin_grok between 0 and 100000),
  plugin_muse integer not null default 0 check (plugin_muse between 0 and 100000),
  plugin_slack integer not null default 0 check (plugin_slack between 0 and 100000),
  plugin_linear integer not null default 0 check (plugin_linear between 0 and 100000),
  plugin_ticktick integer not null default 0 check (plugin_ticktick between 0 and 100000),
  plugin_hubspot integer not null default 0 check (plugin_hubspot between 0 and 100000)
);

create index usage_stats_day_install on public.usage_stats (day, install_id);
create index usage_stats_created on public.usage_stats (created_at);

alter table public.usage_stats enable row level security;
revoke all on table public.usage_stats from public, anon, authenticated;
grant insert on table public.usage_stats to anon;
grant all on table public.usage_stats to service_role;

create policy "anon inserts usage stats"
  on public.usage_stats
  for insert
  to anon
  with check (true);

-- Same 90-day retention as crash_reports (batch rows, by upload time).
do $$
begin
  if to_regclass('cron.job') is null then
    raise notice 'pg_cron missing: usage_stats retention not scheduled; delete rows older than 90 days manually';
    return;
  end if;
  if exists (select 1 from cron.job where jobname = 'z8l-usage-stats-retention') then
    perform cron.unschedule('z8l-usage-stats-retention');
  end if;
  perform cron.schedule(
    'z8l-usage-stats-retention',
    '29 4 * * *',
    'delete from public.usage_stats where created_at < now() - interval ''90 days'''
  );
end
$$;
