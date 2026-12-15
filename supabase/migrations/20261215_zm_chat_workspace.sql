-- Personal chat organization and PIN-confirmed deletion.
create table if not exists public.rusich_chat_preferences (
  employee_id text primary key,
  preferences jsonb not null default '{"pins":[],"folders":[]}'::jsonb,
  updated_at timestamptz not null default now()
);
alter table public.rusich_chat_preferences enable row level security;
revoke all on public.rusich_chat_preferences from public, anon, authenticated;
grant all on public.rusich_chat_preferences to service_role;

create or replace function public.rusich_chat_check_pin(p_employee text, p_pin text)
returns text language plpgsql security definer set search_path = '' as $$
declare employee_role text; stored_pin text;
begin
  if p_employee is null or length(p_employee)>100 or p_pin is null
     or p_pin !~ '^[0-9]{4,12}$' then return null; end if;
  if exists(select 1 from public.rusich_push_limits where employee_id='chat:' || p_employee
    and window_start >= now()-interval '10 minutes' and attempts >= 10) then return null; end if;
  select role, pin into employee_role, stored_pin from public.employees where id=p_employee;
  if stored_pin is null or stored_pin <> p_pin then
    perform public.rusich_push_allow_attempt('chat:' || p_employee);
    return null;
  end if;
  return employee_role;
end $$;
revoke all on function public.rusich_chat_check_pin(text,text) from public, anon, authenticated;

create or replace function public.rusich_chat_preferences_get(p_employee text, p_pin text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare prefs jsonb;
begin
  if public.rusich_chat_check_pin(p_employee,p_pin) is null then
    return jsonb_build_object('ok',false,'error','invalid_pin_or_limit');
  end if;
  select preferences into prefs from public.rusich_chat_preferences where employee_id=p_employee;
  return jsonb_build_object('ok',true,'preferences',prefs);
end $$;
create or replace function public.rusich_chat_preferences_save(p_employee text, p_pin text, p_preferences jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  if public.rusich_chat_check_pin(p_employee,p_pin) is null then
    return jsonb_build_object('ok',false,'error','invalid_pin_or_limit');
  end if;
  if p_preferences is null or jsonb_typeof(p_preferences->'pins') <> 'array'
     or jsonb_typeof(p_preferences->'folders') <> 'array'
     or length(p_preferences::text)>100000 then
    return jsonb_build_object('ok',false,'error','invalid_preferences');
  end if;
  insert into public.rusich_chat_preferences(employee_id,preferences) values(p_employee,p_preferences)
  on conflict(employee_id) do update set preferences=excluded.preferences,updated_at=now();
  return jsonb_build_object('ok',true);
end $$;

create or replace function public.rusich_delete_chat(p_employee text, p_pin text, p_chat text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare chat_type text;
begin
  if coalesce(public.rusich_chat_check_pin(p_employee,p_pin),'') <> 'admin' then
    return jsonb_build_object('ok',false,'error','invalid_pin_or_limit');
  end if;
  select type into chat_type from public.chats where id=p_chat for update;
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
revoke all on function public.rusich_chat_preferences_get(text,text),
  public.rusich_chat_preferences_save(text,text,jsonb), public.rusich_delete_chat(text,text,text) from public;
grant execute on function public.rusich_chat_preferences_get(text,text),
  public.rusich_chat_preferences_save(text,text,jsonb), public.rusich_delete_chat(text,text,text) to anon, authenticated;
revoke delete, truncate on public.chats, public.messages from anon, authenticated;

-- An offline client must not resurrect a deleted conversation.
create or replace function public.rusich_guard_deleted_chat()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if exists(select 1 from public.deleted where table_name='chats'
    and id=case when tg_table_name='chats' then to_jsonb(new)->>'id' else to_jsonb(new)->>'chat_id' end)
  then return null; end if;
  return new;
end $$;
revoke all on function public.rusich_guard_deleted_chat() from public, anon, authenticated;
drop trigger if exists rusich_guard_deleted_chat on public.chats;
create trigger rusich_guard_deleted_chat before insert or update on public.chats
for each row execute function public.rusich_guard_deleted_chat();
drop trigger if exists rusich_guard_deleted_chat on public.messages;
create trigger rusich_guard_deleted_chat before insert or update on public.messages
for each row execute function public.rusich_guard_deleted_chat();
drop trigger if exists rusich_guard_deleted_chat on public.chat_participants;
create trigger rusich_guard_deleted_chat before insert or update on public.chat_participants
for each row execute function public.rusich_guard_deleted_chat();
create or replace function public.rusich_keep_chat_tombstone()
returns trigger language plpgsql set search_path = '' as $$
begin
  if old.table_name='chats' then return null; end if;
  return old;
end $$;
revoke all on function public.rusich_keep_chat_tombstone() from public, anon, authenticated;
drop trigger if exists rusich_keep_chat_tombstone on public.deleted;
create trigger rusich_keep_chat_tombstone before delete on public.deleted
for each row execute function public.rusich_keep_chat_tombstone();
