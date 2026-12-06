-- Cross-device read state for internal messenger conversations.
create table if not exists public.chat_reads (
  id text primary key,
  chat_id text not null,
  employee_id text not null,
  read_at timestamptz not null,
  updated_at timestamptz not null default now(),
  unique (chat_id, employee_id)
);

alter table public.chat_reads enable row level security;
alter table public.chat_reads force row level security;
drop policy if exists chat_reads_app_access on public.chat_reads;
create policy chat_reads_app_access on public.chat_reads
  for all to anon, authenticated using (true) with check (true);
grant select, insert, update, delete on public.chat_reads to anon, authenticated;
grant all on public.chat_reads to service_role;
notify pgrst, 'reload schema';
