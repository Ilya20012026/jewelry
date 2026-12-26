alter table public.supplies
  add column fulfillment text check (fulfillment = 'fbo'),
  add column received_at timestamptz,
  add constraint supplies_fbo_state check (
    fulfillment is distinct from 'fbo' or (
      "wbOrderId" is null and case status
        when 'new' then "shippedAt" is null and received_at is null
        when 'box' then "photoBox" is not null and "shippedAt" is null and received_at is null
        when 'transit' then "photoBox" is not null and "photoSent" is not null
          and "shippedAt" is not null and received_at is null and goods_cost is not null
        when 'done' then "photoBox" is not null and "photoSent" is not null
          and "shippedAt" is not null and received_at is not null and goods_cost is not null
        else false
      end
    )
  );

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('rusich-supply-proof', 'rusich-supply-proof', false, 10485760,
        array['image/jpeg','image/png','image/webp','image/heic','image/heif'])
on conflict (id) do nothing;

create policy rusich_supply_proof_read on storage.objects for select to authenticated
using (bucket_id = 'rusich-supply-proof' and (select public.rusich_app_has_access()));

create policy rusich_supply_proof_upload on storage.objects for insert to authenticated
with check (bucket_id = 'rusich-supply-proof' and (select public.rusich_app_has_access()));

create function rusich_directory.guard_fbo_supply()
returns trigger language plpgsql set search_path = '' as $$
begin
  if tg_op = 'DELETE' then
    if old.fulfillment = 'fbo' and old.status in ('transit','done') then
      raise exception 'FBO_ALREADY_DISPATCHED';
    end if;
    return old;
  end if;
  if new.fulfillment is distinct from old.fulfillment and
     (old.fulfillment = 'fbo' or new.fulfillment = 'fbo') then
    raise exception 'FBO_MODE_IMMUTABLE';
  end if;
  if old.fulfillment = 'fbo' and new.status is distinct from old.status and
     not ((old.status = 'new' and new.status = 'box') or
          (old.status = 'box' and new.status = 'transit') or
          (old.status = 'transit' and new.status = 'done')) then
    raise exception 'FBO_INVALID_TRANSITION';
  end if;
  if old.fulfillment = 'fbo' and old.status in ('transit','done') and
    row(new.items, new.goods_cost, new."shippedAt", new."photoBox", new."photoSent")
    is distinct from row(old.items, old.goods_cost, old."shippedAt", old."photoBox", old."photoSent") then
    raise exception 'FBO_DISPATCH_IMMUTABLE';
  end if;
  return new;
end $$;
revoke all on function rusich_directory.guard_fbo_supply() from public, anon, authenticated;
create trigger guard_fbo_supply before update or delete on public.supplies
for each row execute function rusich_directory.guard_fbo_supply();

create function rusich_directory.guard_v3_production_removal()
returns trigger language plpgsql set search_path = '' as $$
begin
  if new.table_name = 'batches' and exists(
    select from public.batches b where b.id::text = new.id
      and (b.stages#>'{2,shared}' is not null or
           b.stages#>'{production,runs,0}' is not null or
           coalesce((b.stages#>>'{production,pending}')::integer,0) > 0)
  ) then raise exception 'PRODUCTION_REQUIRES_JOURNAL_REVIEW'; end if;
  if new.table_name = 'supplies' and exists(
    select from public.supplies s where s.id::text = new.id
      and s.fulfillment = 'fbo' and s.status in ('transit','done')
  ) then raise exception 'FBO_ALREADY_DISPATCHED'; end if;
  return new;
end $$;
revoke all on function rusich_directory.guard_v3_production_removal() from public, anon, authenticated;
create trigger guard_v3_production_removal before insert or update on public.deleted
for each row execute function rusich_directory.guard_v3_production_removal();

notify pgrst, 'reload schema';
