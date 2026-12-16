-- Keep the originating finished-goods stock row linked to local write-offs.
-- Both IDs are text in this app; no FK is used because the stock row can later
-- be removed after its remaining quantity reaches zero.
alter table public.archive
  add column if not exists "stockItemId" text;

comment on column public.archive."stockItemId" is
  'ID of the finished-goods stock row from which this archive operation was written off.';

notify pgrst, 'reload schema';
