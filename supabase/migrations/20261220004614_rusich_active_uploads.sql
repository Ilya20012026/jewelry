-- Existing public file links remain usable. Only active app users may append files.
set local lock_timeout = '4s';
drop policy if exists "Public insert product-photos" on storage.objects;
drop policy if exists "Public update product-photos" on storage.objects;
drop policy if exists "Public delete product-photos" on storage.objects;
drop policy if exists "Public insert chat-files" on storage.objects;
drop policy if exists "Public update chat-files" on storage.objects;
drop policy if exists "Public delete chat-files" on storage.objects;

create policy "rusich_active_uploads" on storage.objects
  for insert to authenticated
  with check (
    bucket_id in ('product-photos','chat-files')
    and (select public.rusich_app_has_access())
  );
