create table public.rusich_supply_finance (
  supply_id text primary key check (length(btrim(supply_id)) between 1 and 200),
  source text not null check (length(btrim(source)) between 1 and 200),
  sold integer not null check (sold >= 0),
  returned integer not null check (returned between 0 and sold),
  sales numeric(14,2) not null check (sales >= 0 and sales < 'Infinity'::numeric),
  refunds numeric(14,2) not null check (refunds between 0 and sales),
  commissions numeric(14,2) not null check (abs(commissions) < 'Infinity'::numeric),
  services numeric(14,2) not null check (abs(services) < 'Infinity'::numeric),
  restock_cost numeric(14,2) not null check (restock_cost >= 0 and restock_cost < 'Infinity'::numeric and (returned > 0 or restock_cost = 0)),
  updated_at timestamptz not null default now()
);

alter table public.rusich_supply_finance enable row level security;
revoke all on public.rusich_supply_finance from public, anon, authenticated;
grant select, insert, update on public.rusich_supply_finance to authenticated;

create policy rusich_supply_finance_manager on public.rusich_supply_finance for all to authenticated
using ((select public.rusich_app_is_manager()))
with check ((select public.rusich_app_is_manager()));

notify pgrst, 'reload schema';
