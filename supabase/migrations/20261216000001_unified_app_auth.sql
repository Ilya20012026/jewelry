begin;

alter table public.employees add column if not exists email text;
alter table public.rusich_ai_requests drop constraint if exists rusich_ai_requests_kind_check;
alter table public.rusich_ai_requests
  add constraint rusich_ai_requests_kind_check check (kind in ('task', 'reminder', 'code', 'invite'));

-- One allowlist for the whole application. Existing WB owners are bootstrapped
-- as application owners; other users are added only by the server invitation flow.
create table if not exists public.rusich_app_access (
  user_id uuid primary key references auth.users(id) on delete cascade,
  email text not null,
  employee_id text,
  access_role text not null default 'employee'
    check (access_role in ('owner', 'manager', 'employee')),
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create unique index if not exists rusich_app_access_employee_uidx
  on public.rusich_app_access (employee_id) where employee_id is not null;
create unique index if not exists rusich_app_access_email_uidx
  on public.rusich_app_access (lower(email));

insert into public.rusich_app_access (user_id, email, access_role)
select a.user_id, lower(u.email), 'owner'
from public.wb_analytics_access a
join auth.users u on u.id = a.user_id
where a.access_role = 'owner' and u.email is not null
on conflict (user_id) do update
  set email = excluded.email,
      access_role = 'owner',
      active = true,
      updated_at = now();

alter table public.rusich_app_access enable row level security;
alter table public.rusich_app_access force row level security;
revoke all on public.rusich_app_access from public, anon, authenticated;
grant select on public.rusich_app_access to authenticated;
grant all on public.rusich_app_access to service_role;
drop policy if exists rusich_app_access_read_self on public.rusich_app_access;
create policy rusich_app_access_read_self on public.rusich_app_access
  for select to authenticated using (user_id = (select auth.uid()));

create or replace function public.rusich_app_has_access()
returns boolean language sql stable security definer
set search_path = pg_catalog, public
as $$
  select exists (
    select 1 from public.rusich_app_access a
    where a.user_id = (select auth.uid()) and a.active
  );
$$;

create or replace function public.rusich_app_is_manager()
returns boolean language sql stable security definer
set search_path = pg_catalog, public
as $$
  select exists (
    select 1 from public.rusich_app_access a
    where a.user_id = (select auth.uid()) and a.active
      and a.access_role in ('owner', 'manager')
  );
$$;

revoke all on function public.rusich_app_has_access() from public, anon;
revoke all on function public.rusich_app_is_manager() from public, anon;
grant execute on function public.rusich_app_has_access() to authenticated;
grant execute on function public.rusich_app_is_manager() to authenticated;

create or replace function public.rusich_app_link_owner_employee(p_employee_id text)
returns jsonb language plpgsql security definer
set search_path = pg_catalog, public
as $$
declare target_role text;
begin
  if not exists (
    select 1 from public.rusich_app_access a
    where a.user_id = auth.uid() and a.active and a.access_role = 'owner'
  ) then
    raise exception 'OWNER_REQUIRED';
  end if;
  if p_employee_id is null or length(p_employee_id) > 100 then
    raise exception 'INVALID_EMPLOYEE';
  end if;
  execute 'select role from public.employees where id::text = $1 limit 1'
    into target_role using p_employee_id;
  if target_role is distinct from 'admin' then
    raise exception 'ADMIN_EMPLOYEE_REQUIRED';
  end if;
  if exists (
    select 1 from public.rusich_app_access a
    where a.employee_id = p_employee_id and a.user_id <> auth.uid() and a.active
  ) then
    raise exception 'EMPLOYEE_ALREADY_LINKED';
  end if;
  update public.rusich_app_access
    set employee_id = p_employee_id, updated_at = now()
    where user_id = auth.uid();
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function public.rusich_app_link_owner_employee(text) from public, anon;
grant execute on function public.rusich_app_link_owner_employee(text) to authenticated;

create or replace function public.rusich_app_revoke_employee(p_employee_id text)
returns jsonb language plpgsql security definer
set search_path = pg_catalog, public
as $$
declare actor_role text; target_role text; target_user uuid;
begin
  select a.access_role into actor_role
  from public.rusich_app_access a
  where a.user_id = auth.uid() and a.active;
  if coalesce(actor_role, '') not in ('owner', 'manager') then raise exception 'MANAGER_REQUIRED'; end if;
  select a.user_id, a.access_role into target_user, target_role
  from public.rusich_app_access a where a.employee_id = p_employee_id and a.active;
  if target_user is null then return jsonb_build_object('ok', true, 'revoked', false); end if;
  if target_role = 'owner' then raise exception 'OWNER_PROTECTED'; end if;
  if target_role = 'manager' and actor_role <> 'owner' then raise exception 'OWNER_REQUIRED'; end if;
  delete from public.rusich_app_access where user_id = target_user;
  return jsonb_build_object('ok', true, 'revoked', true);
end;
$$;
revoke all on function public.rusich_app_revoke_employee(text) from public, anon;
grant execute on function public.rusich_app_revoke_employee(text) to authenticated;

create or replace function public.rusich_app_revoke_deleted_employee()
returns trigger language plpgsql security definer
set search_path = pg_catalog, public
as $$
begin
  delete from public.rusich_app_access
  where employee_id = old.id::text and access_role <> 'owner';
  return old;
end;
$$;
revoke all on function public.rusich_app_revoke_deleted_employee() from public, anon, authenticated;
drop trigger if exists rusich_app_revoke_deleted_employee on public.employees;
create trigger rusich_app_revoke_deleted_employee
  before delete on public.employees
  for each row execute function public.rusich_app_revoke_deleted_employee();

-- Operational tables are shared by the authorized production team. Anonymous
-- browser access is removed; the authenticated allowlist is the only gate.
do $$
declare t text; r record;
begin
  foreach t in array array[
    'materials','products','cycles','opokas','batches','stock','archive','tasks',
    'employees','groups','chats','messages','chat_participants','chat_reads',
    'boards','columns','board_tasks','supplies','contractor_categories','contractors',
    'notifications','settings','shifts','deleted','individual_order_records',
    'individual_order_writeoffs'
  ] loop
    if to_regclass('public.' || t) is null then continue; end if;
    execute format('alter table public.%I enable row level security', t);
    execute format('alter table public.%I force row level security', t);
    execute format('revoke all on public.%I from public, anon, authenticated', t);
    execute format('grant select, insert, update, delete on public.%I to authenticated', t);
    for r in select policyname from pg_policies
      where schemaname = 'public' and tablename = t
    loop
      execute format('drop policy %I on public.%I', r.policyname, t);
    end loop;
    if t = 'employees' then
      execute 'create policy rusich_app_team_read on public.employees for select to authenticated using (public.rusich_app_has_access())';
      execute 'create policy rusich_app_manager_write on public.employees for all to authenticated using (public.rusich_app_is_manager()) with check (public.rusich_app_is_manager())';
    elsif t = 'settings' then
      execute 'create policy rusich_app_team_read on public.settings for select to authenticated using (public.rusich_app_has_access())';
      execute 'create policy rusich_app_manager_write on public.settings for all to authenticated using (public.rusich_app_is_manager()) with check (public.rusich_app_is_manager())';
    else
      execute format(
        'create policy rusich_app_team_access on public.%I for all to authenticated using (public.rusich_app_has_access()) with check (public.rusich_app_has_access())', t
      );
    end if;
  end loop;
end;
$$;

-- Never expose other employees' PINs through direct table reads. The view
-- returns a PIN only to its owner or an authorized manager.
create or replace view public.employees_app with (security_barrier=true) as
select
  (to_jsonb(e) - 'pin') || jsonb_build_object(
    'pin', case
      when public.rusich_app_is_manager()
        or e.id::text = (select a.employee_id from public.rusich_app_access a
          where a.user_id = auth.uid() and a.active)
      then to_jsonb(e)->'pin'
      else 'null'::jsonb
    end
  ) as employee
from public.employees e
where public.rusich_app_has_access();
revoke all on public.employees from public, anon, authenticated;
revoke all on public.employees_app from public, anon, authenticated;
grant select on public.employees_app to authenticated;

create or replace function public.rusich_app_save_employees(p_rows jsonb)
returns jsonb language plpgsql security definer set search_path=pg_catalog, public as $$
declare row_data jsonb; insert_columns text; select_columns text; update_columns text;
begin
  if not public.rusich_app_is_manager() then raise exception 'MANAGER_REQUIRED'; end if;
  if p_rows is null or jsonb_typeof(p_rows)<>'array' or jsonb_array_length(p_rows)>500
    or octet_length(p_rows::text)>2000000 then raise exception 'INVALID_EMPLOYEE_ROWS'; end if;
  for row_data in select value from jsonb_array_elements(p_rows) loop
    if nullif(row_data->>'id','') is null then raise exception 'INVALID_EMPLOYEE_ROW'; end if;
    select string_agg(format('%I',c.column_name),', ' order by c.ordinal_position),
      string_agg(format('r.%I',c.column_name),', ' order by c.ordinal_position),
      string_agg(format('%I = excluded.%I',c.column_name,c.column_name),', ' order by c.ordinal_position)
      into insert_columns,select_columns,update_columns
    from information_schema.columns c
    join jsonb_object_keys(row_data) as supplied(key) on supplied.key=c.column_name
    where c.table_schema='public' and c.table_name='employees' and c.is_generated='NEVER';
    if coalesce(insert_columns,'')='' or not (row_data ? 'id') then
      raise exception 'INVALID_EMPLOYEE_ROW';
    end if;
    if update_columns is null then
      update_columns := 'id = excluded.id';
    end if;
    execute format(
      'insert into public.employees (%s) select %s from jsonb_populate_record(null::public.employees, $1) as r on conflict (id) do update set %s',
      insert_columns,select_columns,update_columns
    ) using row_data;
  end loop;
  return jsonb_build_object('ok',true,'count',jsonb_array_length(p_rows));
end;
$$;
revoke all on function public.rusich_app_save_employees(jsonb) from public, anon;
grant execute on function public.rusich_app_save_employees(jsonb) to authenticated;

create or replace function public.rusich_app_sync_employee_role()
returns trigger language plpgsql security definer set search_path=pg_catalog, public as $$
declare linked_role text; actor_role text;
begin
  if new.role is not distinct from old.role then return new; end if;
  select a.access_role into linked_role from public.rusich_app_access a
    where a.employee_id=old.id::text and a.active;
  if linked_role is null or linked_role='owner' then return new; end if;
  select a.access_role into actor_role from public.rusich_app_access a
    where a.user_id=auth.uid() and a.active;
  if (linked_role='manager' or new.role='admin') and actor_role is distinct from 'owner' then
    raise exception 'OWNER_REQUIRED_FOR_MANAGER';
  end if;
  update public.rusich_app_access set access_role=case when new.role='admin' then 'manager' else 'employee' end,
    updated_at=now() where employee_id=old.id::text and active and access_role<>'owner';
  return new;
end;
$$;
revoke all on function public.rusich_app_sync_employee_role() from public,anon,authenticated;
drop trigger if exists rusich_app_sync_employee_role on public.employees;
create trigger rusich_app_sync_employee_role before update of role on public.employees
for each row execute function public.rusich_app_sync_employee_role();

create or replace function public.rusich_app_delete_employee(p_employee_id text)
returns jsonb language plpgsql security definer set search_path=pg_catalog, public as $$
declare removed integer;
begin
  if not public.rusich_app_is_manager() then raise exception 'MANAGER_REQUIRED'; end if;
  if p_employee_id is null or length(p_employee_id)>100 then raise exception 'INVALID_EMPLOYEE'; end if;
  perform public.rusich_app_revoke_employee(p_employee_id);
  delete from public.employees where id::text=p_employee_id;
  get diagnostics removed=row_count;
  return jsonb_build_object('ok',true,'deleted',removed=1);
end;
$$;
revoke all on function public.rusich_app_delete_employee(text) from public, anon;
grant execute on function public.rusich_app_delete_employee(text) to authenticated;

-- WB data stays read-only in the browser, but becomes private to app accounts.
do $$
declare t text; p record;
begin
  foreach t in array array[
    'wb_cards','wb_funnel','wb_stocks','wb_prices','wb_promotions','wb_penalties',
    'wb_returns','wb_ad_stats','wb_finance_reports','wb_finance_details',
    'wb_advertising_metrics','wb_sync_state','wb_promotion_balances',
    'wb_promotion_budgets','wb_daily_limits','wb_promotion_daily_limits',
    'wb_promotion_spend','wb_promotion_topups','wb_fbs_orders','wb_order_feed',
    'wb_order_feed_daily','wb_order_archive_operations','wb_customer_service_summary',
    'wb_customer_service_records','wb_buyer_chat_event_digests','wb_search_product_metrics',
    'wb_search_queries','wb_statistics_rows','wb_statistics_daily',
    'wb_seller_rating_snapshots','wb_item_rating_metrics','wb_stock_history',
    'wb_fbw_supplies','wb_fbw_supply_items','wb_return_claims'
  ] loop
    if to_regclass('public.' || t) is null then continue; end if;
    execute format('alter table public.%I enable row level security', t);
    execute format('alter table public.%I force row level security', t);
    execute format('revoke all on public.%I from public, anon, authenticated', t);
    execute format('grant select on public.%I to authenticated', t);
    for p in select policyname from pg_policies
      where schemaname = 'public' and tablename = t
    loop
      execute format('drop policy %I on public.%I', p.policyname, t);
    end loop;
    execute format(
      'create policy rusich_app_team_read on public.%I for select to authenticated using (public.rusich_app_has_access())', t
    );
  end loop;
end;
$$;

-- The existing assistant monitor serves legacy owners. This companion job
-- delivers the same manager-specific reminders and low-stock signals.
create or replace function public.rusich_ai_tick_app_managers() returns void
language plpgsql security definer set search_path='' as $$
declare manager_user uuid; r record; today date := (now() at time zone 'Europe/Moscow')::date;
begin
  for manager_user in
    select user_id from public.rusich_app_access where active and access_role in ('owner','manager')
  loop
    for r in update public.rusich_ai_reminders set delivered_at=now()
      where owner_id=manager_user and delivered_at is null and due_at<=now()
      returning id,title loop
      insert into public.rusich_ai_events(owner_id,event_key,title,body)
      values(manager_user,'reminder:'||r.id,'Напоминание',r.title) on conflict do nothing;
    end loop;
    for r in select to_jsonb(m) as j from public.materials m loop
      if coalesce(r.j->>'minStock','') ~ '^[0-9]+([.][0-9]+)?$'
        and coalesce(r.j->>'stock','') ~ '^-?[0-9]+([.][0-9]+)?$'
        and coalesce(r.j->>'infinite','false') <> 'true'
        and (r.j->>'minStock')::numeric>0
        and (r.j->>'stock')::numeric <= (r.j->>'minStock')::numeric then
        insert into public.rusich_ai_events(owner_id,event_key,title,body)
        values(manager_user,'stock:'||coalesce(r.j->>'id','')||':'||today,'Низкий остаток',
          coalesce(r.j->>'name','Материал')||': '||(r.j->>'stock')||' при минимуме '||(r.j->>'minStock'))
        on conflict do nothing;
      end if;
    end loop;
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
        values(manager_user,'views:'||r.nm||':'||today,'Рост показов товара',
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
        values(manager_user,'clicks-today:'||r.nm||':'||today,'Рост рекламных кликов сегодня',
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
        values(manager_user,'wb-stock:'||r.nm_id||':'||today,'Низкий остаток WB',
          coalesce(r.title,r.nm_id::text)||': ФБС '||r.fbs_quantity||', ФБО '||r.fbo_quantity||
          '. Снимок: '||r.date) on conflict do nothing;
      end if;
    end loop;
  end loop;
end $$;
revoke all on function public.rusich_ai_tick_app_managers() from public,anon,authenticated;
grant execute on function public.rusich_ai_tick_app_managers() to service_role;
select cron.unschedule(jobid) from cron.job where jobname='rusich-ai-manager-monitor';
select cron.schedule('rusich-ai-manager-monitor','*/15 * * * *','select public.rusich_ai_tick_app_managers()');

-- Retire the separate WB-only access manager; application access is now managed
-- from employee profiles and enforced through rusich_app_access.
drop function if exists public.wb_list_analytics_access();
drop function if exists public.wb_grant_analytics_access(text);
drop function if exists public.wb_revoke_analytics_access(text);

commit;
