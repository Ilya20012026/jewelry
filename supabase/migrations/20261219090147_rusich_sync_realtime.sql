alter table public.board_tasks add column if not exists "createdAt" text;
-- Refresh devices even when an operation only adds a deletion marker.
do $$
begin
  if exists(select from pg_publication where pubname='supabase_realtime' and not puballtables) then
    if not exists(select from pg_publication_tables where pubname='supabase_realtime' and schemaname='public' and tablename='deleted') then
      alter publication supabase_realtime add table public.deleted;
    end if;
    if not exists(select from pg_publication_tables where pubname='supabase_realtime' and schemaname='public' and tablename='shifts') then
      alter publication supabase_realtime add table public.shifts;
    end if;
  end if;
end $$;
