create index if not exists wb_order_archive_id_text_idx
  on public.wb_order_archive_operations ((id::text));
create or replace function public.rusich_guard_wb_archive_tombstone()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.table_name = 'archive' and exists (
    select 1 from public.wb_order_archive_operations where id::text = new.id
  ) then return null; end if;
  return new;
end $$;
revoke all on function public.rusich_guard_wb_archive_tombstone() from public, anon, authenticated;
drop trigger if exists rusich_guard_wb_archive_tombstone on public.deleted;
create trigger rusich_guard_wb_archive_tombstone before insert or update on public.deleted
for each row execute function public.rusich_guard_wb_archive_tombstone();
delete from public.deleted d using public.wb_order_archive_operations o
where d.table_name = 'archive' and d.id = o.id::text;
