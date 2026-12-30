create table rusich_directory.offline_drafts (
  owner uuid not null references auth.users(id) on delete cascade,
  id uuid not null,
  version integer not null check (version>0),
  kind text not null check (kind in ('product','batch','supply','task','message','note')),
  title text not null check (char_length(title)<=160),
  body text not null check (char_length(body)<=12000),
  deleted boolean not null default false,
  updated_at timestamptz not null default now(),
  primary key (owner,id)
);

create table rusich_directory.offline_draft_operations (
  owner uuid not null,
  operation uuid not null,
  draft uuid not null,
  version integer not null,
  primary key (owner,operation),
  foreign key (owner,draft) references rusich_directory.offline_drafts(owner,id) on delete cascade
);
alter table rusich_directory.offline_drafts enable row level security;
alter table rusich_directory.offline_draft_operations enable row level security;
revoke all on rusich_directory.offline_drafts,rusich_directory.offline_draft_operations from public,anon,authenticated;

create function public.rusich_offline_drafts(op text,args jsonb default '{}')
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  actor uuid := auth.uid();
  target uuid;
  mutation uuid;
  expected integer;
  accepted rusich_directory.offline_draft_operations;
  draft rusich_directory.offline_drafts;
  destroy boolean;
begin
  if actor is null or not public.rusich_app_has_access() then raise exception 'DENIED'; end if;
  if args ? 'owner' and args->>'owner' is distinct from actor::text then raise exception 'DENIED'; end if;
  if op='list' then
    return coalesce((select jsonb_agg(to_jsonb(d)-'owner' order by d.updated_at desc)
      from rusich_directory.offline_drafts d where d.owner=actor),'[]'::jsonb);
  end if;
  if op is distinct from 'apply' then raise exception 'INVALID_DRAFT_OPERATION'; end if;
  target := (args->>'id')::uuid;
  mutation := (args->>'operation')::uuid;
  expected := (args->>'expected')::integer;
  destroy := coalesce((args->>'deleted')::boolean,false);
  if target is null or mutation is null or expected is null or expected<0
    or coalesce(args->>'kind','') not in ('product','batch','supply','task','message','note')
    or coalesce(char_length(args->>'title'),0)>160 or coalesce(char_length(args->>'body'),0)>12000
    or (not destroy and coalesce(btrim(args->>'title'),'')='')
    then raise exception 'INVALID_DRAFT'; end if;
  perform pg_advisory_xact_lock(hashtextextended('rusich.offline.drafts:'||actor::text,0));
  select * into accepted from rusich_directory.offline_draft_operations
    where owner=actor and operation=mutation;
  if found then
    if accepted.draft<>target then raise exception 'INVALID_DRAFT_OPERATION'; end if;
    return jsonb_build_object('version',accepted.version);
  end if;
  select * into draft from rusich_directory.offline_drafts where owner=actor and id=target;
  if coalesce(draft.version,0)<>expected then
    return jsonb_build_object('conflict',true,'current',case when draft.id is not null then to_jsonb(draft)-'owner' end);
  end if;
  if (draft.id is null or draft.deleted) and not destroy and
    (select count(*) from rusich_directory.offline_drafts where owner=actor and not deleted)>=200
    then raise exception 'DRAFT_LIMIT'; end if;
  insert into rusich_directory.offline_drafts as d(owner,id,version,kind,title,body,deleted)
    values(actor,target,expected+1,args->>'kind',case when destroy then '' else args->>'title' end,
      case when destroy then '' else coalesce(args->>'body','') end,destroy)
    on conflict(owner,id) do update set version=excluded.version,kind=excluded.kind,
      title=excluded.title,body=excluded.body,deleted=excluded.deleted,updated_at=now()
    returning * into draft;
  insert into rusich_directory.offline_draft_operations(owner,operation,draft,version)
    values(actor,mutation,target,draft.version);
  return jsonb_build_object('version',draft.version);
end $$;
revoke all on function public.rusich_offline_drafts(text,jsonb) from public,anon,authenticated;
grant execute on function public.rusich_offline_drafts(text,jsonb) to authenticated;
notify pgrst,'reload schema';
