create table rusich_directory.sheets (
  id uuid primary key default gen_random_uuid(),
  title text not null check (char_length(title) between 1 and 150),
  owner_id uuid not null default auth.uid(),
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
  row_no integer check (row_no between 1 and 60),
  column_no integer check (column_no between 1 and 16),
  value text not null check (char_length(value) <= 2000),
  revision bigint not null check (revision > 0),
  primary key (sheet_id, row_no, column_no)
);
create table rusich_directory.sheet_history (
  id bigint generated always as identity primary key,
  sheet_id uuid not null references rusich_directory.sheets(id) on delete cascade,
  row_no integer not null,
  column_no integer not null,
  value text not null,
  changed_at timestamptz not null default now(),
  employee_id text not null
);
create index sheet_history_recent on rusich_directory.sheet_history(sheet_id,id desc);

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
begin
  if auth.uid() is null or not rusich_directory.permitted('documents') then raise exception 'DENIED'; end if;
  select a.employee_id into employee from public.rusich_app_access a where a.user_id=auth.uid() and a.active;
  if employee is null then raise exception 'DENIED'; end if;
  if op = 'list' then
    return coalesce((select jsonb_agg(jsonb_build_object('id',s.id,'title',s.title,
      'permission',case when s.owner_id=auth.uid() then 'owner' else a.permission end) order by s.title,s.id)
      from rusich_directory.sheets s
      left join rusich_directory.sheet_access a on a.sheet_id=s.id and a.employee_id=employee
      where s.owner_id=auth.uid() or a.permission is not null),'[]'::jsonb);
  end if;
  if op = 'create' then
    if title_input is null or char_length(title_input) not between 1 and 150 then raise exception 'INVALID_TITLE'; end if;
    insert into rusich_directory.sheets(title) values(title_input) returning * into doc;
    return jsonb_build_object('id',doc.id,'title',doc.title);
  end if;
  if op in ('cell','cells','share') then
    select * into doc from rusich_directory.sheets where id=(args->>'id')::uuid for update;
  else
    select * into doc from rusich_directory.sheets where id=(args->>'id')::uuid;
  end if;
  if doc.id is null then raise exception 'DENIED'; end if;
  if doc.owner_id=auth.uid() then rights:='owner';
  else select permission into rights from rusich_directory.sheet_access where sheet_id=doc.id and employee_id=employee;
  end if;
  if rights is null then raise exception 'DENIED'; end if;
  if op = 'read' then
    return jsonb_build_object('title',doc.title,'permission',rights,'cells',coalesce(
      (select jsonb_agg(to_jsonb(x)) from
        (select row_no,column_no,value,revision from rusich_directory.sheet_cells where sheet_id=doc.id) x),'[]'::jsonb));
  elsif op = 'history' then
    return coalesce((select jsonb_agg(to_jsonb(x) order by x.id desc) from
      (select id,row_no,column_no,value,changed_at,employee_id from rusich_directory.sheet_history
       where sheet_id=doc.id order by id desc limit 30) x),'[]'::jsonb);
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
    if jsonb_array_length(change_rows) not between 1 and 960 or octet_length(change_rows::text)>524288 then
      raise exception 'INVALID_CELL';
    end if;
    for input_row in select value from jsonb_array_elements(change_rows) loop
      r := (input_row->>'row_no')::integer;
      c := (input_row->>'column_no')::integer;
      cell_value := input_row->>'value';
      previous := (input_row->>'revision')::bigint;
      if r is null or r not between 1 and 60 or c is null or c not between 1 and 16 or
         cell_value is null or char_length(cell_value)>2000 or previous is null or previous<0 then
        raise exception 'INVALID_CELL';
      end if;
      select revision into next_revision from rusich_directory.sheet_cells where sheet_id=doc.id and row_no=r and column_no=c;
      if coalesce(next_revision,0)<>previous then raise exception 'CELL_CHANGED'; end if;
      next_revision := previous+1;
      insert into rusich_directory.sheet_cells values(doc.id,r,c,cell_value,next_revision)
        on conflict(sheet_id,row_no,column_no) do update set value=excluded.value, revision=excluded.revision;
      insert into rusich_directory.sheet_history(sheet_id,row_no,column_no,value,employee_id)
      values(doc.id,r,c,cell_value,employee);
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
notify pgrst, 'reload schema';
