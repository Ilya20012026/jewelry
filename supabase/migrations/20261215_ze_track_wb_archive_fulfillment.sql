alter table public.wb_order_archive_operations add column if not exists fulfillment text;
alter table public.archive add column if not exists "wbFulfillment" text;
with matched as (
  select o.id, case when f.is_mp then 'seller' when not f.is_mp then 'wb' end as fulfillment
  from public.wb_order_archive_operations o join public.wb_order_feed f
    on encode(sha256(convert_to('rusich-wb-order:' || f.srid, 'UTF8')), 'hex') = o.wb_order_key
), updated as (
  update public.wb_order_archive_operations o set fulfillment = m.fulfillment, updated_at = now()
  from matched m where o.id = m.id and m.fulfillment is not null returning o.id, o.fulfillment
)
update public.archive a set "wbFulfillment" = u.fulfillment, "updatedAt" = now()
from updated u where a.id = u.id::text;
