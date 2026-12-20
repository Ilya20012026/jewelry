-- Private workspace. No document payloads or credentials in the general sync.
create table rusich_directory.room_pins(
 room text not null, message text not null references public.messages(id) on delete cascade,
 pinned_at timestamptz not null default now(), primary key(room,message)
);
create table rusich_directory.docs(
 id uuid primary key default gen_random_uuid(),
 parent uuid references rusich_directory.docs(id), title text not null check(length(title) between 1 and 180),
 kind text not null check(kind in ('folder','file','link')), url text, object_key text unique,
 secret text, author uuid not null default auth.uid(), created timestamptz not null default now(),
 removed boolean not null default false
);
create index docs_parent on rusich_directory.docs(parent);
create table rusich_directory.unlocks(
 folder uuid references rusich_directory.docs(id) on delete cascade,
 member uuid not null, session_key text not null, expires timestamptz not null,
 primary key(folder,member,session_key)
);
create table rusich_directory.password_attempts(
 member uuid primary key, attempts int not null, since timestamptz not null
);
revoke all on rusich_directory.docs,rusich_directory.unlocks,rusich_directory.password_attempts,rusich_directory.room_pins from public,anon,authenticated;
alter table rusich_directory.docs enable row level security;
alter table rusich_directory.unlocks enable row level security;
alter table rusich_directory.password_attempts enable row level security;
alter table rusich_directory.room_pins enable row level security;

create function rusich_directory.permitted(section text) returns boolean language sql stable security definer set search_path='' as $$
 select exists(select from public.rusich_app_access a join public.employees e on e.id=a.employee_id
 where a.user_id=auth.uid() and a.active and (a.access_role='owner' or e.tab_access is null or e.tab_access ? section))
$$;
create function rusich_directory.pins(room_id text,msg_id text,pin boolean) returns jsonb
language plpgsql security definer set search_path='' as $$
begin
 if not rusich_directory.permitted('chat') or not exists(
   select from public.chats c where c.id=room_id and (public.rusich_app_is_manager()
   or c.type in ('announcements','general') or exists(select from public.chat_participants p
   join public.rusich_app_access a on a.employee_id=p.employee_id
   where a.user_id=auth.uid() and a.active and p.chat_id=room_id))
 ) then raise exception 'DENIED'; end if;
 if msg_id is not null then
   if pin then
     if not exists(select from public.messages where id=msg_id and chat_id=room_id) then raise exception 'NO_MESSAGE'; end if;
     insert into rusich_directory.room_pins(room,message) values(room_id,msg_id) on conflict do nothing;
   else delete from rusich_directory.room_pins where room=room_id and message=msg_id;
   end if;
 end if;
 return (select coalesce(jsonb_agg(p.message order by pinned_at desc),'[]') from rusich_directory.room_pins p
 join public.messages m on m.id=p.message and m.chat_id=p.room where p.room=room_id);
end $$;
create function public.rusich_pins(room_id text,msg_id text,pin boolean) returns jsonb
 language sql security invoker set search_path='' as $$select rusich_directory.pins(room_id,msg_id,pin)$$;

create function rusich_directory.can_enter(folder_id uuid, forbidden uuid default null) returns boolean
language plpgsql stable security definer set search_path='' as $$
declare f rusich_directory.docs; cursor_id uuid:=folder_id;
begin
 if not rusich_directory.permitted('documents') then return false; end if;
 while cursor_id is not null loop
   if cursor_id=forbidden then return false; end if;
   select * into f from rusich_directory.docs where id=cursor_id and kind='folder' and not removed;
   if not found then return false; end if;
   if f.secret is not null and not exists(select from rusich_directory.unlocks u
     where u.folder=f.id and u.member=auth.uid() and u.session_key=auth.jwt()->>'session_id' and u.expires>now())
     then return false; end if;
   cursor_id:=f.parent;
 end loop;
 return true;
end $$;

insert into storage.buckets(id,name,public,file_size_limit) values('rusich-docs','rusich-docs',false,52428800);
create function rusich_directory.object_allowed(key text,writing boolean) returns boolean
language sql stable security definer set search_path='' as $$
 select exists(select from rusich_directory.docs d where d.object_key=key and not d.removed
   and (not writing or d.author=auth.uid()) and rusich_directory.can_enter(d.parent))
$$;
create policy docs_read on storage.objects for select to authenticated
 using (bucket_id='rusich-docs' and rusich_directory.object_allowed(name,false));
create policy docs_upload on storage.objects for insert to authenticated
 with check (bucket_id='rusich-docs' and rusich_directory.object_allowed(name,true));

create function rusich_directory.documents(op text, args jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
 me uuid:=auth.uid(); sid text:=auth.jwt()->>'session_id'; manager boolean:=public.rusich_app_is_manager();
 item_id uuid:=(args->>'id')::uuid; dest uuid:=(args->>'parent')::uuid;
 item rusich_directory.docs; pw text:=nullif(args->>'password','');
 label text:=btrim(args->>'title'); link text:=args->>'url'; tries int; kind_in text:=args->>'kind';
begin
 if me is null or sid is null or not rusich_directory.permitted('documents') then raise exception 'DENIED'; end if;
 if op='lock' then
   delete from rusich_directory.unlocks where member=me and session_key=sid;
   return '{}'::jsonb;
 end if;
 if op='list' then
   return (select coalesce(jsonb_agg(jsonb_build_object('id',d.id,'parent',d.parent,'kind',d.kind,
     'title',d.title,'url',d.url,'key',d.object_key,'created',d.created,'protected',d.secret is not null,
     'locked',d.secret is not null and not rusich_directory.can_enter(d.id),'mine',d.author=me,
     'expires',(select expires from rusich_directory.unlocks u where u.folder=d.id and u.member=me and u.session_key=sid and u.expires>now()))
     order by d.kind='folder' desc,lower(d.title)),'[]')
     from rusich_directory.docs d where not d.removed and rusich_directory.can_enter(d.parent)
     and (d.kind<>'file' or exists(select from storage.objects o where o.bucket_id='rusich-docs' and o.name=d.object_key)));
 end if;
 if op in ('create','move','remove','rename','password') then perform pg_advisory_xact_lock(26970415); end if;
 if op='create' then
   if not rusich_directory.can_enter(dest) then raise exception 'DENIED'; end if;
   if kind_in='link' and (link is null or link !~* '^https?://[^[:space:]]+$' or length(link)>4096) then raise exception 'INVALID_URL'; end if;
   if pw is not null and (not manager or kind_in<>'folder' or length(pw)<8 or octet_length(pw)>72) then raise exception 'INVALID_PASSWORD'; end if;
   insert into rusich_directory.docs(parent,title,kind,url,object_key,secret)
   values(dest,label,kind_in,case when kind_in='link' then link end,
     case when kind_in='file' then gen_random_uuid()::text end,
     case when pw is not null then extensions.crypt(pw,extensions.gen_salt('bf',11)) end)
   returning * into item;
   return jsonb_build_object('id',item.id,'key',item.object_key);
 end if;
 select * into item from rusich_directory.docs where id=item_id and not removed;
 if not found or not rusich_directory.can_enter(item.parent) then raise exception 'DENIED'; end if;
 if op='unlock' and item.secret is not null then
   insert into rusich_directory.password_attempts as a values(me,1,now())
   on conflict(member) do update set attempts=case when a.since<now()-interval '5 minutes' then 1 else a.attempts+1 end,
     since=case when a.since<now()-interval '5 minutes' then now() else a.since end returning attempts into tries;
   if tries>8 then return '{"error":"limit"}'; end if;
   if pw is null or octet_length(pw)>72 or extensions.crypt(pw,item.secret)<>item.secret then return '{"error":"password"}'; end if;
   delete from rusich_directory.password_attempts where member=me;
   insert into rusich_directory.unlocks values(item.id,me,sid,now()+interval '15 minutes')
     on conflict(folder,member,session_key) do update set expires=excluded.expires;
   return '{}'::jsonb;
 end if;
 if item.secret is not null and (not manager or not rusich_directory.can_enter(item.id)) then raise exception 'DENIED'; end if;
 if op='move' then
   if not rusich_directory.can_enter(dest,item.id) then raise exception 'INVALID_DESTINATION'; end if;
   if item.kind='folder' and not manager and item.author<>me then raise exception 'DENIED'; end if;
   update rusich_directory.docs set parent=dest where id=item.id;
 elsif op='rename' then
   if item.author<>me and not manager then raise exception 'DENIED'; end if;
   update rusich_directory.docs set title=label where id=item.id;
 elsif op='remove' then
   if item.author<>me and not manager then raise exception 'DENIED'; end if;
   if exists(select from rusich_directory.docs where parent=item.id and not removed) then raise exception 'NOT_EMPTY'; end if;
   update rusich_directory.docs set removed=true where id=item.id;
 elsif op='password' and manager and item.kind='folder' then
   if pw is not null and (length(pw)<8 or octet_length(pw)>72) then raise exception 'INVALID_PASSWORD'; end if;
   update rusich_directory.docs set secret=case when pw is not null then extensions.crypt(pw,extensions.gen_salt('bf',11)) end where id=item.id;
   delete from rusich_directory.unlocks where folder=item.id;
 else raise exception 'DENIED'; end if;
 return '{}'::jsonb;
end $$;
create function public.rusich_documents(op text,args jsonb) returns jsonb
 language sql security invoker set search_path='' as $$select rusich_directory.documents(op,args)$$;

revoke all on function rusich_directory.permitted(text),rusich_directory.can_enter(uuid,uuid),
 rusich_directory.object_allowed(text,boolean),rusich_directory.pins(text,text,boolean),rusich_directory.documents(text,jsonb),
 public.rusich_documents(text,jsonb),public.rusich_pins(text,text,boolean) from public,anon,authenticated;
grant execute on function rusich_directory.object_allowed(text,boolean),rusich_directory.pins(text,text,boolean),
 rusich_directory.documents(text,jsonb),public.rusich_documents(text,jsonb),public.rusich_pins(text,text,boolean) to authenticated;
