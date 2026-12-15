create or replace function public.rusich_push_task_mentions()
returns trigger language plpgsql security definer set search_path = '' as $$
declare j jsonb := to_jsonb(new); oldj jsonb; content text; token text; recipient text; matches integer;
begin
  content := coalesce(j->>'title','') || ' ' || coalesce(j->>'note','');
  if tg_op='UPDATE' then
    oldj := to_jsonb(old);
    if content = coalesce(oldj->>'title','') || ' ' || coalesce(oldj->>'note','') then return new; end if;
  end if;
  for token in select distinct (regexp_matches(content,'@([^[:space:],.;:]+)','g'))[1] loop
    select count(*), min(id) into matches, recipient from public.employees
    where lower(name)=lower(token) or lower(split_part(name,' ',1))=lower(token);
    if matches=1 and recipient is distinct from (
      select id from public.employees where name=j->>'responsible' or id=j->>'responsible' limit 1
    ) then
      perform public.rusich_push_enqueue(tg_table_name||':mention:'||(j->>'id')||':'||recipient||':'||md5(content),
        recipient,'Вас упомянули в задаче',(case when tg_table_name='tasks' then 'task:' else 'board:' end)||(j->>'id'));
    end if;
  end loop;
  return new;
end $$;
revoke all on function public.rusich_push_task_mentions() from public, anon, authenticated;
drop trigger if exists rusich_push_task_mentions on public.tasks;
create trigger rusich_push_task_mentions after insert or update on public.tasks
for each row execute function public.rusich_push_task_mentions();
drop trigger if exists rusich_push_board_mentions on public.board_tasks;
create trigger rusich_push_board_mentions after insert or update on public.board_tasks
for each row execute function public.rusich_push_task_mentions();
