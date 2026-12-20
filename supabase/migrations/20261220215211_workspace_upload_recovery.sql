create or replace function rusich_directory.documents(op text, args jsonb) returns jsonb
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
     'pending',d.kind='file' and obj.name is null, 'title',d.title,'url',d.url,'key',d.object_key,'created',d.created,'protected',d.secret is not null,
     'locked',d.secret is not null and not rusich_directory.can_enter(d.id),'mine',d.author=me,
     'expires',(select expires from rusich_directory.unlocks u where u.folder=d.id and u.member=me and u.session_key=sid and u.expires>now()))
     order by d.kind='folder' desc,lower(d.title)),'[]')
     from rusich_directory.docs d left join storage.objects obj on obj.bucket_id='rusich-docs' and obj.name=d.object_key
     where not d.removed and rusich_directory.can_enter(d.parent)
     and (d.kind<>'file' or obj.name is not null or d.author=me or manager));
 end if;
 if op in ('create','move','remove','rename','password','discard') then perform pg_advisory_xact_lock(26970415); end if;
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
   if item.kind='link' and link is not null then
     if link !~* '^https?://[^[:space:]]+$' or length(link)>4096 then raise exception 'INVALID_URL'; end if;
     update rusich_directory.docs set title=label,url=link where id=item.id;
   else
     update rusich_directory.docs set title=label where id=item.id;
   end if;
 elsif op='discard' and item.kind='file' then
   -- Cancel only an empty reservation, never a stored file.
   if item.author<>me and not manager then raise exception 'DENIED'; end if;
   if exists(select from storage.objects o where o.bucket_id='rusich-docs' and o.name=item.object_key)
     then raise exception 'ALREADY_UPLOADED'; end if;
   update rusich_directory.docs set removed=true where id=item.id;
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
