-- Search phrases and per-product search performance from WB Search Report.
-- Search phrases describe catalog discovery only and contain no buyer identity.
create table if not exists public.wb_search_queries (
  nm_id text not null,
  snapshot_date date not null,
  search_text text not null,
  product_title text,
  vendor_code text,
  frequency numeric(14,4),
  frequency_dynamic numeric(14,4),
  week_frequency numeric(14,4),
  avg_position numeric(14,4),
  avg_position_dynamic numeric(14,4),
  open_card numeric(14,4),
  add_to_cart numeric(14,4),
  orders numeric(14,4),
  currency text not null default 'RUB',
  updated_at timestamptz not null default now(),
  primary key (nm_id, snapshot_date, search_text)
);

create index if not exists wb_search_queries_snapshot_idx
  on public.wb_search_queries (snapshot_date desc, orders desc);
alter table public.wb_search_queries enable row level security;
alter table public.wb_search_queries force row level security;
revoke all on public.wb_search_queries from public, anon, authenticated;
grant select on public.wb_search_queries to anon, authenticated;
grant all on public.wb_search_queries to service_role;
drop policy if exists wb_search_queries_read on public.wb_search_queries;
create policy wb_search_queries_read on public.wb_search_queries
  for select to anon, authenticated using (true);
notify pgrst, 'reload schema';
