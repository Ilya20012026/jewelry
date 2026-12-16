begin;

-- Remove the old PIN-gated API surface. New calls derive the employee and
-- role from the authenticated Supabase session instead of trusting client IDs.
drop function if exists public.rusich_chat_preferences_get(text, text);
drop function if exists public.rusich_chat_preferences_save(text, text, jsonb);
drop function if exists public.rusich_delete_chat(text, text, text);
drop function if exists public.rusich_clear_chat(text, text, text);
drop function if exists public.rusich_invite_task_chat_member(text, text, text, text);
drop function if exists public.rusich_chat_check_pin(text, text);

create or replace view public.employees_app with (security_barrier=true) as
select
  (to_jsonb(e) - 'pin' - 'email') || jsonb_build_object(
    'email', case
      when public.rusich_app_is_manager()
        or e.id::text = (select a.employee_id from public.rusich_app_access a
          where a.user_id = auth.uid() and a.active)
      then to_jsonb(e)->'email'
      else 'null'::jsonb
    end
  ) as employee
from public.employees e
where public.rusich_app_has_access();
revoke all on public.employees_app from public, anon, authenticated;
grant select on public.employees_app to authenticated;

-- PINs are retired now that sensitive actions use the signed-in role.
update public.employees set pin = null where pin is not null;
alter table public.employees drop column if exists pin;

create or replace function public.rusich_app_employee_email_available(p_employee_id text,p_email text)
returns boolean language plpgsql security definer set search_path = pg_catalog, public as $$
begin
  if not public.rusich_app_is_manager() then raise exception 'MANAGER_REQUIRED'; end if;
  if p_employee_id is null or length(p_employee_id)>100 or p_email is null or length(p_email)>254 then
    raise exception 'INVALID_EMAIL';
  end if;
  return not exists(select 1 from public.rusich_app_access a
    where lower(a.email)=lower(trim(p_email)) and a.active and a.employee_id is distinct from p_employee_id);
end $$;
revoke all on function public.rusich_app_employee_email_available(text,text) from public,anon;
grant execute on function public.rusich_app_employee_email_available(text,text) to authenticated;

create or replace function public.rusich_chat_preferences_get()
returns jsonb language plpgsql security definer set search_path = pg_catalog, public as $$
declare employee text; prefs jsonb;
begin
  select a.employee_id into employee from public.rusich_app_access a
    where a.user_id=auth.uid() and a.active;
  if auth.uid() is null or employee is null then raise exception 'ACCESS_REQUIRED'; end if;
  select p.preferences into prefs from public.rusich_chat_preferences p where p.employee_id=employee;
  return jsonb_build_object('ok',true,'preferences',coalesce(prefs,'{"pins":[],"folders":[]}'::jsonb));
end $$;

create or replace function public.rusich_chat_preferences_save(p_preferences jsonb)
returns jsonb language plpgsql security definer set search_path = pg_catalog, public as $$
declare employee text;
begin
  select a.employee_id into employee from public.rusich_app_access a
    where a.user_id=auth.uid() and a.active;
  if auth.uid() is null or employee is null then raise exception 'ACCESS_REQUIRED'; end if;
  if p_preferences is null or jsonb_typeof(p_preferences->'pins') <> 'array'
     or jsonb_typeof(p_preferences->'folders') <> 'array'
     or length(p_preferences::text)>100000 then
    return jsonb_build_object('ok',false,'error','invalid_preferences');
  end if;
  insert into public.rusich_chat_preferences(employee_id,preferences) values(employee,p_preferences)
  on conflict(employee_id) do update set preferences=excluded.preferences,updated_at=now();
  return jsonb_build_object('ok',true);
end $$;

create or replace function public.rusich_delete_chat(p_chat text)
returns jsonb language plpgsql security definer set search_path = pg_catalog, public as $$
declare chat_type text;
begin
  if not public.rusich_app_is_manager() then raise exception 'MANAGER_REQUIRED'; end if;
  select c.type into chat_type from public.chats c where c.id=p_chat for update;
  if not found or chat_type in ('general','announcements') then
    return jsonb_build_object('ok',false,'error','protected_or_missing');
  end if;
  insert into public.deleted(table_name,id,deleted_at) values('chats',p_chat,now())
    on conflict(table_name,id) do update set deleted_at=excluded.deleted_at;
  delete from public.messages where chat_id=p_chat;
  delete from public.chat_participants where chat_id=p_chat;
  delete from public.chat_reads where chat_id=p_chat;
  delete from public.chats where id=p_chat;
  return jsonb_build_object('ok',true);
end $$;

create or replace function public.rusich_clear_chat(p_chat text)
returns jsonb language plpgsql security definer set search_path = pg_catalog, public as $$
declare n integer;
begin
  if not public.rusich_app_is_manager() then raise exception 'MANAGER_REQUIRED'; end if;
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

create or replace function public.rusich_invite_task_chat_member(p_chat text,p_employee text)
returns jsonb language plpgsql security definer set search_path = pg_catalog, public as $$
begin
  if not public.rusich_app_is_manager() then raise exception 'MANAGER_REQUIRED'; end if;
  if not exists(select 1 from public.chats where id=p_chat and type='task')
    or not exists(select 1 from public.employees where id=p_employee) then
    return jsonb_build_object('ok',false,'error','not_found');
  end if;
  update public.rusich_task_chat_members set managed=false where chat_id=p_chat and employee_id=p_employee;
  insert into public.chat_participants(chat_id,employee_id) values(p_chat,p_employee) on conflict do nothing;
  return jsonb_build_object('ok',true);
end $$;

revoke all on function public.rusich_chat_preferences_get(),
  public.rusich_chat_preferences_save(jsonb),public.rusich_delete_chat(text),
  public.rusich_clear_chat(text),public.rusich_invite_task_chat_member(text,text)
  from public,anon;
grant execute on function public.rusich_chat_preferences_get(),
  public.rusich_chat_preferences_save(jsonb),public.rusich_delete_chat(text),
  public.rusich_clear_chat(text),public.rusich_invite_task_chat_member(text,text)
  to authenticated;

commit;
