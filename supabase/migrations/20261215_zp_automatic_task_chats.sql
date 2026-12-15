alter table public.chats add column if not exists responsible_id text;
create table if not exists public.rusich_task_chat_members (
  chat_id text not null, employee_id text not null, active boolean not null,
  managed boolean not null default true,
  primary key(chat_id,employee_id)
);
alter table public.rusich_task_chat_members enable row level security;
revoke all on public.rusich_task_chat_members from public,anon,authenticated;
grant all on public.rusich_task_chat_members to service_role;

create or replace function public.rusich_guard_task_chat_owner()
returns trigger language plpgsql security definer set search_path='' as $$
declare owner_id text;
begin
  if new.type='task' then
    select employee_id into owner_id from public.rusich_task_chat_members
      where chat_id=new.id and active limit 1;
    new.responsible_id := owner_id;
  end if;
  return new;
end $$;
-- Ownership is written by the sync function after the membership is established.
revoke all on function public.rusich_guard_task_chat_owner() from public,anon,authenticated;
drop trigger if exists rusich_guard_task_chat_owner on public.chats;
create trigger rusich_guard_task_chat_owner before insert or update on public.chats
for each row execute function public.rusich_guard_task_chat_owner();

create or replace function public.rusich_guard_task_chat_member()
returns trigger language plpgsql security definer set search_path='' as $$
begin
  if exists(select 1 from public.rusich_task_chat_members
    where chat_id=new.chat_id and employee_id=new.employee_id and not active and managed) then return null; end if;
  return new;
end $$;
revoke all on function public.rusich_guard_task_chat_member() from public,anon,authenticated;
drop trigger if exists rusich_guard_task_chat_member on public.chat_participants;
create trigger rusich_guard_task_chat_member before insert or update on public.chat_participants
for each row execute function public.rusich_guard_task_chat_member();

create or replace function public.rusich_sync_task_chat(p_kind text,p_id text,p_name text,p_title text,p_chat text default null)
returns void language plpgsql security definer set search_path='' as $$
declare cid text; lid text; eid text; matches integer; old_id text;
begin
  lid := case when p_kind='batch' then 'batch_' || p_id else p_id end;
  if p_chat is null then
    select id into cid from public.chats where linked_type=p_kind and linked_id=lid order by coalesce(archived,false),id limit 1;
  else cid:=p_chat; end if;
  select count(*),min(id) into matches,eid from public.employees
    where lower(trim(name))=lower(trim(coalesce(p_name,''))) and trim(coalesce(p_name,''))<>'';
  if matches<>1 then eid:=null; end if;
  if cid is null and eid is not null then
    cid:='taskchat_' || gen_random_uuid()::text;
    insert into public.chats(id,type,title,linked_type,linked_id,pinned,archived)
      values(cid,'task',coalesce(nullif(p_title,''),'Рабочая задача'),p_kind,lid,false,false);
  end if;
  if cid is null then return; end if;
  -- Only automatically added members are removed on reassignment.
  for old_id in select employee_id from public.rusich_task_chat_members
      where chat_id=cid and active and employee_id is distinct from eid loop
    update public.rusich_task_chat_members set active=false where chat_id=cid and employee_id=old_id;
    delete from public.chat_participants where chat_id=cid and employee_id=old_id
      and exists(select 1 from public.rusich_task_chat_members where chat_id=cid and employee_id=old_id and managed);
  end loop;
  if eid is not null then
    -- Preserve an existing manually added participant on reassignment.
    insert into public.rusich_task_chat_members(chat_id,employee_id,active,managed)
      values(cid,eid,true,not exists(select 1 from public.chat_participants where chat_id=cid and employee_id=eid))
    on conflict(chat_id,employee_id) do update set active=true;
    insert into public.chat_participants(chat_id,employee_id) values(cid,eid) on conflict do nothing;
  end if;
  -- A manually present owner is still recorded for filtering.
  update public.chats set responsible_id=eid, "updatedAt"=now()
    where id=cid and responsible_id is distinct from eid;
end $$;
revoke all on function public.rusich_sync_task_chat(text,text,text,text,text) from public,anon,authenticated;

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
    insert into public.notifications(id,user_id,type,title,text,link)
    values('taskchat_'||gen_random_uuid()::text,eid,'task_assigned','Вас назначили ответственным',
      coalesce(row_data->>'title',row_data->>'productName','Рабочая задача'),'chat:'||cid);
  end if;
  return new;
end $$;
revoke all on function public.rusich_task_chat_trigger() from public,anon,authenticated;
drop trigger if exists rusich_task_chat_sync on public.tasks;
create trigger rusich_task_chat_sync after insert or update of responsible on public.tasks
for each row execute function public.rusich_task_chat_trigger();
drop trigger if exists rusich_task_chat_sync on public.board_tasks;
create trigger rusich_task_chat_sync after insert or update of responsible on public.board_tasks
for each row execute function public.rusich_task_chat_trigger();
drop trigger if exists rusich_task_chat_sync on public.batches;
create trigger rusich_task_chat_sync after insert or update of responsible on public.batches
for each row execute function public.rusich_task_chat_trigger();
drop trigger if exists rusich_task_chat_sync on public.supplies;
create trigger rusich_task_chat_sync after insert or update of responsible on public.supplies
for each row execute function public.rusich_task_chat_trigger();

-- Create discussions for existing active assignments.
do $$
declare r record;
begin
  -- Keep every existing discussion, including historical duplicate links.
  for r in
    select c.id as chat_id,'task' as kind,t.id as source_id,t.responsible,coalesce(t.title,t.product_name) as title
      from public.chats c join public.tasks t on c.linked_id=t.id where c.type='task' and c.linked_type='task'
    union all
    select c.id,'board',t.id::text,t.responsible,t.title from public.chats c
      join public.board_tasks t on c.linked_id=t.id::text where c.type='task' and c.linked_type='board'
    union all
    select c.id,'batch',b.id,b.responsible,b."productName" from public.chats c
      join public.batches b on c.linked_id='batch_'||b.id where c.type='task' and c.linked_type='batch'
    union all
    select c.id,'supply',s.id::text,s.responsible,s.title from public.chats c
      join public.supplies s on c.linked_id=s.id::text where c.type='task' and c.linked_type='supply'
  loop
    perform public.rusich_sync_task_chat(r.kind,r.source_id,r.responsible,r.title,r.chat_id);
  end loop;
  for r in select id,responsible,coalesce(title,product_name) as title from public.tasks
    where not coalesce(done,false) and nullif(trim(responsible),'') is not null loop
    perform public.rusich_sync_task_chat('task',r.id,r.responsible,r.title);
  end loop;
  for r in select id::text as id,responsible,title from public.board_tasks
    where nullif(trim(responsible),'') is not null loop
    perform public.rusich_sync_task_chat('board',r.id,r.responsible,r.title);
  end loop;
  for r in select id,responsible,"productName" as title from public.batches
    where not coalesce(finished,false) and nullif(trim(responsible),'') is not null loop
    perform public.rusich_sync_task_chat('batch',r.id,r.responsible,r.title);
  end loop;
  for r in select id::text as id,responsible,title from public.supplies
    where coalesce(status,'') not in ('done','sent','completed') and nullif(trim(responsible),'') is not null loop
    perform public.rusich_sync_task_chat('supply',r.id,r.responsible,r.title);
  end loop;
end $$;
