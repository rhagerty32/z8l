-- Scheduled send rows and the keepalive row the GitHub Action reads.
-- pg_cron calls the Edge Function every two minutes once the vault secrets exist.

create extension if not exists pg_cron with schema pg_catalog;
create extension if not exists pg_net with schema extensions;
create extension if not exists supabase_vault;

create table public.schedule_kv (
  key text primary key,
  value text not null
);

alter table public.schedule_kv enable row level security;
revoke all on table public.schedule_kv from public, anon, authenticated;
grant all on table public.schedule_kv to service_role;

create table public._keepalive (
  id integer primary key,
  pinged_at timestamptz not null default now(),
  constraint _keepalive_one_row check (id = 1)
);

insert into public._keepalive (id) values (1);

alter table public._keepalive enable row level security;
revoke all on table public._keepalive from public, anon, authenticated;
grant select on table public._keepalive to anon;

create policy "anon reads keepalive"
  on public._keepalive
  for select
  to anon
  using (true);

create schema if not exists schedule;
revoke all on schema schedule from public, anon, authenticated;

create or replace function schedule.invoke_due()
returns void
language plpgsql
security definer
set search_path = vault, net, public
as $$
declare
  fn_url text;
  ingest text;
  api_key text;
begin
  select decrypted_secret into fn_url from vault.decrypted_secrets where name = 'schedule_function_url';
  select decrypted_secret into ingest from vault.decrypted_secrets where name = 'schedule_ingest_key';
  select decrypted_secret into api_key from vault.decrypted_secrets where name = 'schedule_apikey';
  if fn_url is null or ingest is null or api_key is null then
    return;
  end if;
  perform net.http_post(
    url := fn_url,
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'apikey', api_key,
      'Authorization', 'Bearer ' || ingest
    ),
    body := '{"cron":true}'::jsonb
  );
end;
$$;

revoke all on function schedule.invoke_due() from public, anon, authenticated;

do $$
begin
  if exists (select 1 from cron.job where jobname = 'scheduled-mail-due') then
    perform cron.unschedule('scheduled-mail-due');
  end if;
end
$$;

select cron.schedule('scheduled-mail-due', '*/2 * * * *', 'select schedule.invoke_due()');
