-- WB collector owns writes. Preserve existing public read access for the UI.
alter table public.wb_cards enable row level security;
alter table public.wb_funnel enable row level security;
alter table public.wb_prices enable row level security;
alter table public.wb_promotions enable row level security;

revoke insert, update, delete, truncate on public.wb_cards, public.wb_funnel,
  public.wb_prices, public.wb_promotions from public, anon, authenticated;
grant select on public.wb_cards, public.wb_funnel, public.wb_prices, public.wb_promotions to anon, authenticated;
grant all on public.wb_cards, public.wb_funnel, public.wb_prices, public.wb_promotions to service_role;

create policy wb_cards_public_read on public.wb_cards for select to anon, authenticated using (true);
create policy wb_funnel_public_read on public.wb_funnel for select to anon, authenticated using (true);
create policy wb_prices_public_read on public.wb_prices for select to anon, authenticated using (true);
create policy wb_promotions_public_read on public.wb_promotions for select to anon, authenticated using (true);
