-- Cut idle cron HTTP. scheduled-mail-due used to POST the Edge Function every
-- two minutes even when no row could send. z8l-spaces-gc already skipped an
-- empty blob_gc queue; this keeps that check and ignores exhausted retries.
-- A due send still reaches the worker on the next two-minute tick.

create or replace function schedule.send_at_ms(rec jsonb)
returns bigint
language plpgsql
immutable
as $$
declare
  raw jsonb;
  as_text text;
  as_num bigint;
begin
  if rec is null or jsonb_typeof(rec) <> 'object' then
    return null;
  end if;
  raw := rec -> 'sendAt';
  if raw is null or jsonb_typeof(raw) = 'null' then
    return null;
  end if;
  if jsonb_typeof(raw) = 'number' then
    as_num := trunc((rec ->> 'sendAt')::numeric)::bigint;
    if as_num > 1000000000000 then
      return as_num;
    end if;
    return as_num * 1000;
  end if;
  if jsonb_typeof(raw) = 'string' then
    as_text := rec ->> 'sendAt';
    begin
      return (extract(epoch from as_text::timestamptz) * 1000)::bigint;
    exception when others then
      return null;
    end;
  end if;
  return null;
end;
$$;

create or replace function schedule.record_needs_worker(rec jsonb, now_ms bigint)
returns boolean
language plpgsql
immutable
as $$
declare
  state text;
  kind text;
  send_at bigint;
  preview jsonb;
  until_approved boolean;
begin
  -- Unreadable rows still need the worker so it can quarantine them.
  if rec is null or jsonb_typeof(rec) <> 'object' then
    return true;
  end if;
  if coalesce(rec ->> 'draftId', '') = '' or coalesce(rec ->> 'refreshToken', '') = '' then
    return true;
  end if;
  state := coalesce(rec ->> 'state', 'scheduled');
  if state = 'failed' then
    return false;
  end if;
  kind := coalesce(rec ->> 'kind', 'send_later');
  send_at := schedule.send_at_ms(rec);
  preview := rec -> 'previewThreadIds';
  begin
    until_approved := coalesce((rec ->> 'untilApproved')::boolean, false);
  exception when others then
    until_approved := false;
  end;
  -- Review Window scans replies in the ten minutes before send, and while it waits for every vote.
  if kind = 'review'
     and jsonb_typeof(preview) = 'array'
     and jsonb_array_length(preview) > 0
     and (until_approved or send_at is null or send_at - now_ms <= 600000) then
    return true;
  end if;
  if state = 'on_hold' then
    return false;
  end if;
  if send_at is null then
    return false;
  end if;
  return send_at <= now_ms;
end;
$$;

create or replace function schedule.any_mail_needs_worker()
returns boolean
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  rec record;
  parsed jsonb;
  now_ms bigint := (extract(epoch from clock_timestamp()) * 1000)::bigint;
begin
  for rec in
    select key, value from public.schedule_kv where key like 'mail:%'
  loop
    begin
      parsed := rec.value::jsonb;
    exception when others then
      return true;
    end;
    if schedule.record_needs_worker(parsed, now_ms) then
      return true;
    end if;
  end loop;
  return false;
end;
$$;

revoke all on function schedule.send_at_ms(jsonb) from public, anon, authenticated;
revoke all on function schedule.record_needs_worker(jsonb, bigint) from public, anon, authenticated;
revoke all on function schedule.any_mail_needs_worker() from public, anon, authenticated;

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
  -- No HTTP and no Edge Function call when nothing can send or scan.
  if not schedule.any_mail_needs_worker() then
    return;
  end if;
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
  if to_regnamespace('spaces_share') is null then
    raise notice 'spaces_share missing: GC pre-check not updated';
    return;
  end if;
  if to_regnamespace('net') is null or to_regnamespace('vault') is null then
    raise notice 'pg_net or vault missing: blob_gc drain cron not updated';
    return;
  end if;
  execute $fn$
    create or replace function spaces_share.invoke_gc()
    returns void
    language plpgsql
    security definer
    set search_path = vault, net, public
    as $body$
    declare
      fn_url text;
      ingest text;
      api_key text;
    begin
      -- Drain only when a blob is still eligible. Exhausted retries stay queued and do not wake the function.
      if to_regclass('public.blob_gc') is null then
        return;
      end if;
      if not exists (select 1 from public.blob_gc where attempts < 10) then
        return;
      end if;
      select decrypted_secret into fn_url from vault.decrypted_secrets where name = 'spaces_share_function_url';
      select decrypted_secret into ingest from vault.decrypted_secrets where name = 'spaces_share_ingest_key';
      select decrypted_secret into api_key from vault.decrypted_secrets where name = 'spaces_share_apikey';
      if fn_url is null or ingest is null or api_key is null then
        return;
      end if;
      perform net.http_post(
        url := fn_url || '/gc',
        headers := jsonb_build_object('Content-Type', 'application/json', 'apikey', api_key, 'Authorization', 'Bearer ' || ingest),
        body := '{"cron":"gc"}'::jsonb
      );
    end;
    $body$
  $fn$;
  execute 'revoke all on function spaces_share.invoke_gc() from public, anon, authenticated';
end
$$;

-- Old Mac builds still pulse share progress. Skip the write when the numbers did not change.
create or replace function public.z8l_space_sync_progress(p_space uuid, p_done int, p_total int)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  perform public.z8l_require_member(p_space, auth.uid());
  if p_total is null or p_total <= 0 or p_done is null or p_done < 0 then
    update public.shared_space_members
       set sync_done = null, sync_total = null, sync_at = null
     where space_id = p_space
       and user_id = auth.uid()
       and (sync_done is not null or sync_total is not null or sync_at is not null);
    return;
  end if;
  update public.shared_space_members
     set sync_done = least(p_done, 100000),
         sync_total = least(greatest(p_total, 1), 100000),
         sync_at = now()
   where space_id = p_space
     and user_id = auth.uid()
     and (
       sync_done is distinct from least(p_done, 100000)
       or sync_total is distinct from least(greatest(p_total, 1), 100000)
     );
end;
$$;

revoke all on function public.z8l_space_sync_progress(uuid, int, int) from public, anon;
grant execute on function public.z8l_space_sync_progress(uuid, int, int) to authenticated, service_role;
