-- Opt-in crash reports from the desktop app (Settings › General › Crash reports, off by default).
-- The app inserts one scrubbed row per crash with the public anon key via PostgREST:
--   POST {SUPABASE_URL}/rest/v1/crash_reports   (apikey + Authorization: Bearer <anon key>)
-- Anon may INSERT only: no SELECT/UPDATE/DELETE, so reports are readable only from the
-- Supabase dashboard / service role. Column checks cap row size because the anon key ships
-- in the app and anyone holding it could otherwise insert unbounded junk.
-- Retention: rows older than 90 days are deleted daily by pg_cron when it is available
-- (it is, in this project — see scheduled_mail). Manual equivalent, any time:
--   delete from public.crash_reports where created_at < now() - interval '90 days';

create table public.crash_reports (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  occurred_at timestamptz not null
    check (occurred_at >= now() - interval '180 days' and occurred_at <= now() + interval '1 day'),
  app_version text not null check (char_length(app_version) between 1 and 64),
  macos_version text not null check (char_length(macos_version) between 1 and 64),
  arch text not null check (char_length(arch) between 1 and 32),
  error_type text not null check (error_type in (
    'main-uncaught', 'main-unhandled-rejection', 'renderer-error', 'render-process-gone'
  )),
  error_name text check (char_length(error_name) <= 200),
  message text check (char_length(message) <= 1000),
  stack_trace text check (char_length(stack_trace) <= 16000),
  log_tail text check (char_length(log_tail) <= 16000),
  fingerprint text not null check (fingerprint ~ '^[0-9a-f]{64}$'),
  install_id uuid not null,
  source text check (char_length(source) <= 80),
  native_minidump_present boolean not null default false,
  native_minidump_at timestamptz
);

create index crash_reports_fingerprint_created on public.crash_reports (fingerprint, created_at desc);
create index crash_reports_created on public.crash_reports (created_at);

alter table public.crash_reports enable row level security;
revoke all on table public.crash_reports from public, anon, authenticated;
grant insert on table public.crash_reports to anon;
grant all on table public.crash_reports to service_role;

create policy "anon inserts crash reports"
  on public.crash_reports
  for insert
  to anon
  with check (true);

-- 90-day retention. Guarded like the Spaces jobs: if pg_cron is absent the
-- migration still applies and the manual delete above is the fallback.
do $$
begin
  if to_regclass('cron.job') is null then
    raise notice 'pg_cron missing: crash_reports retention not scheduled; delete rows older than 90 days manually';
    return;
  end if;
  if exists (select 1 from cron.job where jobname = 'z8l-crash-reports-retention') then
    perform cron.unschedule('z8l-crash-reports-retention');
  end if;
  perform cron.schedule(
    'z8l-crash-reports-retention',
    '23 4 * * *',
    'delete from public.crash_reports where created_at < now() - interval ''90 days'''
  );
end
$$;
