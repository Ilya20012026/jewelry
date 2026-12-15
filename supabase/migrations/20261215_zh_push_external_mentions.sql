-- A mention can target an employee who is not a participant of the chat.
create or replace function public.rusich_push_external_mention()
returns trigger language plpgsql security definer set search_path = '' as $$
declare j jsonb := to_jsonb(new); chat_id text; is_member boolean;
begin
  if j->>'type' <> 'chat_mention' then return new; end if;
  chat_id := split_part(coalesce(j->>'link',''), ':', 2);
  select exists(
    select 1 from public.chats c where c.id = chat_id and
      (c.type in ('general','announcements') or exists (
        select 1 from public.chat_participants p where p.chat_id = c.id and p.employee_id = j->>'user_id'
      ))
  ) into is_member;
  if not is_member then
    perform public.rusich_push_enqueue('notification:'||(j->>'id'),j->>'user_id','Вас упомянули в чате',j->>'link');
  end if;
  return new;
end $$;
revoke all on function public.rusich_push_external_mention() from public, anon, authenticated;
drop trigger if exists rusich_push_mention on public.notifications;
create trigger rusich_push_mention after insert on public.notifications
for each row execute function public.rusich_push_external_mention();
