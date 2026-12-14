begin;

alter table public.wb_analytics_access
  add column if not exists email text,
  add column if not exists access_role text;

update public.wb_analytics_access a
set email = lower(u.email),
    access_role = coalesce(a.access_role, 'viewer')
from auth.users u
where u.id = a.user_id;

do $$
declare
  grant_count bigint;
  null_email_count bigint;
begin
  select count(*), count(*) filter (where email is null)
    into grant_count, null_email_count
  from public.wb_analytics_access;

  if grant_count <> 1 or null_email_count <> 0 then
    raise exception 'WB_ACCESS_OWNER_BOOTSTRAP_REQUIRES_EXACTLY_ONE_REGISTERED_GRANT (grants %, missing emails %)', grant_count, null_email_count;
  end if;

  update public.wb_analytics_access set access_role = 'owner';
end
$$;

alter table public.wb_analytics_access
  alter column email set not null,
  alter column access_role set default 'viewer',
  alter column access_role set not null;

alter table public.wb_analytics_access
  drop constraint if exists wb_analytics_access_role_check;
alter table public.wb_analytics_access
  add constraint wb_analytics_access_role_check check (access_role in ('owner', 'viewer'));

create unique index if not exists wb_analytics_access_email_lower_uidx
  on public.wb_analytics_access (lower(email));

revoke all on public.wb_analytics_access from public, anon, authenticated;
grant select on public.wb_analytics_access to authenticated;
grant all on public.wb_analytics_access to service_role;

drop policy if exists wb_analytics_access_read_own on public.wb_analytics_access;
create policy wb_analytics_access_read_own on public.wb_analytics_access
  for select to authenticated using (user_id = auth.uid());

create or replace function public.wb_list_analytics_access()
returns table (email text, access_role text, granted_at timestamptz)
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
begin
  if not exists (
    select 1 from public.wb_analytics_access a
    where a.user_id = auth.uid() and a.access_role = 'owner'
  ) then
    raise exception 'OWNER_REQUIRED';
  end if;

  return query
  select a.email, a.access_role, a.granted_at
  from public.wb_analytics_access a
  order by case a.access_role when 'owner' then 0 else 1 end, lower(a.email);
end
$$;

create or replace function public.wb_grant_analytics_access(target_email text)
returns void
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  target_user_id uuid;
  normalized_email text := lower(btrim(target_email));
  existing_role text;
begin
  if not exists (
    select 1 from public.wb_analytics_access a
    where a.user_id = auth.uid() and a.access_role = 'owner'
  ) then
    raise exception 'OWNER_REQUIRED';
  end if;
  if normalized_email is null or normalized_email = '' then
    raise exception 'EMAIL_REQUIRED';
  end if;

  select u.id into target_user_id
  from auth.users u
  where lower(u.email) = normalized_email;
  if target_user_id is null then
    raise exception 'ACCOUNT_NOT_FOUND';
  end if;

  select a.access_role into existing_role
  from public.wb_analytics_access a where a.user_id = target_user_id;
  if existing_role = 'owner' then
    raise exception 'OWNER_PROTECTED';
  end if;

  insert into public.wb_analytics_access (user_id, email, access_role, granted_at)
  values (target_user_id, normalized_email, 'viewer', now())
  on conflict (user_id) do update
    set email = excluded.email, access_role = 'viewer', granted_at = now();
end
$$;

create or replace function public.wb_revoke_analytics_access(target_email text)
returns void
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  normalized_email text := lower(btrim(target_email));
  target_role text;
begin
  if not exists (
    select 1 from public.wb_analytics_access a
    where a.user_id = auth.uid() and a.access_role = 'owner'
  ) then
    raise exception 'OWNER_REQUIRED';
  end if;
  select a.access_role into target_role
  from public.wb_analytics_access a where lower(a.email) = normalized_email;
  if target_role is null then
    raise exception 'ACCESS_NOT_FOUND';
  end if;
  if target_role = 'owner' then
    raise exception 'OWNER_PROTECTED';
  end if;

  delete from public.wb_analytics_access a
  where lower(a.email) = normalized_email and a.access_role = 'viewer';
end
$$;

revoke all on function public.wb_list_analytics_access() from public, anon;
revoke all on function public.wb_grant_analytics_access(text) from public, anon;
revoke all on function public.wb_revoke_analytics_access(text) from public, anon;
grant execute on function public.wb_list_analytics_access() to authenticated;
grant execute on function public.wb_grant_analytics_access(text) to authenticated;
grant execute on function public.wb_revoke_analytics_access(text) to authenticated;

commit;
