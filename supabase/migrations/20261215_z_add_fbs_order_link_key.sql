-- A one-way key links an FBS assembly order to its WB order-feed record.
alter table public.wb_fbs_orders add column if not exists wb_order_key text;
create index if not exists wb_fbs_orders_order_key_idx on public.wb_fbs_orders (wb_order_key) where wb_order_key is not null;
notify pgrst, 'reload schema';
