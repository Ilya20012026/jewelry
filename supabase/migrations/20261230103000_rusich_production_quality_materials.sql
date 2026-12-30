alter table public.settings add column production_water_id text;
alter table public.products add column extra_materials jsonb not null default '[]'::jsonb
  check (jsonb_typeof(extra_materials) = 'array');
alter table public.batches add column quality_reviewer_id text;

create function rusich_directory.batch_photo_exists(url text, photo_stage text, batch_ids text[])
returns boolean language sql stable set search_path = '' as $$
  select exists (
    select from storage.objects object
    cross join unnest(batch_ids) batch(id)
    where object.bucket_id = 'product-photos'
      and object.name = split_part(url, '/storage/v1/object/public/product-photos/', 2)
      and starts_with(object.name, 'stage_' || batch.id || '_' || photo_stage || '_')
  );
$$;
revoke all on function rusich_directory.batch_photo_exists(text,text,text[]) from public, anon, authenticated;

create function rusich_directory.guard_production_quality()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := auth.uid();
  manager boolean;
  reviewer_changed boolean;
  cast_batches text[];
begin
  if actor is null then return new; end if;
  manager := public.rusich_app_is_manager();
  reviewer_changed := case when tg_op = 'INSERT' then new.quality_reviewer_id is not null
    else new.quality_reviewer_id is distinct from old.quality_reviewer_id end;

  if reviewer_changed and (not manager or (new.quality_reviewer_id is not null and not exists (
    select from public.rusich_app_access a where a.employee_id = new.quality_reviewer_id and a.active
  ))) then raise exception 'PRODUCTION_REVIEWER_ASSIGNMENT_DENIED'; end if;
  if tg_op = 'INSERT' then return new; end if;

  if not manager and (
    (old.stage in (5.5, 7.5) and new.stage is distinct from old.stage) or
    (new.stages#>>'{5.5,done}' = 'true' and old.stages#>>'{5.5,done}' is distinct from 'true') or
    (new.stages#>>'{7.5,done}' = 'true' and old.stages#>>'{7.5,done}' is distinct from 'true')
  ) and not exists (
    select from public.rusich_app_access a where a.user_id = actor and a.active and a.employee_id = old.quality_reviewer_id
  ) then raise exception 'PRODUCTION_QUALITY_REVIEWER_REQUIRED'; end if;

  if old.stage = 1 and new.stage > 1 and not rusich_directory.batch_photo_exists(new."photoWax", '1', array[new.id::text])
    then raise exception 'PRODUCTION_WAX_PHOTO_REQUIRED'; end if;
  if old.stage = 4 and new.stage > 4 then
    select array[new.id::text] || array(
      select member from jsonb_array_elements_text(coalesce(old.stages#>'{2,shared,members}', '[]'::jsonb)) member
    ) into cast_batches;
    if not rusich_directory.batch_photo_exists(new."photoMetal", '4', cast_batches)
      then raise exception 'PRODUCTION_CAST_PHOTO_REQUIRED'; end if;
  end if;
  return new;
end $$;
revoke all on function rusich_directory.guard_production_quality() from public, anon, authenticated;
create trigger guard_production_quality before insert or update on public.batches
for each row execute function rusich_directory.guard_production_quality();
notify pgrst, 'reload schema';
