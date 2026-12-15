create or replace function public.rusich_task_chat_trigger()
returns trigger language plpgsql security definer set search_path='' as $$
declare row_data jsonb; kind text; eid text; cid text; lid text;
begin
  if tg_op='UPDATE' and to_jsonb(old)->>'responsible' is not distinct from to_jsonb(new)->>'responsible'
    then return new; end if;
  row_data:=to_jsonb(new);
  kind:=case tg_table_name when 'tasks' then 'task' when 'board_tasks' then 'board'
    when 'batches' then 'batch' when 'supplies' then 'supply' end;
  perform public.rusich_sync_task_chat(kind,row_data->>'id',row_data->>'responsible',
    coalesce(row_data->>'title',row_data->>'productName','Рабочая задача'));
  select min(id) into eid from public.employees
    where lower(trim(name))=lower(trim(coalesce(row_data->>'responsible','')))
      and trim(coalesce(row_data->>'responsible',''))<>''
    having count(*)=1;
  lid:=case when kind='batch' then 'batch_'||(row_data->>'id') else row_data->>'id' end;
  select id into cid from public.chats where linked_type=kind and linked_id=lid
    order by coalesce(archived,false),id limit 1;
  if eid is not null and cid is not null then
    update public.chats set archived=false, "updatedAt"=now() where id=cid and archived;
    insert into public.notifications(id,user_id,type,title,text,link)
    values('taskchat_'||gen_random_uuid()::text,eid,'task_assigned','Вас назначили ответственным',
      coalesce(row_data->>'title',row_data->>'productName','Рабочая задача'),'chat:'||cid);
  end if;
  return new;
end $$;
