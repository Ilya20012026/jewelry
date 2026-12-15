-- Private assistant state. Only the Edge Function's service role may access it.
create table if not exists public.rusich_ai_profiles (
  user_id uuid primary key references auth.users(id) on delete cascade, employee_id text,
  preferences jsonb not null default '{}'::jsonb
);
create table if not exists public.rusich_ai_reminders (
  id uuid primary key default gen_random_uuid(), owner_id uuid not null references auth.users(id) on delete cascade,
  title text not null, due_at timestamptz not null, delivered_at timestamptz, created_at timestamptz not null default now()
);
create table if not exists public.rusich_ai_events (
  id uuid primary key default gen_random_uuid(), owner_id uuid not null references auth.users(id) on delete cascade,
  event_key text not null, title text not null, body text not null, created_at timestamptz not null default now(),
  unique(owner_id,event_key)
);
create table if not exists public.rusich_ai_requests (
  id uuid primary key default gen_random_uuid(), owner_id uuid not null references auth.users(id) on delete cascade,
  kind text not null check(kind in ('task','code')), payload jsonb not null,
  created_at timestamptz not null default now(), result_id text
);
create table if not exists public.rusich_ai_limits (
  user_id uuid primary key, window_start timestamptz not null, calls integer not null
);
create table if not exists public.rusich_ai_wb_cache (
  scope text primary key, payload jsonb not null, fetched_at timestamptz not null default now()
);
alter table public.rusich_ai_profiles enable row level security;
alter table public.rusich_ai_reminders enable row level security;
alter table public.rusich_ai_events enable row level security;
alter table public.rusich_ai_requests enable row level security;
alter table public.rusich_ai_limits enable row level security;
alter table public.rusich_ai_wb_cache enable row level security;
revoke all on public.rusich_ai_profiles, public.rusich_ai_reminders, public.rusich_ai_events, public.rusich_ai_requests, public.rusich_ai_limits, public.rusich_ai_wb_cache from public,anon,authenticated;
grant all on public.rusich_ai_profiles, public.rusich_ai_reminders, public.rusich_ai_events, public.rusich_ai_requests, public.rusich_ai_limits, public.rusich_ai_wb_cache to service_role;

create or replace function public.rusich_ai_allow_call(p_user uuid) returns boolean
language plpgsql security definer set search_path='' as $$
declare n integer;
begin
  insert into public.rusich_ai_limits values(p_user,now(),1)
  on conflict(user_id) do update set
    calls=case when rusich_ai_limits.window_start < now()-interval '1 hour' then 1 else rusich_ai_limits.calls+1 end,
    window_start=case when rusich_ai_limits.window_start < now()-interval '1 hour' then now() else rusich_ai_limits.window_start end
  returning calls into n;
  return n<=30;
end $$;
revoke all on function public.rusich_ai_allow_call(uuid) from public,anon,authenticated;
grant execute on function public.rusich_ai_allow_call(uuid) to service_role;
grant execute on function public.rusich_chat_check_pin(text,text) to service_role;

-- Commit a confirmed action and its audit record in one transaction.
create or replace function public.rusich_ai_confirm(p_owner uuid,p_request uuid,p_payload jsonb)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare k text:=p_payload->>'kind'; t text:=p_payload->>'title';
  rid text; previous public.rusich_ai_requests%rowtype; due date; responsible text;
begin
  if k not in ('task','reminder','code') or coalesce(length(trim(t)),0) not between 1 and 180 then
    raise exception 'invalid_proposal';
  end if;
  insert into public.rusich_ai_requests(id,owner_id,kind,payload)
    values(p_request,p_owner,k,p_payload) on conflict do nothing;
  if not found then
    select * into previous from public.rusich_ai_requests where id=p_request and owner_id=p_owner;
    if not found or previous.payload<>p_payload then raise exception 'invalid_proposal'; end if;
    return jsonb_build_object('ok',true,'result_id',previous.result_id,'existing',true);
  end if;
  if k='reminder' then
    insert into public.rusich_ai_reminders(owner_id,title,due_at)
      values(p_owner,left(t||' — '||coalesce(p_payload->>'details',''),4200),(p_payload->>'due_at')::timestamptz)
      returning id::text into rid;
  elsif k='task' then
    responsible:=coalesce(p_payload->>'responsible','');
    if responsible<>'' and (select count(*) from public.employees where name=responsible)<>1 then
      raise exception 'unknown_responsible';
    end if;
    due:=coalesce(nullif(left(coalesce(p_payload->>'due_at',''),10),'')::date,(now() at time zone 'Europe/Moscow')::date);
    rid:='ai_'||p_request::text;
    insert into public.tasks(id,type,title,date_start,date_end,responsible,repeat,note,done,batch_created,"updatedAt")
      values(rid,'task',t,due::text,due::text,responsible,'none',coalesce(p_payload->>'details',''),false,false,now());
  end if;
  update public.rusich_ai_requests set result_id=rid where id=p_request;
  return jsonb_build_object('ok',true,'result_id',rid);
end $$;
revoke all on function public.rusich_ai_confirm(uuid,uuid,jsonb) from public,anon,authenticated;
grant execute on function public.rusich_ai_confirm(uuid,uuid,jsonb) to service_role;

-- Reuse the existing push queue when the owner has linked an admin employee.
create or replace function public.rusich_ai_push_event() returns trigger
language plpgsql security definer set search_path='' as $$
declare employee text;
begin
  select employee_id into employee from public.rusich_ai_profiles where user_id=new.owner_id;
  if employee is not null then
    perform public.rusich_push_enqueue('ai:'||new.id,employee,new.title,'assistant:inbox');
  end if;
  return new;
end $$;
revoke all on function public.rusich_ai_push_event() from public,anon,authenticated;
drop trigger if exists rusich_ai_push_event on public.rusich_ai_events;
create trigger rusich_ai_push_event after insert on public.rusich_ai_events
for each row execute function public.rusich_ai_push_event();

-- Runs independently of open browser tabs. Each event has a stable deduplication key.
create or replace function public.rusich_ai_tick() returns void
language plpgsql security definer set search_path='' as $$
declare owner uuid; r record; today date := (now() at time zone 'Europe/Moscow')::date;
begin
  for owner in select user_id from public.wb_analytics_access where access_role='owner' loop
    for r in update public.rusich_ai_reminders set delivered_at=now()
      where owner_id=owner and delivered_at is null and due_at<=now()
      returning id,title loop
      insert into public.rusich_ai_events(owner_id,event_key,title,body)
      values(owner,'reminder:'||r.id,'Напоминание',r.title) on conflict do nothing;
    end loop;
    -- Today's signals fire only after exceeding a full-day historical baseline.
    for r in
      with daily as (
        select f.nm_id::text nm,f.date::date day_key,
          sum(coalesce((to_jsonb(f)->>'view_count')::numeric,0)) views
        from public.wb_funnel f where f.date::date between today-7 and today
        group by f.nm_id,f.date::date
      )
      select d.nm,d.views current_views,avg(h.views) baseline
      from daily d join daily h on h.nm=d.nm and h.day_key between today-7 and today-1
      where d.day_key=today group by d.nm,d.views
    loop
      if r.current_views>=20 and r.current_views>=2*greatest(r.baseline,1) then
        insert into public.rusich_ai_events(owner_id,event_key,title,body)
        values(owner,'views:'||r.nm||':'||today,'Рост показов товара',
          'Артикул WB '||r.nm||': '||r.current_views||' показов сегодня, среднее за предыдущие дни '||round(r.baseline,1))
        on conflict do nothing;
      end if;
    end loop;
    for r in
      with daily as (
        select f.nm_id::text nm,f.date::date day_key,sum(f.clicks)::numeric clicks
        from public.wb_advertising_metrics f where f.date::date between today-7 and today
        group by f.nm_id,f.date::date
      )
      select d.nm,d.clicks current_clicks,avg(h.clicks) baseline
      from daily d join daily h on h.nm=d.nm and h.day_key between today-7 and today-1
      where d.day_key=today group by d.nm,d.clicks
    loop
      if r.current_clicks>=20 and r.current_clicks>=2*greatest(r.baseline,1) then
        insert into public.rusich_ai_events(owner_id,event_key,title,body)
        values(owner,'clicks-today:'||r.nm||':'||today,'Рост рекламных кликов сегодня',
          'Артикул WB '||r.nm||': '||r.current_clicks||' кликов сегодня, среднее ранее '||round(r.baseline,1))
        on conflict do nothing;
      end if;
    end loop;
    for r in
      select distinct on (s.nm_id) s.nm_id,s.title,s.fbs_quantity,s.fbo_quantity,s.date
      from public.wb_stocks s where s.date::date>=today-2
      order by s.nm_id,s.date desc
    loop
      if r.fbs_quantity is not null and r.fbo_quantity is not null
        and r.fbs_quantity+r.fbo_quantity<=5 then
        insert into public.rusich_ai_events(owner_id,event_key,title,body)
        values(owner,'wb-stock:'||r.nm_id||':'||today,'Низкий остаток WB',
          coalesce(r.title,r.nm_id::text)||': ФБС '||r.fbs_quantity||', ФБО '||r.fbo_quantity||
          '. Снимок: '||r.date) on conflict do nothing;
      end if;
    end loop;
    for r in select to_jsonb(m) as j from public.materials m loop
      if coalesce(r.j->>'minStock','') ~ '^[0-9]+([.][0-9]+)?$'
        and coalesce(r.j->>'stock','') ~ '^-?[0-9]+([.][0-9]+)?$'
        and coalesce(r.j->>'infinite','false') <> 'true'
        and (r.j->>'minStock')::numeric>0
        and (r.j->>'stock')::numeric <= (r.j->>'minStock')::numeric then
        insert into public.rusich_ai_events(owner_id,event_key,title,body)
        values(owner,'stock:'||coalesce(r.j->>'id','')||':'||today,'Низкий остаток',
          coalesce(r.j->>'name','Материал')||': '||(r.j->>'stock')||' при минимуме '||(r.j->>'minStock'))
        on conflict do nothing;
      end if;
    end loop;
    for r in
      select f.nm_id::text as nm, sum(f.clicks)::numeric as current_clicks,
        (select avg(x.clicks) from (select sum(h.clicks)::numeric clicks from public.wb_advertising_metrics h
          where h.nm_id=f.nm_id and h.date::date between today-8 and today-2
          group by h.date::date) x) as baseline
      from public.wb_advertising_metrics f where f.date::date=today-1 group by f.nm_id
    loop
      if r.baseline is not null and r.current_clicks>=20 and r.current_clicks>=2*greatest(r.baseline,1) then
        insert into public.rusich_ai_events(owner_id,event_key,title,body)
        values(owner,'ad-clicks:'||r.nm||':'||(today-1),'Рост рекламных кликов',
          'Артикул WB '||r.nm||': '||r.current_clicks||' кликов за вчера, среднее ранее '||round(r.baseline,1))
        on conflict do nothing;
      end if;
    end loop;
    -- Compare yesterday with the preceding seven complete days. Missing days are not zeros.
    for r in
      select f.nm_id::text as nm, sum(f.open_count)::numeric as current_opens,
        (select avg(x.opens) from (select sum(h.open_count)::numeric opens from public.wb_funnel h
          where h.nm_id::text=f.nm_id::text and h.date::date between today-8 and today-2
          group by h.date::date having sum(h.open_count)>=0) x) as baseline
      from public.wb_funnel f where f.date::date=today-1 group by f.nm_id
    loop
      if r.baseline is not null and r.current_opens>=20 and r.current_opens>=2*greatest(r.baseline,1) then
        insert into public.rusich_ai_events(owner_id,event_key,title,body)
        values(owner,'interest:'||r.nm||':'||(today-1),'Рост интереса к товару',
          'Артикул WB '||r.nm||': '||r.current_opens||' открытий за вчера, среднее ранее '||round(r.baseline,1))
        on conflict do nothing;
      end if;
    end loop;
  end loop;
end $$;
revoke all on function public.rusich_ai_tick() from public,anon,authenticated;
grant execute on function public.rusich_ai_tick() to service_role;
create extension if not exists pg_cron;
select cron.schedule('rusich-ai-monitor','*/15 * * * *','select public.rusich_ai_tick()');
notify pgrst, 'reload schema';
