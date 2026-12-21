-- Separate from the shared task feed, chat triggers, notifications and exports.
create function rusich_directory.calendar_employee() returns text
language sql stable security definer set search_path='' as $$
  select employee_id from public.rusich_app_access
  where user_id=auth.uid() and active and rusich_directory.permitted('calendar')
$$;
revoke all on function rusich_directory.calendar_employee() from public,anon;
grant execute on function rusich_directory.calendar_employee() to authenticated;

create table public.personal_calendar_tasks (
  id uuid primary key default gen_random_uuid(),
  author uuid not null references auth.users(id) on delete cascade,
  employee_id text not null,
  title text not null check(length(btrim(title)) between 1 and 300),
  note text not null default '' check(length(note)<=4000),
  date_start date not null,
  date_end date not null check(date_end>=date_start),
  repeat text not null default 'none' check(repeat in ('none','weekly','monthly')),
  done boolean not null default false,
  completed_dates date[] not null default '{}',
  revision integer not null default 0 check(revision>=0),
  check(repeat='none' or date_end=date_start)
);
create index personal_calendar_owner on public.personal_calendar_tasks(author,employee_id,id);
alter table public.personal_calendar_tasks enable row level security;
alter table public.personal_calendar_tasks force row level security;
revoke all on public.personal_calendar_tasks from public,anon,authenticated,service_role;
grant select,delete,insert(id,author,employee_id,title,note,date_start,date_end,repeat),
  update(done,completed_dates,revision) on public.personal_calendar_tasks to authenticated;
create policy personal_tasks_author on public.personal_calendar_tasks for all to authenticated
  using (author=(select auth.uid()) and employee_id=(select rusich_directory.calendar_employee()))
  with check (author=(select auth.uid()) and employee_id=(select rusich_directory.calendar_employee()));
notify pgrst,'reload schema';
