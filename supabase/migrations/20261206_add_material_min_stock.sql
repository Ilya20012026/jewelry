-- Per-material low-stock warning threshold (same camelCase field used by app payloads).
alter table public.materials add column if not exists "minStock" numeric not null default 0;
notify pgrst, 'reload schema';
