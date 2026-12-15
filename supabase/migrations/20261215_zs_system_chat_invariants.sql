-- The two system conversations are permanent and cannot be archived or renamed.
create or replace function public.rusich_protect_system_chat()
returns trigger language plpgsql security definer set search_path='' as $$
begin
  if tg_op='DELETE' then
    if old.id in ('announcements','general') then return null; end if;
    return old;
  end if;
  if tg_op='UPDATE' and old.id in ('announcements','general') then
    new.id:=old.id;
  end if;
  if new.id='announcements' then
    new.type:='announcements'; new.title:='📢 Объявления'; new.pinned:=true;
    new.archived:=false; new.responsible_id:=null; new.linked_id:=null; new.linked_type:=null;
  elsif new.id='general' then
    new.type:='general'; new.title:='💬 Общий чат'; new.pinned:=true;
    new.archived:=false; new.responsible_id:=null; new.linked_id:=null; new.linked_type:=null;
  elsif new.type in ('announcements','general') then return null;
  end if;
  return new;
end $$;
revoke all on function public.rusich_protect_system_chat() from public,anon,authenticated;
drop trigger if exists rusich_protect_system_chat on public.chats;
create trigger rusich_protect_system_chat before insert or update or delete on public.chats
for each row execute function public.rusich_protect_system_chat();
create or replace function public.rusich_protect_system_chat_tombstone()
returns trigger language plpgsql set search_path='' as $$
begin
  if new.table_name='chats' and new.id in ('announcements','general') then return null; end if;
  if tg_op='UPDATE' and old.table_name='chats' and old.id in ('announcements','general') then return null; end if;
  return new;
end $$;
revoke all on function public.rusich_protect_system_chat_tombstone() from public,anon,authenticated;
drop trigger if exists rusich_protect_system_chat_tombstone on public.deleted;
create trigger rusich_protect_system_chat_tombstone before insert or update on public.deleted
for each row execute function public.rusich_protect_system_chat_tombstone();
