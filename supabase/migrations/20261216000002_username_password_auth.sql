begin;

alter table public.rusich_app_access add column if not exists username text;
create unique index if not exists rusich_app_access_username_uidx
  on public.rusich_app_access (lower(username)) where username is not null;

create or replace view public.employees_app with (security_barrier=true) as
select
  (to_jsonb(e) - 'pin' - 'email') || jsonb_build_object(
    'pin', case
      when public.rusich_app_is_manager()
        or e.id::text = (select a.employee_id from public.rusich_app_access a
          where a.user_id = auth.uid() and a.active)
      then to_jsonb(e)->'pin'
      else 'null'::jsonb
    end,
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

create table if not exists public.rusich_auth_login_attempts (
  bucket_key text primary key,
  window_started_at timestamptz not null default now(),
  attempts integer not null default 0
);
alter table public.rusich_auth_login_attempts enable row level security;
alter table public.rusich_auth_login_attempts force row level security;
revoke all on public.rusich_auth_login_attempts from public, anon, authenticated;
grant all on public.rusich_auth_login_attempts to service_role;

create or replace function public.rusich_auth_check_attempt(p_user_key text, p_ip_key text)
returns boolean language plpgsql security definer
set search_path = pg_catalog, public
as $$
declare user_count integer := 0; ip_count integer := 0; now_at timestamptz := clock_timestamp();
begin
  if coalesce(p_user_key, '') = '' or coalesce(p_ip_key, '') = '' then return false; end if;
  select attempts into user_count from public.rusich_auth_login_attempts where bucket_key='u:' || p_user_key and window_started_at >= now_at - interval '15 minutes';
  select attempts into ip_count from public.rusich_auth_login_attempts where bucket_key='i:' || p_ip_key and window_started_at >= now_at - interval '15 minutes';
  return coalesce(user_count,0) < 5 and coalesce(ip_count,0) < 30;
end;
$$;
revoke all on function public.rusich_auth_check_attempt(text,text) from public, anon, authenticated;
grant execute on function public.rusich_auth_check_attempt(text,text) to service_role;

create or replace function public.rusich_auth_record_failure(p_user_key text, p_ip_key text)
returns void language plpgsql security definer
set search_path = pg_catalog, public
as $$
declare now_at timestamptz := clock_timestamp();
begin
  if coalesce(p_user_key, '') = '' or coalesce(p_ip_key, '') = '' then return; end if;
  insert into public.rusich_auth_login_attempts(bucket_key, window_started_at, attempts)
    values ('u:' || p_user_key, now_at, 1)
  on conflict (bucket_key) do update set
    attempts = case when public.rusich_auth_login_attempts.window_started_at < now_at - interval '15 minutes' then 1 else public.rusich_auth_login_attempts.attempts + 1 end,
    window_started_at = case when public.rusich_auth_login_attempts.window_started_at < now_at - interval '15 minutes' then now_at else public.rusich_auth_login_attempts.window_started_at end;
  insert into public.rusich_auth_login_attempts(bucket_key, window_started_at, attempts)
    values ('i:' || p_ip_key, now_at, 1)
  on conflict (bucket_key) do update set
    attempts = case when public.rusich_auth_login_attempts.window_started_at < now_at - interval '15 minutes' then 1 else public.rusich_auth_login_attempts.attempts + 1 end,
    window_started_at = case when public.rusich_auth_login_attempts.window_started_at < now_at - interval '15 minutes' then now_at else public.rusich_auth_login_attempts.window_started_at end;
  delete from public.rusich_auth_login_attempts where window_started_at < now_at - interval '1 day';
end;
$$;
revoke all on function public.rusich_auth_record_failure(text,text) from public, anon, authenticated;
grant execute on function public.rusich_auth_record_failure(text,text) to service_role;

create or replace function public.rusich_auth_allow_and_record_email_request(p_email_key text, p_ip_key text)
returns boolean language plpgsql security definer
set search_path = pg_catalog, public
as $$
declare email_count integer; ip_count integer; now_at timestamptz := clock_timestamp();
begin
  if coalesce(p_email_key, '') = '' or coalesce(p_ip_key, '') = '' then return false; end if;
  insert into public.rusich_auth_login_attempts(bucket_key, window_started_at, attempts)
    values ('e:' || p_email_key, now_at, 1)
  on conflict (bucket_key) do update set
    attempts = case when public.rusich_auth_login_attempts.window_started_at < now_at - interval '15 minutes' then 1 else public.rusich_auth_login_attempts.attempts + 1 end,
    window_started_at = case when public.rusich_auth_login_attempts.window_started_at < now_at - interval '15 minutes' then now_at else public.rusich_auth_login_attempts.window_started_at end
  returning attempts into email_count;
  insert into public.rusich_auth_login_attempts(bucket_key, window_started_at, attempts)
    values ('b:' || p_ip_key, now_at, 1)
  on conflict (bucket_key) do update set
    attempts = case when public.rusich_auth_login_attempts.window_started_at < now_at - interval '15 minutes' then 1 else public.rusich_auth_login_attempts.attempts + 1 end,
    window_started_at = case when public.rusich_auth_login_attempts.window_started_at < now_at - interval '15 minutes' then now_at else public.rusich_auth_login_attempts.window_started_at end
  returning attempts into ip_count;
  delete from public.rusich_auth_login_attempts where window_started_at < now_at - interval '1 day';
  return email_count <= 3 and ip_count <= 10;
end;
$$;
revoke all on function public.rusich_auth_allow_and_record_email_request(text,text) from public, anon, authenticated;
grant execute on function public.rusich_auth_allow_and_record_email_request(text,text) to service_role;

create or replace function public.rusich_app_set_username(p_username text)
returns jsonb language plpgsql security definer
set search_path = pg_catalog, public
as $$
declare clean_username text := lower(normalize(trim(coalesce(p_username, '')), NFC));
begin
  if auth.uid() is null then raise exception 'AUTH_REQUIRED'; end if;
  if clean_username !~ '^[[:alnum:]._-]{3,32}$' then raise exception 'INVALID_USERNAME'; end if;
  if not exists (select 1 from public.rusich_app_access a where a.user_id=auth.uid() and a.active and a.username is null) then
    raise exception 'CREDENTIAL_SETUP_NOT_AVAILABLE';
  end if;
  update public.rusich_app_access set username=clean_username, updated_at=now()
    where user_id=auth.uid() and active and username is null;
  if not found then raise exception 'CREDENTIAL_SETUP_NOT_AVAILABLE'; end if;
  return jsonb_build_object('ok', true);
exception when unique_violation then
  raise exception 'USERNAME_TAKEN';
end;
$$;
revoke all on function public.rusich_app_set_username(text) from public, anon;
grant execute on function public.rusich_app_set_username(text) to authenticated;

commit;
