-- Read-only audit for Supabase SQL Editor. Does not read application rows or change schema.

-- RLS enablement and forced-RLS status for application tables.
select
  n.nspname as schema_name,
  c.relname as table_name,
  c.relrowsecurity as rls_enabled,
  c.relforcerowsecurity as rls_forced
from pg_class c
join pg_namespace n on n.oid = c.relnamespace
where n.nspname = 'public'
  and c.relkind in ('r', 'p')
  and c.relname in (
    'materials', 'products', 'cycles', 'opokas', 'batches', 'stock', 'archive',
    'tasks', 'employees', 'groups', 'chats', 'messages', 'chat_participants',
    'boards', 'columns', 'board_tasks', 'supplies', 'contractor_categories',
    'contractors', 'notifications', 'settings', 'shifts', 'deleted',
    'wb_promotions', 'wb_prices', 'wb_penalties', 'wb_returns', 'wb_ad_stats',
    'wb_cards', 'wb_stocks', 'wb_funnel'
  )
order by c.relname;

-- Policies and their predicates. Inspect for broad anon/authenticated access.
select schemaname, tablename, policyname, permissive, roles, cmd, qual, with_check
from pg_policies
where schemaname = 'public'
  and tablename in (
    'materials', 'products', 'cycles', 'opokas', 'batches', 'stock', 'archive',
    'tasks', 'employees', 'groups', 'chats', 'messages', 'chat_participants',
    'boards', 'columns', 'board_tasks', 'supplies', 'contractor_categories',
    'contractors', 'notifications', 'settings', 'shifts', 'deleted',
    'wb_promotions', 'wb_prices', 'wb_penalties', 'wb_returns', 'wb_ad_stats',
    'wb_cards', 'wb_stocks', 'wb_funnel'
  )
order by tablename, policyname;

-- Table grants for the browser-facing roles.
select table_schema, table_name, grantee, privilege_type
from information_schema.role_table_grants
where table_schema = 'public'
  and grantee in ('anon', 'authenticated')
  and table_name in ('employees', 'shifts', 'deleted')
order by table_name, grantee, privilege_type;

-- Confirm whether credentials are stored directly in the employee table, without reading values.
select table_name, column_name, data_type, is_nullable
from information_schema.columns
where table_schema = 'public'
  and table_name in ('employees', 'shifts')
order by table_name, ordinal_position;
