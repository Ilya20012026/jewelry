-- BO-10 operational records. Customer name and phone are intentionally kept local.
create table if not exists public.individual_order_records (
  id bigint primary key,
  payload jsonb not null,
  updated_at timestamptz not null default now()
);
create table if not exists public.individual_order_writeoffs (
  id bigint primary key,
  payload jsonb not null,
  updated_at timestamptz not null default now()
);
alter table public.individual_order_records enable row level security;
alter table public.individual_order_writeoffs enable row level security;
drop policy if exists individual_order_records_app_access on public.individual_order_records;
create policy individual_order_records_app_access on public.individual_order_records
  for all to anon, authenticated using (true) with check (true);
drop policy if exists individual_order_writeoffs_app_access on public.individual_order_writeoffs;
create policy individual_order_writeoffs_app_access on public.individual_order_writeoffs
  for all to anon, authenticated using (true) with check (true);
grant select, insert, update on public.individual_order_records, public.individual_order_writeoffs to anon, authenticated;
grant all on public.individual_order_records, public.individual_order_writeoffs to service_role;
notify pgrst, 'reload schema';
