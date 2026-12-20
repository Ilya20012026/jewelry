-- Empty history is represented by NULL on existing tasks.
alter table public.tasks add column if not exists completed_dates jsonb
  check (completed_dates is null or jsonb_typeof(completed_dates) = 'array');
