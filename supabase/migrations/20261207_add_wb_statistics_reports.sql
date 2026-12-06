-- Preliminary Main Reports rows are private; only daily count/amount aggregates
-- are readable from the client and are never used as accounting payouts.
create table if not exists public.wb_statistics_rows (
  source text not null check (source in ('orders', 'sales')),
  srid_hash text not null,
  event_date date not null,
  last_change_at timestamptz,
  nm_id text,
  supplier_article text,
  warehouse_type text,
  preliminary_price numeric(14,2),
  is_cancel boolean not null default false,
  is_return boolean not null default false,
  updated_at timestamptz not null default now(),
  primary key (source, srid_hash)
);
create index if not exists wb_statistics_rows_date_idx on public.wb_statistics_rows (event_date, source);
alter table public.wb_statistics_rows enable row level security;
alter table public.wb_statistics_rows force row level security;
revoke all on public.wb_statistics_rows from public, anon, authenticated;
grant all on public.wb_statistics_rows to service_role;

create table if not exists public.wb_statistics_daily (
  period_date date not null,
  source text not null check (source in ('orders', 'sales')),
  row_count integer not null default 0,
  cancel_count integer not null default 0,
  return_count integer not null default 0,
  preliminary_price_sum numeric(16,2) not null default 0,
  updated_at timestamptz not null default now(),
  primary key (period_date, source)
);
alter table public.wb_statistics_daily enable row level security;
alter table public.wb_statistics_daily force row level security;
revoke all on public.wb_statistics_daily from public, anon, authenticated;
grant select on public.wb_statistics_daily to anon, authenticated;
grant all on public.wb_statistics_daily to service_role;
drop policy if exists wb_statistics_daily_read on public.wb_statistics_daily;
create policy wb_statistics_daily_read on public.wb_statistics_daily
  for select to anon, authenticated using (true);
notify pgrst, 'reload schema';
