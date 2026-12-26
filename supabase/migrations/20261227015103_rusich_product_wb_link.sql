alter table public.products
  add column wb_nm_id text unique check (wb_nm_id ~ '^[1-9][0-9]{0,13}$');
notify pgrst, 'reload schema';
