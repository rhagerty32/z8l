-- Fast Muse summaries/replies (opt-in in z8l, off by default).
-- A fast job carries cached thread context (subject, participants, latest
-- messages truncated, existing summary) so Muse answers from the payload
-- instead of reading Gmail first, and streams cumulative partial_text
-- chunks back; z8l polls every 500ms and inserts partials progressively.
-- A partial never acks the job — only the final result_text does.
-- Nothing is sent. Context is only stored for composer-draft/muse-summary
-- jobs, which z8l only creates when the user turned the toggle on.
alter table public.muse_jobs
  add column if not exists kind text not null default 'job',
  add column if not exists context jsonb,
  add column if not exists partial_text text
    check (partial_text is null or char_length(partial_text) between 1 and 20000),
  add column if not exists partial_at timestamptz,
  add column if not exists result_text text
    check (result_text is null or char_length(result_text) between 1 and 20000),
  add column if not exists result_at timestamptz;

-- Widen the kind check from 20261227213000 to include muse-summary.
-- The inline check there got Postgres' default name; drop it if present
-- and (re)add the widened one under a stable name.
do $$
begin
  if exists (
    select 1 from pg_constraint
    where conname = 'muse_jobs_kind_check'
      and conrelid = 'public.muse_jobs'::regclass
  ) then
    alter table public.muse_jobs drop constraint muse_jobs_kind_check;
  end if;
  alter table public.muse_jobs
    add constraint muse_jobs_kind_check
    check (kind in ('job', 'composer-draft', 'muse-summary'));
end $$;

-- Context is a bounded payload, never a mailbox dump.
alter table public.muse_jobs
  drop constraint if exists muse_jobs_context_size_check;
alter table public.muse_jobs
  add constraint muse_jobs_context_size_check
  check (context is null or octet_length(context::text) <= 16384);
