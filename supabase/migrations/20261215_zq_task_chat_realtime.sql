-- Explicit invitations can restore a former automatic assignee as a manual member.
create or replace function public.rusich_invite_task_chat_member(p_admin text,p_pin text,p_chat text,p_employee text)
returns jsonb language plpgsql security definer set search_path='' as $$
begin
  if coalesce(public.rusich_chat_check_pin(p_admin,p_pin),'') <> 'admin' then
    return jsonb_build_object('ok',false,'error','invalid_pin_or_limit');
  end if;
  if not exists(select 1 from public.chats where id=p_chat and type='task')
    or not exists(select 1 from public.employees where id=p_employee) then
    return jsonb_build_object('ok',false,'error','not_found');
  end if;
  update public.rusich_task_chat_members set managed=false where chat_id=p_chat and employee_id=p_employee;
  insert into public.chat_participants(chat_id,employee_id) values(p_chat,p_employee) on conflict do nothing;
  return jsonb_build_object('ok',true);
end $$;
revoke all on function public.rusich_invite_task_chat_member(text,text,text,text) from public;
grant execute on function public.rusich_invite_task_chat_member(text,text,text,text) to anon,authenticated;
do $$
begin
  if not exists(select 1 from pg_publication_tables where pubname='supabase_realtime' and schemaname='public' and tablename='board_tasks') then
    alter publication supabase_realtime add table public.board_tasks;
  end if;
  if not exists(select 1 from pg_publication_tables where pubname='supabase_realtime' and schemaname='public' and tablename='supplies') then
    alter publication supabase_realtime add table public.supplies;
  end if;
end $$;
