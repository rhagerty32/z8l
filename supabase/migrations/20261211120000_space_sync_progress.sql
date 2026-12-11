-- A member's in-progress share, so the rest of the Space can show it.
-- Cleared when the share finishes. Stale rows age out in the app (sync_at).

alter table public.shared_space_members
  add column if not exists sync_done int,
  add column if not exists sync_total int,
  add column if not exists sync_at timestamptz;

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
     where space_id = p_space and user_id = auth.uid();
    return;
  end if;
  update public.shared_space_members
     set sync_done = least(p_done, 100000),
         sync_total = least(greatest(p_total, 1), 100000),
         sync_at = now()
   where space_id = p_space and user_id = auth.uid();
end;
$$;

revoke all on function public.z8l_space_sync_progress(uuid, int, int) from public, anon;
grant execute on function public.z8l_space_sync_progress(uuid, int, int) to authenticated, service_role;
