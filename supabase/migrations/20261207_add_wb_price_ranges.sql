-- Preserve the full price range when a WB card has several size variants.
alter table public.wb_prices add column if not exists min_price numeric(14,2);
alter table public.wb_prices add column if not exists max_price numeric(14,2);
alter table public.wb_prices add column if not exists discounted_min_price numeric(14,2);
alter table public.wb_prices add column if not exists discounted_max_price numeric(14,2);
notify pgrst, 'reload schema';
