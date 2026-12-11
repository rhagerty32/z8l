-- Matching mail stays in a Space. Age no longer blocks a share, and a body is not
-- archived just because 90 days passed. Storage eviction near the bucket cap stays.

update public.shared_storage_config
   set share_window = interval '200 years'
 where id;

alter table public.blobs
  alter column expires_at set default now() + interval '200 years';

update public.blobs
   set expires_at = now() + interval '200 years'
 where tier in ('hot', 'pinned');

create or replace function public.z8l_archive_expired()
returns int
language plpgsql
security definer
set search_path = public
as $$
begin
  -- Bodies stay until storage eviction. This used to archive hot blobs past expires_at.
  return 0;
end;
$$;

create or replace function public.z8l_read_as(p_user uuid, p_space uuid, p_blob_ids uuid[])
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
begin
  perform public.z8l_require_member(p_space, p_user);
  if cardinality(coalesce(p_blob_ids, '{}')) > 20 then raise exception 'at most 20 blobs' using errcode = '22023'; end if;
  return coalesce((
    select jsonb_agg(case
      when b.tier = 'archived' then
        jsonb_build_object('blob_id', b.id, 'status', 'archived', 'reason', coalesce(b.archived_reason, 'ttl'))
      when b.committed_at is null then jsonb_build_object('blob_id', b.id, 'status', 'missing')
      else jsonb_build_object('blob_id', b.id, 'status', 'ok', 'key', public.z8l_blob_key(b.space_id, b.sha256, b.gen, b.tier),
                              'enc', b.enc, 'size', b.size, 'mime', b.mime, 'sha256', b.sha256)
      end)
      from public.blobs b where b.space_id = p_space and b.id = any (p_blob_ids)), '[]'::jsonb);
end;
$$;

create or replace function public.z8l_pin_plan_as(p_user uuid, p_space uuid, p_msg_key text, p_blob uuid default null)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  c public.shared_storage_config;
  pinned bigint;
  copies jsonb;
begin
  perform public.z8l_require_member(p_space, p_user);
  select * into c from public.shared_storage_config where id;
  if not exists (select 1 from public.shared_messages where space_id = p_space and msg_key = p_msg_key) then
    return jsonb_build_object('status', 'error', 'reason', 'not_found');
  end if;
  if p_blob is not null and not exists (select 1 from public.z8l_pin_targets(p_space, p_msg_key, p_blob)) then
    return jsonb_build_object('status', 'error', 'reason', 'not_found');
  end if;
  if exists (select 1 from public.z8l_pin_targets(p_space, p_msg_key, p_blob) t where t.tier = 'archived') then
    return jsonb_build_object('status', 'archived');
  end if;
  select coalesce(sum(size), 0) into pinned from public.blobs where tier = 'pinned';
  if pinned >= c.pin_limit_bytes then return jsonb_build_object('status', 'error', 'reason', 'pin_limit'); end if;
  select coalesce(jsonb_agg(jsonb_build_object('blob_id', t.id,
           'from_key', public.z8l_blob_key(t.space_id, t.sha256, t.gen, 'hot'),
           'to_key', public.z8l_blob_key(t.space_id, t.sha256, t.gen, 'pinned'))), '[]')
    into copies
    from public.z8l_pin_targets(p_space, p_msg_key, p_blob) t where t.tier = 'hot';
  return jsonb_build_object('status', 'ok', 'copies', copies);
end;
$$;

create or replace function public.z8l_unpin_as(p_user uuid, p_space uuid, p_msg_key text, p_blob uuid default null)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  plan jsonb := public.z8l_unpin_plan_as(p_user, p_space, p_msg_key, p_blob);
  cp jsonb;
begin
  if plan ->> 'status' <> 'ok' then return plan; end if;
  delete from public.shared_pins where space_id = p_space and msg_key = p_msg_key and blob_id is not distinct from p_blob;
  for cp in select * from jsonb_array_elements(plan -> 'copies') loop
    insert into public.blob_gc (r2_key, space_id, reason) values (cp ->> 'from_key', p_space, 'unpin') on conflict (r2_key) do nothing;
    update public.blobs set tier = 'hot', pinned_at = null, gen = (cp ->> 'gen')::int, uploaded_at = now(),
                            expires_at = now() + interval '200 years'
     where id = (cp ->> 'blob_id')::uuid;
  end loop;
  perform public.z8l_log(p_space, p_user, 'unpin', null, 1, jsonb_build_object('file', p_blob is not null));
  return jsonb_build_object('status', 'unpinned', 'copied', plan -> 'copies');
end;
$$;
