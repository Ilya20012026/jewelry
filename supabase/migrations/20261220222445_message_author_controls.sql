set local lock_timeout='5s';
alter table public.messages add column edit_version integer not null default 0;

-- Normal clients append only, including retries with ON CONFLICT DO NOTHING.
create policy message_sender on public.messages as restrictive for insert to authenticated
 with check (edit_version=0 and sender_id=(select a.employee_id from public.rusich_app_access a
     where a.user_id=(select auth.uid()) and a.active));
create policy message_updates_via_rpc on public.messages as restrictive for update to authenticated
 using (false) with check(false);
create policy message_deletes_via_rpc on public.messages as restrictive for delete to authenticated
 using (false);
create policy message_markers_insert on public.deleted as restrictive for insert to authenticated
 with check(table_name<>'messages');
create policy message_markers_update on public.deleted as restrictive for update to authenticated
 using (table_name<>'messages') with check(table_name<>'messages');

create function rusich_directory.change_message(p_room text,p_message text,p_version integer,p_action text,p_text text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  actor text; manager boolean; m public.messages; body text:=nullif(btrim(p_text),'');
begin
  select employee_id,access_role in ('manager','owner') into actor,manager
    from public.rusich_app_access where user_id=auth.uid() and active;
  if actor is null or not rusich_directory.permitted('chat') then raise exception 'MESSAGE_DENIED'; end if;
  -- Use the same lock order as whole-room clear/delete.
  perform 1 from public.chats c where c.id=p_room and
    (manager or c.type in ('general','announcements') or c.id in ('general','announcements')
      or exists(select from public.chat_participants p where p.chat_id=c.id and p.employee_id=actor))
    for share;
  if not found then raise exception 'MESSAGE_DENIED'; end if;
  select * into m from public.messages where id=p_message and chat_id=p_room for update;
  if not found then return jsonb_build_object('error','missing'); end if;
  if manager is not true and m.sender_id is distinct from actor then raise exception 'MESSAGE_DENIED'; end if;
  if p_version is distinct from m.edit_version then return jsonb_build_object('error','conflict','message',to_jsonb(m)); end if;
  if p_action='delete' then
    insert into public.deleted(table_name,id,deleted_at) values('messages',m.id,now())
      on conflict(table_name,id) do nothing;
    delete from public.messages where id=m.id;
    update public.notifications set text='Сообщение удалено',link=null,is_read=true,"updatedAt"=now()
      where type='chat_mention' and link='chat:'||p_room||':'||p_message;
    return jsonb_build_object('ok',true,'deleted',p_message);
  elsif p_action='edit' then
    if (coalesce(body,'') !~ '[^[:space:]]' and nullif(m.file_url,'') is null)
      or length(body)>greatest(16000,length(coalesce(m.text,''))) then raise exception 'INVALID_MESSAGE'; end if;
    if body is distinct from m.text then
      update public.messages set text=body,"updatedAt"=now(),edit_version=edit_version+1
        where id=p_message returning * into m;
      if not found then raise exception 'MESSAGE_UNAVAILABLE'; end if;
      update public.notifications set text='Сообщение изменено. Откройте чат, чтобы посмотреть актуальный текст.',"updatedAt"=now()
        where type='chat_mention' and link='chat:'||p_room||':'||p_message;
    end if;
    return jsonb_build_object('ok',true,'message',to_jsonb(m));
  end if;
  raise exception 'INVALID_ACTION';
end $$;

create function public.rusich_change_message(p_room text,p_message text,p_version integer,p_action text,p_text text)
returns jsonb language sql security invoker set search_path='' as $$
  select rusich_directory.change_message(p_room,p_message,p_version,p_action,p_text)
$$;
revoke all on function rusich_directory.change_message(text,text,integer,text,text),
  public.rusich_change_message(text,text,integer,text,text) from public,anon,authenticated;
grant execute on function rusich_directory.change_message(text,text,integer,text,text),
  public.rusich_change_message(text,text,integer,text,text) to authenticated;
