-- Search visibility, positions and product ratings contain no buyer identity.
create table if not exists public.wb_search_product_metrics (
  nm_id text not null,
  snapshot_date date not null,
  title text,
  vendor_code text,
  main_photo text,
  is_advertised boolean not null default false,
  is_substituted_sku boolean not null default false,
  is_card_rated boolean not null default false,
  rating numeric(8,3),
  feedback_rating numeric(8,3),
  price_min numeric(14,2),
  price_max numeric(14,2),
  avg_position numeric(14,4),
  avg_position_dynamic numeric(14,4),
  median_position numeric(14,4),
  visibility numeric(14,4),
  open_card numeric(14,4),
  add_to_cart numeric(14,4),
  open_to_cart numeric(14,4),
  orders numeric(14,4),
  cart_to_order numeric(14,4),
  currency text not null default 'RUB',
  updated_at timestamptz not null default now(),
  primary key (nm_id, snapshot_date)
);
create index if not exists wb_search_product_metrics_date_idx on public.wb_search_product_metrics (snapshot_date desc, avg_position asc);
alter table public.wb_search_product_metrics enable row level security;
alter table public.wb_search_product_metrics force row level security;
revoke all on public.wb_search_product_metrics from public, anon, authenticated;
grant select on public.wb_search_product_metrics to anon, authenticated;
grant all on public.wb_search_product_metrics to service_role;
drop policy if exists wb_search_product_metrics_read on public.wb_search_product_metrics;
create policy wb_search_product_metrics_read on public.wb_search_product_metrics
  for select to anon, authenticated using (true);
notify pgrst, 'reload schema';
