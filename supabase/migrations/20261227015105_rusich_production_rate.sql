alter table public.settings
  add column production_manual_rate numeric(12,2)
    check (production_manual_rate between 0 and 9999999999.99);
notify pgrst, 'reload schema';
