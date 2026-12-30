-- Composer drafts: Muse returns draft text for a job; z8l polls for it and
-- inserts it at the caret. Nothing is sent.
alter table public.muse_jobs
  add column if not exists kind text not null default 'job'
    check (kind in ('job', 'composer-draft')),
  add column if not exists result_text text
    check (result_text is null or char_length(result_text) between 1 and 20000),
  add column if not exists result_at timestamptz;
