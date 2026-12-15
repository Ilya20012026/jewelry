create or replace function public.rusich_clear_chat(p_employee text,p_pin text,p_chat text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare n integer;
begin
  if coalesce(public.rusich_chat_check_pin(p_employee,p_pin),'') <> 'admin' then
    return jsonb_build_object('ok',false,'error','invalid_pin_or_limit');
  end if;
  perform 1 from public.chats where id=p_chat for update;
  if not found then return jsonb_build_object('ok',false,'error','missing_chat'); end if;
  insert into public.deleted(table_name,id,deleted_at)
  select 'messages',id,now() from public.messages where chat_id=p_chat
  on conflict(table_name,id) do update set deleted_at=excluded.deleted_at;
  delete from public.messages where chat_id=p_chat;
  get diagnostics n = row_count;
  delete from public.chat_reads where chat_id=p_chat;
  return jsonb_build_object('ok',true,'count',n);
end $$;
revoke all on function public.rusich_clear_chat(text,text,text) from public;
grant execute on function public.rusich_clear_chat(text,text,text) to anon,authenticated;
create or replace function public.rusich_guard_cleared_message()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if exists(select 1 from public.deleted where table_name='messages' and id=new.id)
  then return null; end if;
  return new;
end $$;
revoke all on function public.rusich_guard_cleared_message() from public,anon,authenticated;
drop trigger if exists rusich_guard_cleared_message on public.messages;
create trigger rusich_guard_cleared_message before insert or update on public.messages
for each row execute function public.rusich_guard_cleared_message();
create or replace function public.rusich_keep_chat_tombstone()
returns trigger language plpgsql set search_path = '' as $$
begin
  if old.table_name in ('chats','messages') then return null; end if;
  return old;
end $$;
