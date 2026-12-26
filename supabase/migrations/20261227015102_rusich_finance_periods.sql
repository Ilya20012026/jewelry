create table public.rusich_finance_periods (
  month date primary key check (extract(day from month) = 1),
  net_revenue numeric(14,2) not null check (abs(net_revenue) < 'Infinity'::numeric),
  cost_of_sales numeric(14,2) not null check (abs(cost_of_sales) < 'Infinity'::numeric),
  marketplace_cost numeric(14,2) not null check (abs(marketplace_cost) < 'Infinity'::numeric),
  shipping_cost numeric(14,2) not null check (abs(shipping_cost) < 'Infinity'::numeric),
  operating_cost numeric(14,2) not null check (abs(operating_cost) < 'Infinity'::numeric),
  updated_at timestamptz not null default now()
);

alter table public.rusich_finance_periods enable row level security;
revoke all on public.rusich_finance_periods from public, anon, authenticated;
grant select, insert, update on public.rusich_finance_periods to authenticated;

create policy rusich_finance_read on public.rusich_finance_periods for select to authenticated
using ((select public.rusich_app_is_manager()));
create policy rusich_finance_insert on public.rusich_finance_periods for insert to authenticated
with check ((select public.rusich_app_is_manager()));
create policy rusich_finance_update on public.rusich_finance_periods for update to authenticated
using ((select public.rusich_app_is_manager()))
with check ((select public.rusich_app_is_manager()));

notify pgrst, 'reload schema';
