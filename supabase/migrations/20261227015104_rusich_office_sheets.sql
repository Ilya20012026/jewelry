create table rusich_directory.sheets (
  id uuid primary key default gen_random_uuid(),
  title text not null check (char_length(title) between 1 and 150),
  owner_id uuid not null default auth.uid(),
  folder_id uuid references rusich_directory.docs(id),
  tabs text[] not null default array['Лист 1'],
  created_at timestamptz not null default now()
);
create table rusich_directory.sheet_access (
  sheet_id uuid references rusich_directory.sheets(id) on delete cascade,
  employee_id text not null,
  permission text not null check (permission in ('read','edit')),
  primary key (sheet_id, employee_id)
);
create table rusich_directory.sheet_cells (
  sheet_id uuid references rusich_directory.sheets(id) on delete cascade,
  tab_no integer not null default 1,
  row_no integer check (row_no between 1 and 120),
  column_no integer check (column_no between 1 and 26),
  value text not null check (char_length(value) <= 2000),
  revision bigint not null check (revision > 0),
  primary key (sheet_id, tab_no, row_no, column_no)
);
create table rusich_directory.sheet_history (
  id bigint generated always as identity primary key,
  sheet_id uuid not null references rusich_directory.sheets(id) on delete cascade,
  tab_no integer not null default 1,
  row_no integer not null,
  column_no integer not null,
  value text not null,
  changed_at timestamptz not null default now(),
  employee_id text not null
);
create index sheet_history_recent on rusich_directory.sheet_history(sheet_id,id desc);
create index sheets_folder on rusich_directory.sheets(folder_id);

create function rusich_directory.check_folder_books() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if exists(select from rusich_directory.sheets where folder_id=old.id) then raise exception 'NOT_EMPTY'; end if;
  return new;
end $$;
revoke all on function rusich_directory.check_folder_books() from public,anon,authenticated;
create trigger docs_folder_books before update of removed on rusich_directory.docs
for each row when (new.removed and not old.removed) execute function rusich_directory.check_folder_books();

alter table rusich_directory.sheets enable row level security;
alter table rusich_directory.sheet_access enable row level security;
alter table rusich_directory.sheet_cells enable row level security;
alter table rusich_directory.sheet_history enable row level security;
revoke all on rusich_directory.sheets,rusich_directory.sheet_access,rusich_directory.sheet_cells,
  rusich_directory.sheet_history from public,anon,authenticated;

create function rusich_directory.edit_sheet(op text, args jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  employee text;
  doc rusich_directory.sheets;
  rights text;
  title_input text := trim(args->>'title');
  member text;
  level text;
  r integer;
  c integer;
  cell_value text;
  previous bigint;
  next_revision bigint;
  input_row jsonb;
  changed jsonb := '[]'::jsonb;
  change_rows jsonb;
  selected_tab integer := coalesce((args->>'tab')::integer,1);
  destination uuid := nullif(args->>'folder','')::uuid;
begin
  if auth.uid() is null or not rusich_directory.permitted('documents') then raise exception 'DENIED'; end if;
  select a.employee_id into employee from public.rusich_app_access a where a.user_id=auth.uid() and a.active;
  if employee is null then raise exception 'DENIED'; end if;
  if op = 'list' then
    return coalesce((select jsonb_agg(jsonb_build_object('id',s.id,'title',s.title,
      'permission',case when s.owner_id=auth.uid() then 'owner' else a.permission end) order by s.title,s.id)
      from rusich_directory.sheets s
      left join rusich_directory.sheet_access a on a.sheet_id=s.id and a.employee_id=employee
      where (s.owner_id=auth.uid() or a.permission is not null)
        and s.folder_id is not distinct from destination
        and rusich_directory.can_enter(s.folder_id)),'[]'::jsonb);
  end if;
  if op = 'create' then
    if title_input is null or char_length(title_input) not between 1 and 150 then raise exception 'INVALID_TITLE'; end if;
    perform from rusich_directory.docs where id=destination for share;
    if not rusich_directory.can_enter(destination) then raise exception 'DENIED'; end if;
    insert into rusich_directory.sheets(title,folder_id) values(title_input,destination) returning * into doc;
    return jsonb_build_object('id',doc.id,'title',doc.title);
  end if;
  if op in ('cell','cells','share','add_tab','move','rename') then
    select * into doc from rusich_directory.sheets where id=(args->>'id')::uuid for update;
  else
    select * into doc from rusich_directory.sheets where id=(args->>'id')::uuid;
  end if;
  if doc.id is null or not rusich_directory.can_enter(doc.folder_id) then raise exception 'DENIED'; end if;
  if doc.owner_id=auth.uid() then rights:='owner';
  else select permission into rights from rusich_directory.sheet_access where sheet_id=doc.id and employee_id=employee;
  end if;
  if rights is null then raise exception 'DENIED'; end if;
  if op = 'rename' and rights = 'owner' then
    if title_input is null or char_length(title_input) not between 1 and 150 then raise exception 'INVALID_TITLE'; end if;
    update rusich_directory.sheets set title=title_input where id=doc.id;
    return jsonb_build_object('title',title_input);
  end if;
  if op = 'move' and rights = 'owner' then
    perform from rusich_directory.docs where id=destination for share;
    if not rusich_directory.can_enter(destination) then raise exception 'DENIED'; end if;
    update rusich_directory.sheets set folder_id=destination where id=doc.id;
    return '{}'::jsonb;
  end if;
  if selected_tab not between 1 and cardinality(doc.tabs) then raise exception 'INVALID_TAB'; end if;
  if op = 'add_tab' and rights in ('owner','edit') then
    if title_input is null or char_length(title_input) not between 1 and 31
       or translate(title_input,chr(92)||'/:*?[]','')<>title_input or title_input ~ '^''|''$'
       or exists (select from unnest(doc.tabs) name where lower(name)=lower(title_input))
       or cardinality(doc.tabs)>=20 then raise exception 'INVALID_TAB'; end if;
    update rusich_directory.sheets set tabs=array_append(tabs,title_input) where id=doc.id returning * into doc;
    return jsonb_build_object('tab',cardinality(doc.tabs),'tabs',doc.tabs);
  end if;
  if op = 'read' then
    return jsonb_build_object('title',doc.title,'permission',rights,'tabs',doc.tabs,'cells',coalesce(
      (select jsonb_agg(to_jsonb(x)) from
        (select row_no,column_no,value,revision from rusich_directory.sheet_cells where sheet_id=doc.id and tab_no=selected_tab) x),'[]'::jsonb));
  elsif op = 'history' then
    return coalesce((select jsonb_agg(to_jsonb(x) order by x.id desc) from
      (select id,row_no,column_no,value,changed_at,employee_id from rusich_directory.sheet_history
       where sheet_id=doc.id and tab_no=selected_tab order by id desc limit 30) x),'[]'::jsonb);
  elsif op = 'members' and rights = 'owner' then
    return coalesce((select jsonb_agg(to_jsonb(x)) from
      (select e.id,e.name,s.permission from public.employees e
       join public.rusich_app_access a on a.employee_id=e.id and a.active and a.user_id<>auth.uid()
       left join rusich_directory.sheet_access s on s.sheet_id=doc.id and s.employee_id=e.id) x),'[]'::jsonb);
  elsif op = 'share' and rights = 'owner' then
    member := args->>'employee_id';
    level := args->>'permission';
    if level is null or level not in ('none','read','edit') or not exists(
      select from public.rusich_app_access where employee_id=member and active and user_id<>auth.uid()
    ) then raise exception 'INVALID_ACCESS'; end if;
    if level='none' then delete from rusich_directory.sheet_access where sheet_id=doc.id and employee_id=member;
    else insert into rusich_directory.sheet_access values(doc.id,member,level)
      on conflict(sheet_id,employee_id) do update set permission=excluded.permission;
    end if;
    return '{}'::jsonb;
  elsif op in ('cell','cells') and rights in ('owner','edit') then
    change_rows := case when op='cell' then jsonb_build_array(args) else args->'cells' end;
    if jsonb_typeof(change_rows) is distinct from 'array' then raise exception 'INVALID_CELL'; end if;
    if jsonb_array_length(change_rows) not between 1 and 3120 or octet_length(change_rows::text)>524288 then
      raise exception 'INVALID_CELL';
    end if;
    for input_row in select value from jsonb_array_elements(change_rows) loop
      r := (input_row->>'row_no')::integer;
      c := (input_row->>'column_no')::integer;
      cell_value := input_row->>'value';
      previous := (input_row->>'revision')::bigint;
      if r is null or r not between 1 and 120 or c is null or c not between 1 and 26 or
         cell_value is null or char_length(cell_value)>2000 or previous is null or previous<0 then
        raise exception 'INVALID_CELL';
      end if;
      select revision into next_revision from rusich_directory.sheet_cells where sheet_id=doc.id and tab_no=selected_tab and row_no=r and column_no=c;
      if coalesce(next_revision,0)<>previous then raise exception 'CELL_CHANGED'; end if;
      next_revision := previous+1;
      insert into rusich_directory.sheet_cells values(doc.id,selected_tab,r,c,cell_value,next_revision)
        on conflict(sheet_id,tab_no,row_no,column_no) do update set value=excluded.value, revision=excluded.revision;
      insert into rusich_directory.sheet_history(sheet_id,tab_no,row_no,column_no,value,employee_id)
      values(doc.id,selected_tab,r,c,cell_value,employee);
      changed := changed || jsonb_build_array(jsonb_build_object('row_no',r,'column_no',c,'value',cell_value,'revision',next_revision));
    end loop;
    return case when op='cell' then changed->0 else changed end;
  end if;
  raise exception 'DENIED';
end $$;
revoke all on function rusich_directory.edit_sheet(text,jsonb) from public,anon,authenticated;
grant execute on function rusich_directory.edit_sheet(text,jsonb) to authenticated;

create function public.rusich_sheet(op text,args jsonb) returns jsonb
language sql security invoker set search_path = '' as $$
  select rusich_directory.edit_sheet(op,args)
$$;
revoke all on function public.rusich_sheet(text,jsonb) from public,anon,authenticated;
grant execute on function public.rusich_sheet(text,jsonb) to authenticated;

create table rusich_directory.doc_versions (
  object_key text primary key default gen_random_uuid()::text,
  doc_id uuid not null references rusich_directory.docs(id) on delete cascade,
  author uuid not null default auth.uid(),
  base_key text,
  created_at timestamptz not null default now(),
  published boolean not null default false
);
create index doc_versions_doc on rusich_directory.doc_versions(doc_id,created_at desc);
alter table rusich_directory.doc_versions enable row level security;
revoke all on rusich_directory.doc_versions from public,anon,authenticated;

create function rusich_directory.version_object_allowed(key text, writing boolean)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists(
    select from rusich_directory.doc_versions v
    join rusich_directory.docs d on d.id=v.doc_id and not d.removed
    where v.object_key=key and rusich_directory.can_enter(d.parent)
    and (not writing and v.published or writing and not v.published and v.author=auth.uid()
      and (d.author=auth.uid() or public.rusich_app_is_manager()))
  )
$$;
revoke all on function rusich_directory.version_object_allowed(text,boolean) from public,anon,authenticated;
grant execute on function rusich_directory.version_object_allowed(text,boolean) to authenticated;
create policy docs_version_upload on storage.objects for insert to authenticated
  with check (bucket_id='rusich-docs' and rusich_directory.version_object_allowed(name,true));
create policy docs_version_read on storage.objects for select to authenticated
  using (bucket_id='rusich-docs' and rusich_directory.version_object_allowed(name,false));

create function public.rusich_doc_versions(op text,args jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  doc rusich_directory.docs;
  version rusich_directory.doc_versions;
begin
  if auth.uid() is null or not rusich_directory.permitted('documents') then raise exception 'DENIED'; end if;
  select * into doc from rusich_directory.docs
    where id=(args->>'id')::uuid and kind='file' and not removed for update;
  if doc.id is null or not rusich_directory.can_enter(doc.parent) then raise exception 'DENIED'; end if;
  if op='list' then
    return coalesce((select jsonb_agg(jsonb_build_object('key',v.object_key,'date',v.created_at,
      'current',v.object_key=doc.object_key) order by v.created_at desc)
      from rusich_directory.doc_versions v where v.doc_id=doc.id and v.published),'[]'::jsonb);
  end if;
  if not (doc.author=auth.uid() or coalesce(public.rusich_app_is_manager(),false)) then raise exception 'DENIED'; end if;
  if op='prepare' then
    if doc.object_key is distinct from args->>'base' then raise exception 'VERSION_CHANGED'; end if;
    insert into rusich_directory.doc_versions(doc_id,base_key) values(doc.id,doc.object_key) returning * into version;
    return jsonb_build_object('key',version.object_key);
  end if;
  if op='commit' then
    select * into version from rusich_directory.doc_versions
      where doc_id=doc.id and object_key=args->>'key' and author=auth.uid();
    if version.object_key is null then raise exception 'DENIED'; end if;
    if version.published and doc.object_key=version.object_key then return '{}'::jsonb; end if;
    if version.published or doc.object_key is distinct from version.base_key then raise exception 'VERSION_CHANGED'; end if;
    if not exists(select from storage.objects where bucket_id='rusich-docs' and name=version.object_key)
      then raise exception 'FILE_PENDING'; end if;
    insert into rusich_directory.doc_versions(object_key,doc_id,author,created_at,published)
      values(doc.object_key,doc.id,doc.author,doc.created,true) on conflict(object_key) do nothing;
    update rusich_directory.doc_versions set published=true,created_at=now() where object_key=version.object_key;
    update rusich_directory.docs set object_key=version.object_key where id=doc.id;
    return '{}'::jsonb;
  end if;
  raise exception 'DENIED';
end $$;
revoke all on function public.rusich_doc_versions(text,jsonb) from public,anon,authenticated;
grant execute on function public.rusich_doc_versions(text,jsonb) to authenticated;

notify pgrst, 'reload schema';
