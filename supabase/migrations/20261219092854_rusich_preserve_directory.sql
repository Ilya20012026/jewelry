-- The UI promises to preserve contractors when their category is removed.
set local lock_timeout='3s';
alter table public.contractors drop constraint contractors_category_id_fkey,
 add constraint contractors_category_id_fkey foreign key(category_id)
 references public.contractor_categories(id) on delete set null;
create or replace function public.rusich_restore_chat_member(p_chat text,p_member text)
returns boolean language plpgsql security invoker set search_path=pg_catalog as $$
begin
 if not exists(select from public.rusich_app_access where user_id=auth.uid() and active and access_role in ('owner','manager')) then
  raise exception 'Manager required'; end if;
 if not exists(select from public.chats where id=p_chat and type='custom') then raise exception 'Custom chat required'; end if;
 delete from public.deleted where table_name='chat_participants' and id=('['||to_json(p_chat)::text||','||to_json(p_member)::text||']');
 insert into public.chat_participants(chat_id,employee_id) values(p_chat,p_member) on conflict do nothing;
 return exists(select from public.chat_participants where chat_id=p_chat and employee_id=p_member);
end $$;
revoke all on function public.rusich_restore_chat_member(text,text) from public,anon;
grant execute on function public.rusich_restore_chat_member(text,text) to authenticated;
