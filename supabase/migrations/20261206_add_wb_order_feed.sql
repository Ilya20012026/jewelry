-- Private source feed. Keep srid out of public tables and browser responses.
create table if not exists public.wb_order_feed (
  srid text primary key,
  nm_id text,
  chrt_id text,
  created_at timestamptz,
  status_updated_at timestamptz,
  status text not null,
  cancel_type text,
  warehouse_name text,
  warehouse_region text,
  is_mp boolean,
  seller_price numeric(14,2),
  currency text not null default 'RUB',
  is_b2b boolean not null default false,
  updated_at timestamptz not null default now()
);
create index if not exists wb_order_feed_updated_idx on public.wb_order_feed (status_updated_at desc);
create index if not exists wb_order_feed_status_idx on public.wb_order_feed (status, status_updated_at desc);
alter table public.wb_order_feed enable row level security;
alter table public.wb_order_feed force row level security;
revoke all on public.wb_order_feed from public, anon, authenticated;
grant all on public.wb_order_feed to service_role;

-- Safe analytics aggregates, plus archive operations with hashed order keys.
create table if not exists public.wb_order_feed_daily (
  period_date date not null,
  status text not null,
  order_count integer not null default 0,
  seller_price_sum numeric(16,2) not null default 0,
  updated_at timestamptz not null default now(),
  primary key (period_date, status)
);
create table if not exists public.wb_order_archive_operations (
  id bigint primary key,
  wb_order_key text not null,
  wb_order_status text not null,
  nm_id text,
  warehouse_name text,
  product_name text not null,
  article text,
  date date,
  qty integer not null default 1,
  price numeric(14,2),
  sum numeric(14,2),
  cost numeric(14,2),
  cost_known boolean not null default false,
  profit numeric(14,2),
  channel text not null,
  note text not null default '',
  updated_at timestamptz not null default now()
);
create unique index if not exists wb_order_archive_key_status_idx
  on public.wb_order_archive_operations (wb_order_key, wb_order_status);
alter table public.wb_order_feed_daily enable row level security;
alter table public.wb_order_archive_operations enable row level security;
alter table public.wb_order_feed_daily force row level security;
alter table public.wb_order_archive_operations force row level security;
revoke all on public.wb_order_feed_daily, public.wb_order_archive_operations from public, anon, authenticated;
grant select on public.wb_order_feed_daily, public.wb_order_archive_operations to anon, authenticated;
grant all on public.wb_order_feed_daily, public.wb_order_archive_operations to service_role;
drop policy if exists wb_order_feed_daily_app_read on public.wb_order_feed_daily;
create policy wb_order_feed_daily_app_read on public.wb_order_feed_daily
  for select to anon, authenticated using (true);
drop policy if exists wb_order_archive_app_read on public.wb_order_archive_operations;
create policy wb_order_archive_app_read on public.wb_order_archive_operations
  for select to anon, authenticated using (true);
notify pgrst, 'reload schema';
