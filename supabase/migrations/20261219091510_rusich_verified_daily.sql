create schema if not exists rusich_snapshots;
revoke all on schema rusich_snapshots from public, anon, authenticated, service_role;
create table rusich_snapshots.runs (
  snapshot_id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(), tables integer not null,
  total_rows bigint not null, inventory jsonb not null, definitions jsonb not null
);
create table rusich_snapshots.content (
  snapshot_id uuid not null references rusich_snapshots.runs on delete cascade,
  relation_name text not null, columns_sql text not null, total_rows bigint not null,
  rows_json jsonb not null, primary key(snapshot_id,relation_name)
);
revoke all on all tables in schema rusich_snapshots from public, anon, authenticated, service_role;
-- STABLE functions use the calling statement's snapshot across all SELECTs.
create function rusich_snapshots.read_all()
returns table(rel text, ddl text, n bigint, body jsonb)
language plpgsql stable security invoker set search_path=pg_catalog as $$
declare t record; different boolean;
begin
 for t in select c.oid,c.relname from pg_class c where c.relnamespace='public'::regnamespace
   and c.relkind in ('r','p') and not c.relispartition order by c.relname loop
   rel:=t.relname;
   select string_agg(format('%I %s',attname,format_type(atttypid,atttypmod)),', ' order by attnum)
    into ddl from pg_attribute where attrelid=t.oid and attnum>0 and not attisdropped;
   execute format('select count(*),coalesce(jsonb_agg(to_jsonb(x)),''[]''::jsonb) from public.%I x',rel) into n,body;
   execute format('select exists((select to_jsonb(x) from public.%1$I x except all select to_jsonb(y) from jsonb_populate_recordset(null::public.%1$I,$1) y)
    union all (select to_jsonb(y) from jsonb_populate_recordset(null::public.%1$I,$1) y except all select to_jsonb(x) from public.%1$I x))',rel)
    into different using body;
   if different or n<>jsonb_array_length(body) then raise exception 'Backup verification failed %',rel; end if;
   return next;
 end loop;
end $$;
create function rusich_snapshots.capture()
returns uuid language plpgsql security invoker set search_path=pg_catalog as $$
declare sid uuid; nt int; nr bigint;
begin
 if not pg_try_advisory_xact_lock(hashtextextended('rusich.daily',0)) then raise exception 'Snapshot already running'; end if;
 insert into rusich_snapshots.runs(tables,total_rows,inventory,definitions)
 values (0,0,(select coalesce(jsonb_agg(jsonb_build_object('b',bucket_id,'n',name,'s',(metadata->>'size')::bigint,'version',version,'updated',updated_at)),'[]') from storage.objects),
 jsonb_build_object('columns',(select jsonb_agg(to_jsonb(c)) from information_schema.columns c where table_schema='public'),
 'functions',(select jsonb_agg(pg_get_functiondef(oid)) from pg_proc where pronamespace='public'::regnamespace and prokind='f'),
 'triggers',(select jsonb_agg(pg_get_triggerdef(oid)) from pg_trigger where not tgisinternal and tgrelid in(select oid from pg_class where relnamespace='public'::regnamespace)),
 'policies',(select jsonb_agg(to_jsonb(p)) from pg_policies p where schemaname='public'),
 'indexes',(select jsonb_agg(indexdef) from pg_indexes where schemaname='public'),
 'views',(select jsonb_agg(to_jsonb(v)) from pg_views v where schemaname='public'),
 'constraints',(select jsonb_agg(jsonb_build_array(conrelid::regclass::text,conname,pg_get_constraintdef(oid))) from pg_constraint where connamespace='public'::regnamespace)))
 returning snapshot_id into sid;
 insert into rusich_snapshots.content select sid,* from rusich_snapshots.read_all();
 select count(*),sum(total_rows) into nt,nr from rusich_snapshots.content where snapshot_id=sid;
 if nt<76 or nr=0 then raise exception 'Incomplete snapshot'; end if;
 update rusich_snapshots.runs set tables=nt,total_rows=nr where snapshot_id=sid;
 delete from rusich_snapshots.runs where created_at<now()-interval '14 days'
   and snapshot_id not in(select snapshot_id from rusich_snapshots.runs order by created_at desc limit 7);
 return sid;
end $$;
revoke all on all functions in schema rusich_snapshots from public,anon,authenticated,service_role;
select cron.schedule('rusich-daily-verified','15 0 * * *','select rusich_snapshots.capture()');
select rusich_snapshots.capture();
