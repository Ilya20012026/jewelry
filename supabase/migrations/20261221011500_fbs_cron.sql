-- Single-use ticket, valid only for this scheduled invocation.
create table rusich_directory.fbs_tick (
 singleton boolean primary key default true check(singleton),
 ticket uuid, requested_at timestamptz, request_id bigint
);
alter table rusich_directory.fbs_tick enable row level security;
revoke all on rusich_directory.fbs_tick from public, anon, authenticated;
grant select,update on rusich_directory.fbs_tick to service_role;
insert into rusich_directory.fbs_tick default values;

create function public.rusich_claim_fbs_tick(p_ticket uuid)
returns boolean language sql security invoker set search_path='' as $$
 with used as (
   update rusich_directory.fbs_tick set ticket=null
   where ticket=p_ticket and requested_at>now()-interval '90 seconds' returning 1
 ) select exists(select from used)
$$;
revoke all on function public.rusich_claim_fbs_tick(uuid) from public,anon,authenticated;
grant execute on function public.rusich_claim_fbs_tick(uuid) to service_role;

create function rusich_directory.request_fbs() returns bigint
language plpgsql set search_path='' as $$
declare nonce uuid:=gen_random_uuid(); rid bigint;
begin
  select net.http_post(
    url:='https://kjiybjmisztrwymkwwsg.supabase.co/functions/v1/rusich-fbs-sync',
    headers:='{"Content-Type":"application/json"}'::jsonb,
    body:=jsonb_build_object('ticket',nonce),timeout_milliseconds:=80000
  ) into rid;
  update rusich_directory.fbs_tick set ticket=nonce,requested_at=now(),request_id=rid where singleton;
  return rid;
end $$;
revoke all on function rusich_directory.request_fbs() from public,anon,authenticated;

-- A delayed response from either importer cannot supersede a newer check.
create function rusich_directory.fbs_order_fresh() returns trigger
language plpgsql set search_path='' as $$
begin
 if new.updated_at < old.updated_at then return null; end if;
 return new;
end $$;
revoke all on function rusich_directory.fbs_order_fresh() from public;
create trigger fbs_order_fresh before update on public.wb_fbs_orders
for each row execute function rusich_directory.fbs_order_fresh();
select cron.schedule('rusich-fbs-sync','*/2 * * * *','select rusich_directory.request_fbs()');
notify pgrst,'reload schema';
