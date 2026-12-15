alter table public.materials
  add column if not exists "iconKey" text,
  add column if not exists "iconColor" text;
