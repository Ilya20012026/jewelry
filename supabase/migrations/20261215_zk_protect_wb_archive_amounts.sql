-- WB operations are server-owned. Old/offline clients may still upsert stale
-- archive rows, so enforce the canonical amounts at the database boundary.
create or replace function public.rusich_canonical_wb_archive()
returns trigger language plpgsql security definer set search_path = '' as $$
declare op public.wb_order_archive_operations%rowtype;
begin
  if tg_op = 'DELETE' then
    select * into op from public.wb_order_archive_operations where id::text = old.id;
    if found and old."wbOrderKey" = op.wb_order_key then return null; end if;
    return old;
  end if;
  select * into op from public.wb_order_archive_operations where id::text = new.id;
  if found and (new."wbOrderKey" = op.wb_order_key or
      new.channel in ('Поставщик WB','Возврат WB')) then
    new."wbOrderKey" := op.wb_order_key;
    new."wbNmId" := op.nm_id;
    new."wbFulfillment" := op.fulfillment;
    new."dateIso" := op.date;
    new.date := to_char(op.date, 'DD.MM.YYYY');
    new."productName" := op.product_name;
    new."batchId" := 'WB';
    new.qty := op.qty;
    new.price := op.price;
    new."sum" := op."sum";
    new.cost := op.cost;
    new.profit := op.profit;
    new.channel := op.channel;
    new.note := op.note;
    new."updatedAt" := coalesce(op.updated_at, now());
  end if;
  return new;
end $$;
revoke all on function public.rusich_canonical_wb_archive() from public, anon, authenticated;
drop trigger if exists rusich_canonical_wb_archive on public.archive;
create trigger rusich_canonical_wb_archive before insert or update or delete on public.archive
for each row execute function public.rusich_canonical_wb_archive();

-- Reapply the canonical values to existing rows. The trigger copies all fields.
update public.archive a set price = o.price, "sum" = o."sum"
from public.wb_order_archive_operations o
where a.id = o.id::text and a."wbOrderKey" = o.wb_order_key;
