alter table public.supplies
  add column carrier_id text,
  add column carrier_name text,
  add column carrier_phone text,
  add column carrier_contact text,
  add column arrival_date date,
  add column transport_cost numeric(12,2) check (transport_cost between 0 and 9999999999.99),
  add column goods_cost numeric check (goods_cost >= 0 and goods_cost < 'Infinity'::numeric),
  add constraint supplies_transit_dates check (
    case when arrival_date is null then true
      when date ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then arrival_date >= date::date
      else false end
  );

insert into public.contractor_categories(name)
select 'ТК' where not exists (
  select 1 from public.contractor_categories
  where lower(btrim(name)) in (lower('ТК'),'тк','транспортные компании')
);
notify pgrst, 'reload schema';
