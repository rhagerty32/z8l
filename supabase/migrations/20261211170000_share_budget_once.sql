-- A retry of the same file inserted a new blob row and added its size to the
-- daily budget again. One afternoon of retries counted 30 MB of saved mail as
-- more than 1 GB, so every later message came back as "budget".
-- Count each file once per day, and reuse a blob that is already reserved.

delete from public.blobs b
 where b.committed_at is null
   and exists (
     select 1 from public.blobs keep
      where keep.space_id = b.space_id
        and keep.sha256 = b.sha256
        and keep.id <> b.id
        and (keep.committed_at is not null or keep.gen > b.gen)
   );

update public.shared_upload_budget ub
   set bytes = coalesce((
     select sum(size) from (
       select distinct on (space_id, sha256) size
         from public.blobs
        where uploaded_by = ub.user_id
          and tier <> 'archived'
          and uploaded_at >= (ub.day::timestamp at time zone 'utc')
          and uploaded_at < ((ub.day + 1)::timestamp at time zone 'utc')
        order by space_id, sha256, (committed_at is not null) desc, gen desc
     ) one
   ), 0)
 where day = (now() at time zone 'utc')::date;

create or replace function public.z8l_share_plan_as(p_user uuid, p_space uuid, p_items jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  m public.shared_space_members := public.z8l_require_member(p_space, p_user);
  c public.shared_storage_config;
  it jsonb;
  att jsonb;
  out jsonb := '[]';
  res jsonb;
  atts jsonb;
  msg_bytes bigint;
  used bigint;
  b public.blobs;
  ab public.blobs;
  next_gen int;
  bid uuid;
  day_start timestamptz := ((now() at time zone 'utc')::date)::timestamp at time zone 'utc';
begin
  if not m.contribute then raise exception 'sharing is off for you in this Space' using errcode = '42501'; end if;
  if jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) > 50 then
    raise exception 'items must be an array of at most 50' using errcode = '22023'; end if;
  select * into c from public.shared_storage_config where id;
  perform public.z8l_storage_evict();
  -- One size per file. A retry must not add the same bytes again.
  select coalesce(sum(size), 0) into used from (
    select distinct on (space_id, sha256) size
      from public.blobs
     where uploaded_by = p_user
       and tier <> 'archived'
       and uploaded_at >= day_start
     order by space_id, sha256, (committed_at is not null) desc, gen desc
  ) one;
  for it in select * from jsonb_array_elements(p_items) loop
    if coalesce(it ->> 'msg_key', '') !~ '^[0-9a-f]{64}$' then raise exception 'bad msg_key' using errcode = '22023'; end if;
    if public.z8l_key_excluded(p_space, array_remove(array[it ->> 'msg_key', it ->> 'root_key', it ->> 'in_reply_to_key'], null)) then
      out := out || jsonb_build_object('msg_key', it ->> 'msg_key', 'status', 'refused', 'reason', 'excluded');
      continue;
    end if;
    if coalesce(it ->> 'reason', 'rule') = 'manual' and not exists (
      select 1 from public.shared_overrides o where o.space_id = p_space and o.key_type = 'message'
         and o.key = it ->> 'msg_key' and o.mode = 'manual_add' and o.set_by = p_user) then
      out := out || jsonb_build_object('msg_key', it ->> 'msg_key', 'status', 'refused', 'reason', 'not_added');
      continue;
    end if;
    if exists (select 1 from public.shared_messages where space_id = p_space and msg_key = it ->> 'msg_key') then
      out := out || jsonb_build_object('msg_key', it ->> 'msg_key', 'status', 'have');
      continue;
    end if;
    msg_bytes := coalesce((it -> 'body' ->> 'size')::bigint, 0)
      + coalesce((select sum((a ->> 'size')::bigint) from jsonb_array_elements(coalesce(it -> 'attachments', '[]')) a
                   where (a ->> 'size')::bigint <= c.max_file_bytes), 0);
    if msg_bytes > c.max_message_bytes then
      out := out || jsonb_build_object('msg_key', it ->> 'msg_key', 'status', 'refused', 'reason', 'too_large');
      continue;
    end if;
    res := jsonb_build_object('msg_key', it ->> 'msg_key', 'status', 'upload');
    if it ? 'body' and jsonb_typeof(it -> 'body') = 'object' then
      if (it -> 'body' ->> 'size')::bigint > c.max_file_bytes then
        out := out || jsonb_build_object('msg_key', it ->> 'msg_key', 'status', 'refused', 'reason', 'too_large');
        continue;
      end if;
      b := null;
      select * into b from public.blobs
       where space_id = p_space and sha256 = it -> 'body' ->> 'sha256' and tier <> 'archived'
         and (committed_at is not null or uploaded_by = p_user)
       order by (committed_at is not null) desc, gen desc limit 1;
      if b.id is not null and b.committed_at is not null then
        res := res || jsonb_build_object('body', jsonb_build_object('blob_id', b.id, 'have', true));
      elsif b.id is not null then
        res := res || jsonb_build_object('body', jsonb_build_object('blob_id', b.id, 'have', false,
                 'key', public.z8l_blob_key(p_space, b.sha256, b.gen, 'hot')));
      else
        if used + (it -> 'body' ->> 'size')::bigint > c.daily_user_bytes then
          out := out || jsonb_build_object('msg_key', it ->> 'msg_key', 'status', 'refused', 'reason', 'budget');
          continue;
        end if;
        select coalesce(max(gen), 0) + 1 into next_gen from public.blobs where space_id = p_space and sha256 = it -> 'body' ->> 'sha256';
        insert into public.blobs (space_id, kind, sha256, gen, enc, size, mime, uploaded_by)
        values (p_space, 'body', it -> 'body' ->> 'sha256', next_gen, coalesce(it -> 'body' ->> 'enc', 'gzip'),
                (it -> 'body' ->> 'size')::bigint, 'application/json', p_user)
        returning id into bid;
        used := used + (it -> 'body' ->> 'size')::bigint;
        res := res || jsonb_build_object('body', jsonb_build_object('blob_id', bid, 'have', false,
                 'key', public.z8l_blob_key(p_space, it -> 'body' ->> 'sha256', next_gen, 'hot')));
      end if;
    end if;
    atts := '[]';
    for att in select * from jsonb_array_elements(coalesce(it -> 'attachments', '[]')) loop
      if (att ->> 'size')::bigint > c.max_file_bytes then
        atts := atts || jsonb_build_object('idx', (att ->> 'idx')::int, 'skipped', 'too_large');
        continue;
      end if;
      ab := null;
      select * into ab from public.blobs
       where space_id = p_space and kind <> 'body' and tier <> 'archived'
         and (committed_at is not null or uploaded_by = p_user)
         and (plain_sha256 = att ->> 'plain_sha256' or sha256 = att ->> 'sha256')
       order by (committed_at is not null) desc, gen desc limit 1;
      if ab.id is not null and ab.committed_at is not null then
        atts := atts || jsonb_build_object('idx', (att ->> 'idx')::int, 'blob_id', ab.id, 'have', true);
        continue;
      elsif ab.id is not null then
        atts := atts || jsonb_build_object('idx', (att ->> 'idx')::int, 'blob_id', ab.id, 'have', false,
                 'key', public.z8l_blob_key(p_space, ab.sha256, ab.gen, 'hot'));
        continue;
      end if;
      if used + (att ->> 'size')::bigint > c.daily_user_bytes then
        atts := atts || jsonb_build_object('idx', (att ->> 'idx')::int, 'skipped', 'budget');
        continue;
      end if;
      select coalesce(max(gen), 0) + 1 into next_gen from public.blobs where space_id = p_space and sha256 = att ->> 'sha256';
      insert into public.blobs (space_id, kind, sha256, plain_sha256, gen, enc, size, mime, uploaded_by)
      values (p_space, case when att ->> 'kind' = 'inline' then 'inline' else 'attachment' end, att ->> 'sha256', att ->> 'plain_sha256',
              next_gen, coalesce(att ->> 'enc', 'none'), (att ->> 'size')::bigint, left(att ->> 'mime', 200), p_user)
      returning id into bid;
      used := used + (att ->> 'size')::bigint;
      atts := atts || jsonb_build_object('idx', (att ->> 'idx')::int, 'blob_id', bid, 'have', false,
                'key', public.z8l_blob_key(p_space, att ->> 'sha256', next_gen, 'hot'));
    end loop;
    out := out || (res || jsonb_build_object('attachments', atts));
  end loop;
  insert into public.shared_upload_budget (user_id, day, bytes) values (p_user, (now() at time zone 'utc')::date, used)
  on conflict (user_id, day) do update set bytes = excluded.bytes;
  return out;
end;
$$;
