alter table public.employees
  add column job_title text check(char_length(job_title)<=100),
  add column tab_access jsonb check(jsonb_typeof(tab_access)='array' and octet_length(tab_access::text)<4096);

-- NULL preserves role defaults. Only the authenticated owner can override them.
create function rusich_directory.guard_tab_access() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  if tg_op='UPDATE' and new.tab_access is not distinct from old.tab_access then return new; end if;
  if tg_op='INSERT' and new.tab_access is null then return new; end if;
  if not exists(select 1 from public.rusich_app_access where user_id=auth.uid() and active and access_role='owner')
     or exists(select 1 from public.rusich_app_access where employee_id=new.id and active and access_role='owner')
  then raise exception 'OWNER_REQUIRED_FOR_TAB_ACCESS'; end if;
  return new;
end $$;
revoke all on function rusich_directory.guard_tab_access() from public,anon,authenticated;
create trigger guard_tab_access before insert or update of tab_access on public.employees
for each row execute function rusich_directory.guard_tab_access();

create or replace function rusich_directory.visible_employees()
returns setof jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'id', e.id, 'name', e.name, 'role', e.role, 'phone', e.phone,
    'note', e.note, 'updatedAt', e."updatedAt", 'avatar_url', e.avatar_url,
    'shift_settings', e.shift_settings, 'job_title', e.job_title,
    'tab_access', case when exists(select 1 from public.rusich_app_access a
      where a.user_id=auth.uid() and a.active and (a.access_role='owner' or a.employee_id=e.id)) then e.tab_access end,
    'email', case when (select public.rusich_app_is_manager())
      or e.id = (select a.employee_id from public.rusich_app_access a
                 where a.user_id = (select auth.uid()) and a.active)
      then e.email else null end
  )
  from public.employees e
  where (select public.rusich_app_has_access())
$$;
revoke all on function rusich_directory.visible_employees() from public, anon, authenticated;
grant execute on function rusich_directory.visible_employees() to authenticated, service_role;
