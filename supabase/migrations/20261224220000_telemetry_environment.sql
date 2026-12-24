-- Tag telemetry rows with the environment they came from, so dev sessions
-- (unpackaged runs from a checkout) don't pollute production stats.
-- The app sends environment='development' when not packaged and
-- 'production' for packaged builds; rows from older builds default to
-- 'production'. Until this migration is applied, the app strips the field
-- and retries, so uploads keep working either side of it.
--
-- Dashboard queries should filter production, e.g.:
--   select count(distinct install_id) as dau from public.usage_stats
--   where day = current_date and environment = 'production';
--   select fingerprint, count(*) as reports from public.crash_reports
--   where created_at >= now() - interval '30 days'
--     and environment = 'production'
--   group by fingerprint order by reports desc limit 20;

alter table public.usage_stats
  add column if not exists environment text not null default 'production';
alter table public.crash_reports
  add column if not exists environment text not null default 'production';

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'usage_stats_environment_check' and conrelid = 'public.usage_stats'::regclass) then
    alter table public.usage_stats add constraint usage_stats_environment_check check (environment in ('development', 'production'));
  end if;
  if not exists (select 1 from pg_constraint where conname = 'crash_reports_environment_check' and conrelid = 'public.crash_reports'::regclass) then
    alter table public.crash_reports add constraint crash_reports_environment_check check (environment in ('development', 'production'));
  end if;
end
$$;
