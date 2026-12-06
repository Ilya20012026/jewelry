-- Minimal read-only cache of new WB FBS orders for the Rusich app.
-- Customer address/comment/UID/SKU values are intentionally never stored.
create table if not exists public.wb_fbs_orders (
  id bigint primary key,
  nm_id bigint,
  article text not null default '',
  created_at timestamptz,
  price numeric(12,2) not null default 0,
  currency_code integer not null default 643,
  warehouse_id bigint,
  warehouse_names jsonb not null default '[]'::jsonb,
  updated_at timestamptz not null default now()
);

alter table public.wb_fbs_orders enable row level security;
alter table public.wb_fbs_orders force row level security;
revoke all on public.wb_fbs_orders from public, anon, authenticated;
grant select on public.wb_fbs_orders to anon, authenticated;
grant all on public.wb_fbs_orders to service_role;
drop policy if exists wb_fbs_orders_app_read on public.wb_fbs_orders;
create policy wb_fbs_orders_app_read on public.wb_fbs_orders
  for select to anon, authenticated using (true);
notify pgrst, 'reload schema';
