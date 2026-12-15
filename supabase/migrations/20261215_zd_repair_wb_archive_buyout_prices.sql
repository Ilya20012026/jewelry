-- Recover only exact order-key matches with a known seller price.
with prices as (
  select o.id, (case when o.wb_order_status = 'buyout' then 1 else -1 end) * f.seller_price as price
  from public.wb_order_archive_operations o
  join public.wb_order_feed f
    on encode(sha256(convert_to('rusich-wb-order:' || f.srid, 'UTF8')), 'hex') = o.wb_order_key
  where f.seller_price > 0
), repaired as (
  update public.wb_order_archive_operations o
  set price = p.price, "sum" = p.price * o.qty,
      profit = case when o.cost_known and o.cost is not null then p.price * o.qty - o.cost else null end
  from prices p where o.id = p.id and (o.price is null or o.price = 0)
  returning o.id, o.price, o."sum", o.profit
)
update public.archive a set price = r.price, "sum" = r."sum", profit = r.profit
from repaired r where a.id = r.id::text and (a.price is null or a.price = 0);
