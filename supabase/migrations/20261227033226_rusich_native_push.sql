create table public.rusich_native_push_devices (
  id uuid primary key,
  employee_id text not null,
  token text not null unique check (char_length(token) between 8 and 2048),
  updated_at timestamptz not null default now()
);
create index rusich_native_push_employee on public.rusich_native_push_devices(employee_id);
alter table public.rusich_native_push_devices enable row level security;
revoke all on public.rusich_native_push_devices from public, anon, authenticated;
grant select, insert, update, delete on public.rusich_native_push_devices to service_role;

create function public.rusich_native_push_register(p_device uuid, p_employee text, p_token text)
returns boolean language plpgsql security invoker set search_path = '' as $$
begin
  if not exists(select from public.rusich_app_access where employee_id=p_employee and active)
    then return false; end if;
  insert into public.rusich_native_push_devices as device (id,employee_id,token)
    values(p_device,p_employee,p_token)
  on conflict (id) do update set token=excluded.token, updated_at=now()
    where device.employee_id=excluded.employee_id;
  return found;
exception when unique_violation then
  return false;
end $$;
revoke all on function public.rusich_native_push_register(uuid,text,text) from public, anon, authenticated;
grant execute on function public.rusich_native_push_register(uuid,text,text) to service_role;

create function public.rusich_native_push_recipients(p_employee text)
returns table (id uuid,token text) language sql stable security invoker set search_path = '' as $$
  select d.id,d.token from public.rusich_native_push_devices d
    where d.employee_id=p_employee and exists(
      select from public.rusich_app_access a where a.employee_id=d.employee_id and a.active)
    order by d.id
$$;
revoke all on function public.rusich_native_push_recipients(text) from public, anon, authenticated;
grant execute on function public.rusich_native_push_recipients(text) to service_role;

create or replace function public.rusich_push_enqueue(p_key text,p_employee text,p_title text,p_link text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if p_employee is null or (
    not exists(select from public.rusich_push_subscriptions where employee_id=p_employee)
    and not exists(select from public.rusich_native_push_recipients(p_employee))
  ) then return; end if;
  insert into public.rusich_push_queue(event_key,employee_id,payload)
  values(p_key,p_employee,jsonb_build_object('title',p_title,'body','Откройте РУСИЧЪ для просмотра','link',p_link))
  on conflict(event_key) do nothing;
  if found then perform public.rusich_push_wake(); end if;
end $$;
revoke all on function public.rusich_push_enqueue(text,text,text,text) from public, anon, authenticated;
notify pgrst, 'reload schema';
