alter table public.usage_stats
  add column if not exists platform text not null default 'macos';
alter table public.crash_reports
  add column if not exists platform text not null default 'macos';
alter table public.usage_stats
  add column if not exists plugin_gohighlevel integer not null default 0;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'usage_stats_platform_check' and conrelid = 'public.usage_stats'::regclass) then
    alter table public.usage_stats add constraint usage_stats_platform_check check (platform in ('macos', 'ios'));
  end if;
  if not exists (select 1 from pg_constraint where conname = 'crash_reports_platform_check' and conrelid = 'public.crash_reports'::regclass) then
    alter table public.crash_reports add constraint crash_reports_platform_check check (platform in ('macos', 'ios'));
  end if;
  if not exists (select 1 from pg_constraint where conname = 'usage_stats_plugin_gohighlevel_check' and conrelid = 'public.usage_stats'::regclass) then
    alter table public.usage_stats add constraint usage_stats_plugin_gohighlevel_check check (plugin_gohighlevel between 0 and 100000);
  end if;
end
$$;
