-- Keep employee records private. The public view uses caller privileges,
-- while this unexposed helper returns only the fields used by the app.
create schema if not exists rusich_directory;
revoke all on schema rusich_directory from public, anon, authenticated;
grant usage on schema rusich_directory to authenticated, service_role;

create or replace function rusich_directory.visible_employees()
returns setof jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'id', e.id, 'name', e.name, 'role', e.role, 'phone', e.phone,
    'note', e.note, 'updatedAt', e."updatedAt", 'avatar_url', e.avatar_url,
    'shift_settings', e.shift_settings,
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

create or replace view public.employees_app
with (security_invoker = true, security_barrier = true)
as select d.employee from rusich_directory.visible_employees() as d(employee);
revoke all on public.employees_app from public, anon, authenticated;
grant select on public.employees_app to authenticated, service_role;
