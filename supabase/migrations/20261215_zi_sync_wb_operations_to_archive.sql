-- Publish confirmed WB operations to the archive even when no browser is open.
create or replace function public.rusich_sync_wb_archive()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  insert into public.archive(id, date, "dateIso", "productName", "batchId", qty, price, "sum",
    cost, profit, channel, note, "updatedAt", "wbNmId", "wbOrderKey", "wbFulfillment")
  values(new.id::text, to_char(new.date,'DD.MM.YYYY'), new.date, new.product_name, 'WB', new.qty,
    new.price, new."sum", new.cost, new.profit, new.channel, new.note, now(), new.nm_id,
    new.wb_order_key, new.fulfillment)
  on conflict(id) do update set
    date=excluded.date, "dateIso"=excluded."dateIso", "productName"=excluded."productName",
    qty=excluded.qty, price=excluded.price, "sum"=excluded."sum", cost=excluded.cost,
    profit=excluded.profit, channel=excluded.channel, note=excluded.note, "updatedAt"=now(),
    "wbNmId"=excluded."wbNmId", "wbOrderKey"=excluded."wbOrderKey", "wbFulfillment"=excluded."wbFulfillment"
  where archive."wbOrderKey"=excluded."wbOrderKey";
  return new;
end $$;
revoke all on function public.rusich_sync_wb_archive() from public, anon, authenticated;
drop trigger if exists rusich_sync_wb_archive on public.wb_order_archive_operations;
create trigger rusich_sync_wb_archive after insert or update on public.wb_order_archive_operations
for each row execute function public.rusich_sync_wb_archive();
