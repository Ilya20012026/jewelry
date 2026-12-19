-- Compare entire previously read rows under a lock. All production changes in
-- a flush commit together. No privileges beyond the caller's existing RLS.
create or replace function public.rusich_commit_changes(changes jsonb)
returns jsonb language plpgsql security invoker set search_path = pg_catalog, public
as $$
declare
  op jsonb; t text; k text; previous jsonb; proposed jsonb; current_row jsonb;
  saved jsonb; result jsonb := '[]'; names text; fields text; assignments text;
  removed boolean; keytype text;
begin
  if jsonb_typeof(changes) is distinct from 'array' then raise exception 'Expected changes array'; end if;
  for op in select value from jsonb_array_elements(changes) order by value->>'table',value->>'id'
  loop
    t := op->>'table'; k := op->>'id';
    if t is null or t not in ('materials','products','cycles','opokas','batches','stock','archive','tasks','groups','supplies','shifts', 'individual_order_records','individual_order_writeoffs','boards','columns','board_tasks','settings','notifications','chat_reads')
      or coalesce(k,'')='' then raise exception 'Unsupported change'; end if;
    keytype := case when t in ('supplies','individual_order_records','individual_order_writeoffs','boards','columns','board_tasks') then 'bigint' else 'text' end;
    previous := nullif(op->'before','null'::jsonb);
    proposed := nullif(op->'after','null'::jsonb);
    perform pg_advisory_xact_lock(hashtextextended('rusich:'||t||':'||k,0));
    select exists(select from public.deleted where table_name=t and id=k) into removed;
    execute format('select to_jsonb(r) from public.%I r where id=$1::%s for update',t,keytype) into current_row using k;
    if proposed is null then
      if not removed then
        if current_row is distinct from previous then raise exception 'Conflict deleting % %',t,k; end if;
        insert into public.deleted(table_name,id) values(t,k) on conflict do nothing;
        if not exists(select from public.deleted where table_name=t and id=k) then raise exception 'Deletion rejected % %',t,k; end if;
      end if;
      continue;
    end if;
    if t in ('individual_order_records','individual_order_writeoffs') then
      if proposed->'payload' ?| array['customer','phone'] or proposed->'payload'->>'id' is distinct from k then
        raise exception 'Invalid order payload';
      end if;
      if t='individual_order_records' and current_row->'payload'->>'status'='done' and proposed->'payload'->>'status' is distinct from 'done' then
        raise exception 'Completed order %',k;
      end if;
    end if;
    if removed or proposed->>'id' is distinct from k then raise exception 'Deleted or mismatched % %',t,k; end if;
    if exists(select from jsonb_object_keys(proposed) f where not exists(
      select from pg_attribute where attrelid=format('public.%I',t)::regclass and attname=f and attnum>0 and not attisdropped and attgenerated=''))
      then raise exception 'Unknown fields in % %',t,k; end if;
    -- Normalize identifiers and timestamps to their PostgreSQL representation.
    execute format('select to_jsonb(jsonb_populate_record(null::public.%I,$1))',t) into saved using proposed;
    if current_row is distinct from previous then
      if current_row is null or exists(select from jsonb_object_keys(proposed) f where current_row->f is distinct from saved->f)
        then raise exception 'Conflict % %',t,k; end if;
      saved := current_row;
    else
      select string_agg(format('%I',f),','),string_agg(format('v.%I',f),','),
        string_agg(format('%1$I=v.%1$I',f),',') filter(where f<>'id')
        into names,fields,assignments from jsonb_object_keys(proposed) f;
      if current_row is null then
        execute format('insert into public.%1$I as r (%2$s) select %3$s from jsonb_populate_record(null::public.%1$I,$1) v returning to_jsonb(r)',t,names,fields)
          into saved using proposed;
      else
        execute format('update public.%1$I r set %2$s from jsonb_populate_record(null::public.%1$I,$1) v where r.id=v.id returning to_jsonb(r)',t,assignments)
          into saved using proposed;
      end if;
      if saved is null then raise exception 'Rejected % %',t,k; end if;
    end if;
    result := result || jsonb_build_array(jsonb_build_object('table',t,'id',k,'row',saved));
  end loop;
  return result;
end $$;
revoke all on function public.rusich_commit_changes(jsonb) from public,anon;
grant execute on function public.rusich_commit_changes(jsonb) to authenticated;

do $$
declare t text;
begin
  if exists(select from pg_publication where pubname='supabase_realtime' and not puballtables) then
    foreach t in array array['individual_order_records','individual_order_writeoffs','boards','columns','settings','cycles','opokas','contractors','contractor_categories'] loop
      if not exists(select from pg_publication_tables where pubname='supabase_realtime' and schemaname='public' and tablename=t) then
        execute format('alter publication supabase_realtime add table public.%I',t);
      end if;
    end loop;
  end if;
end $$;
