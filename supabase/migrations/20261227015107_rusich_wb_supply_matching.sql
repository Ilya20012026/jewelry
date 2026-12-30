alter table public.wb_finance_details
  add column wb_order_key text,
  add column wb_assembly_id text,
  add column wb_gi_id text,
  add column wb_report_type integer,
  add column wb_currency text,
  add column wb_operation text,
  add column wb_reward numeric(16,4),
  add column wb_reward_vat numeric(16,4);

create index wb_finance_match_order on public.wb_finance_details (wb_order_key, rrd_id) where wb_order_key is not null;
create index wb_finance_match_assembly on public.wb_finance_details (wb_assembly_id, rrd_id) where wb_assembly_id is not null;
create index wb_finance_match_supply on public.wb_finance_details (wb_gi_id, rrd_id) where wb_gi_id is not null;

create table public.rusich_wb_fbo_links (
  supply_id text primary key check (length(btrim(supply_id)) between 1 and 200),
  wb_gi_id text not null unique check (wb_gi_id ~ '^[1-9][0-9]{0,18}$')
);

alter table public.rusich_wb_fbo_links enable row level security;
revoke all on public.rusich_wb_fbo_links from public, anon, authenticated;
grant select, insert, update on public.rusich_wb_fbo_links to authenticated;

create policy rusich_wb_fbo_links_manager on public.rusich_wb_fbo_links for all to authenticated
using ((select public.rusich_app_is_manager()))
with check ((select public.rusich_app_is_manager()));

create table public.rusich_wb_return_links (
  rrd_id bigint primary key references public.wb_finance_details(rrd_id) on delete cascade,
  supply_id text not null,
  linked_at timestamptz not null default now(),
  linked_by uuid not null default auth.uid()
);
create index rusich_wb_return_links_supply on public.rusich_wb_return_links(supply_id,rrd_id);
alter table public.rusich_wb_return_links enable row level security;
revoke all on public.rusich_wb_return_links from public,anon,authenticated;
grant select on public.rusich_wb_return_links to authenticated;
create policy rusich_wb_return_links_manager on public.rusich_wb_return_links for select to authenticated
using ((select public.rusich_app_is_manager()));

create function public.rusich_wb_link_return(p_rrd bigint,p_supply text,p_remove boolean default false)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null or public.rusich_app_is_manager() is distinct from true then raise exception 'DENIED'; end if;
  if p_remove then
    delete from public.rusich_wb_return_links where rrd_id=p_rrd and supply_id=p_supply;
    return;
  end if;
  if not exists (
    select from public.supplies s where s.id::text=p_supply and nullif(s."shippedAt"::text,'') is not null
    and (s.fulfillment='fbo' or nullif(s."wbOrderId",'') is not null)
  ) then raise exception 'INVALID_SUPPLY'; end if;
  if not exists (
    select from public.wb_finance_details w where w.rrd_id=p_rrd
    and w.wb_operation='Возврат' and w.document_type='Возврат' and w.wb_currency='RUB'
    and w.wb_report_type in (1,2) and w.wb_gi_id is null and w.wb_assembly_id is null
    and not exists (select from public.supplies s
      where s."wbOrderKey"=w.wb_order_key and nullif(s."wbOrderId",'') is not null)
    and not exists (select from public.wb_finance_details sale
      join public.rusich_wb_fbo_links fbo on fbo.wb_gi_id=sale.wb_gi_id
      where sale.wb_order_key=w.wb_order_key and sale.wb_operation='Продажа')
  ) then raise exception 'INVALID_RETURN'; end if;
  insert into public.rusich_wb_return_links(rrd_id,supply_id) values(p_rrd,p_supply);
end $$;
revoke all on function public.rusich_wb_link_return(bigint,text,boolean) from public,anon,authenticated;
grant execute on function public.rusich_wb_link_return(bigint,text,boolean) to authenticated;

notify pgrst, 'reload schema';
