-- One assembly order = one unit. No counter to drift on retries.
alter table public.wb_fbs_orders
  add column supplier_status text,
  add column wb_status text,
  add column phase text check (phase in ('active','transit','cancelled','return_check','review')),
  add column tracking boolean not null default true;

create unique index fbs_one_supply on public.supplies ("wbOrderId") where nullif("wbOrderId",'') is not null;
create unique index fbs_one_shipment on public.archive ("wbOrderId") where channel='WB FBS' and nullif("wbOrderId",'') is not null;

-- Keep late reconciliations visible even after WB finalises a sale.
create function rusich_directory.fbs_track() returns trigger
language plpgsql set search_path='' as $$
begin
  if not new.tracking and exists(select from public.supplies where "wbOrderId"=new.id::text and status not in ('done','cancelled'))
    then new.tracking:=true; end if;
  return new;
end $$;
create trigger fbs_track before insert or update on public.wb_fbs_orders
for each row execute function rusich_directory.fbs_track();

create function rusich_directory.fbs_import() returns trigger
language plpgsql set search_path='' as $$
declare
  s public.supplies;
  d date := (coalesce(new.created_at,now()) at time zone 'Europe/Moscow')::date;
  stamp text := to_char(clock_timestamp() at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"');
  label text := 'Поставка ФБС · заказ WB '||new.id;
  next_status text;
begin
  if new.phase is null then return new; end if;
  select * into s from public.supplies where "wbOrderId"=new.id::text for update;
  if not found then
    -- Do not replay old sales or returns. Unconfirmed dispatches require reconciliation.
    if new.phase in ('cancelled','return_check') or new.wb_status='sold' then return new; end if;
    insert into public.supplies(id,title,date,counterparty_name,responsible,status,items,photos,note,
      "wbOrderId","wbOrderKey","wbArticle","wbNmId","wbPrice","wbCurrencyCode","updatedAt")
    values(-new.id,label,d::text,'Wildberries · ФБС','','new',
      jsonb_build_array(jsonb_build_object('qty',1,'stockId',null,'productName',new.article)),
      '[]','Заказ WB #'||new.id,new.id::text,new.wb_order_key,new.article,new.nm_id::text,new.price,new.currency_code,stamp)
      returning * into s;
    insert into public.tasks(id,type,title,date_start,date_end,responsible,note,done,"supplyId","wbOrderId","updatedAt")
      values('wb-fbs-'||new.id,'supply_task',label,d,d,'',new.article,false,s.id,new.id::text,now());
  end if;
  next_status := case
    when s.status in ('done','cancelled') then s.status
    when new.phase='cancelled' and s.status not in ('transit','review') then 'cancelled'
    when new.phase in ('return_check','review','cancelled') then 'review'
    when new.phase='transit' then 'transit'
    else s.status end;
  if next_status is distinct from s.status or (new.wb_order_key is not null and s."wbOrderKey" is distinct from new.wb_order_key) then
    update public.supplies set status=next_status,"updatedAt"=stamp,
      "wbOrderKey"=coalesce(new.wb_order_key,"wbOrderKey") where id=s.id;
  end if;
  if next_status='cancelled' and s.status<>'cancelled' then
    update public.tasks set done=true,title='Отменено · '||label,"updatedAt"=now() where "supplyId"=s.id;
  end if;
  return new;
end $$;
create trigger fbs_import after insert or update on public.wb_fbs_orders
for each row execute function rusich_directory.fbs_import();

-- Reject stale clients even when a cancellation and shipment race.
create function rusich_directory.fbs_guard() returns trigger
language plpgsql set search_path='' as $$
begin
  if nullif(old."wbOrderId",'') is null then
    if tg_op='DELETE' then return old; end if;
    return new;
  end if;
  if tg_op='DELETE' or new."wbOrderId" is distinct from old."wbOrderId"
    or (old.status in ('done','cancelled') and new.status is distinct from old.status)
    or (new.status='cancelled' and old.status<>'cancelled' and not exists(
      select from public.wb_fbs_orders o where o.id=old."wbOrderId"::bigint and o.phase in ('cancelled','return_check')))
    or (new.status='done' and old.status<>'done' and not exists(
      select from public.wb_fbs_orders o where o.id=old."wbOrderId"::bigint
        and (o.phase in ('active','transit','return_check','review') or (old.status='review' and o.phase='cancelled'))
        and o.updated_at>now()-interval '1 hour'))
  then raise exception 'FBS_ORDER_CHANGED'; end if;
  return new;
end $$;
create trigger fbs_guard before update or delete on public.supplies
for each row execute function rusich_directory.fbs_guard();
revoke all on function rusich_directory.fbs_track(),rusich_directory.fbs_import(),rusich_directory.fbs_guard() from public;
