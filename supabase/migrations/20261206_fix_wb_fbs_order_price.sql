-- WB returns prices in minor units. Keep the order amount as decimal major units.
alter table public.wb_fbs_orders
  alter column price type numeric(12,2) using (price::numeric / 100),
  add column if not exists currency_code integer not null default 643;
notify pgrst, 'reload schema';
