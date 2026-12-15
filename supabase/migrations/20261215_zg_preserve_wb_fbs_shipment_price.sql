alter table public.archive
  add column if not exists "wbPrice" numeric,
  add column if not exists "wbCurrencyCode" integer;
update public.archive a set "wbPrice" = b.price, "wbCurrencyCode" = b.currency_code, "updatedAt" = now()
from public.wb_fbs_orders b
where a.channel = 'WB FBS' and a."wbOrderKey" = b.wb_order_key
  and b.price > 0 and a."wbPrice" is null;
