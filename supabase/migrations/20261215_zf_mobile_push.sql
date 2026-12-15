create extension if not exists pg_net with schema extensions;
create extension if not exists pg_cron;

create table if not exists public.rusich_push_config (
  id text primary key, public_key text not null, private_key text not null, dispatch_secret text not null
);
create table if not exists public.rusich_push_subscriptions (
  endpoint text primary key, employee_id text not null, subscription jsonb not null,
  updated_at timestamptz not null default now()
);
create table if not exists public.rusich_push_queue (
  id bigint generated always as identity primary key, event_key text not null unique,
  employee_id text not null, payload jsonb not null, attempts integer not null default 0,
  available_at timestamptz not null default now(), locked_until timestamptz
);
create table if not exists public.rusich_push_limits (
  employee_id text primary key, window_start timestamptz not null, attempts integer not null
);
alter table public.rusich_push_config enable row level security;
alter table public.rusich_push_subscriptions enable row level security;
alter table public.rusich_push_queue enable row level security;
alter table public.rusich_push_limits enable row level security;
revoke all on public.rusich_push_config, public.rusich_push_subscriptions, public.rusich_push_queue, public.rusich_push_limits from public, anon, authenticated;
grant all on public.rusich_push_config, public.rusich_push_subscriptions, public.rusich_push_queue, public.rusich_push_limits to service_role;
grant usage, select on sequence public.rusich_push_queue_id_seq to service_role;

create or replace function public.rusich_push_allow_attempt(p_employee text)
returns boolean language plpgsql security definer set search_path = '' as $$
declare n integer;
begin
  insert into public.rusich_push_limits(employee_id,window_start,attempts) values(p_employee,now(),1)
  on conflict(employee_id) do update set
    attempts=case when rusich_push_limits.window_start < now()-interval '10 minutes' then 1 else rusich_push_limits.attempts+1 end,
    window_start=case when rusich_push_limits.window_start < now()-interval '10 minutes' then now() else rusich_push_limits.window_start end
  returning attempts into n;
  return n <= 10;
end $$;
create or replace function public.rusich_push_claim()
returns setof public.rusich_push_queue language sql security definer set search_path = '' as $$
  update public.rusich_push_queue q set locked_until=now()+interval '2 minutes', attempts=q.attempts+1
  where q.id in (select id from public.rusich_push_queue where available_at<=now()
    and (locked_until is null or locked_until<now()) and attempts<8
    order by id limit 50 for update skip locked) returning q.*;
$$;
revoke all on function public.rusich_push_allow_attempt(text), public.rusich_push_claim() from public, anon, authenticated;
grant execute on function public.rusich_push_allow_attempt(text), public.rusich_push_claim() to service_role;

create or replace function public.rusich_push_wake()
returns void language plpgsql security definer set search_path = '' as $$
declare secret text;
begin
  select dispatch_secret into secret from public.rusich_push_config where id='main';
  if secret is not null then
    perform net.http_post(url := 'https://kjiybjmisztrwymkwwsg.supabase.co/functions/v1/rusich-push',
      headers := jsonb_build_object('Content-Type','application/json','x-rusich-dispatch',secret),
      body := '{"action":"dispatch"}'::jsonb);
  end if;
exception when others then
  -- The queue remains available for the scheduled retry.
  raise warning 'Push wake failed';
end $$;
revoke all on function public.rusich_push_wake() from public, anon, authenticated;

create or replace function public.rusich_push_enqueue(p_key text,p_employee text,p_title text,p_link text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if p_employee is null or not exists(select 1 from public.rusich_push_subscriptions where employee_id=p_employee) then return; end if;
  insert into public.rusich_push_queue(event_key,employee_id,payload)
  values(p_key,p_employee,jsonb_build_object('title',p_title,'body','Откройте РУСИЧЪ для просмотра','link',p_link))
  on conflict(event_key) do nothing;
  if found then perform public.rusich_push_wake(); end if;
end $$;
revoke all on function public.rusich_push_enqueue(text,text,text,text) from public, anon, authenticated;

create or replace function public.rusich_push_on_event()
returns trigger language plpgsql security definer set search_path = '' as $$
declare j jsonb := to_jsonb(new); oldj jsonb; e record; ident text;
begin
  if tg_op='UPDATE' then oldj:=to_jsonb(old); end if;
  if tg_table_name='messages' then
    for e in select distinct emp.id from public.employees emp
      join public.chats c on c.id=j->>'chat_id'
      where emp.id is distinct from j->>'sender_id'
        and (c.type in ('general','announcements') or exists
          (select 1 from public.chat_participants p where p.chat_id=c.id and p.employee_id=emp.id))
    loop
      perform public.rusich_push_enqueue('message:'||(j->>'id')||':'||e.id,e.id,
        case when coalesce(j->>'text','') like '%@%' then 'Новое сообщение или упоминание' else 'Новое сообщение в чате' end,
        'chat:'||(j->>'chat_id'));
    end loop;
  elsif tg_table_name in ('tasks','board_tasks') then
    if tg_op='UPDATE' and oldj->>'responsible' is not distinct from j->>'responsible' then return new; end if;
    for e in select id from public.employees where name=j->>'responsible' or id=j->>'responsible' loop
      ident:=tg_table_name||':'||(j->>'id')||':'||e.id||':'||coalesce(j->>'updatedAt','');
      perform public.rusich_push_enqueue(ident,e.id,'Вам назначена задача',
        (case when tg_table_name='tasks' then 'task:' else 'board:' end)||(j->>'id'));
    end loop;
  elsif tg_table_name='notifications' then
    if j->>'type' not in ('chat_mention','task_assigned') then
      perform public.rusich_push_enqueue('notification:'||(j->>'id'),j->>'user_id',
        coalesce(j->>'title','Новое уведомление'),j->>'link');
    end if;
  end if;
  return new;
end $$;
revoke all on function public.rusich_push_on_event() from public, anon, authenticated;
drop trigger if exists rusich_push_message on public.messages;
create trigger rusich_push_message after insert on public.messages for each row execute function public.rusich_push_on_event();
drop trigger if exists rusich_push_task on public.tasks;
create trigger rusich_push_task after insert or update on public.tasks for each row execute function public.rusich_push_on_event();
drop trigger if exists rusich_push_board_task on public.board_tasks;
create trigger rusich_push_board_task after insert or update on public.board_tasks for each row execute function public.rusich_push_on_event();
drop trigger if exists rusich_push_notification on public.notifications;
create trigger rusich_push_notification after insert on public.notifications for each row execute function public.rusich_push_on_event();
select cron.schedule('rusich-push-retry','* * * * *',
  'select public.rusich_push_wake() where exists (select 1 from public.rusich_push_queue where available_at<=now() and attempts<8 and (locked_until is null or locked_until<now()))');
