-- Allow one explicitly approved Supabase Auth user to read private WB analytics.
-- No buyer identifiers or financial values are exposed to anon/public clients.
-- Apply only to project kjiybjmisztrwymkwwsg (РУСИЧЪ).

create table if not exists public.wb_analytics_access (
  user_id uuid primary key references auth.users(id) on delete cascade,
  granted_at timestamptz not null default now()
);

alter table public.wb_analytics_access enable row level security;
alter table public.wb_analytics_access force row level security;
revoke all on public.wb_analytics_access from public, anon, authenticated;
grant select on public.wb_analytics_access to authenticated;
grant all on public.wb_analytics_access to service_role;
drop policy if exists wb_analytics_access_read_own on public.wb_analytics_access;
create policy wb_analytics_access_read_own on public.wb_analytics_access
  for select to authenticated using (user_id = auth.uid());

do $$
declare
  table_name text;
begin
  foreach table_name in array array[
    'wb_finance_reports',
    'wb_finance_details',
    'wb_advertising_metrics',
    'wb_promotion_balances',
    'wb_promotion_budgets',
    'wb_promotion_daily_limits',
    'wb_promotion_spend',
    'wb_promotion_topups',
    'wb_customer_service_records',
    'wb_buyer_chat_event_digests'
  ] loop
    if to_regclass(format('public.%I', table_name)) is null then
      raise notice 'Skipping missing private analytics table public.%', table_name;
      continue;
    end if;
    execute format('alter table public.%I enable row level security', table_name);
    execute format('alter table public.%I force row level security', table_name);
    execute format('revoke all on public.%I from public, anon, authenticated', table_name);
    execute format('grant select on public.%I to authenticated', table_name);
    execute format('grant all on public.%I to service_role', table_name);
    execute format('drop policy if exists wb_analytics_owner_read on public.%I', table_name);
    execute format(
      'create policy wb_analytics_owner_read on public.%I for select to authenticated using (exists (select 1 from public.wb_analytics_access a where a.user_id = auth.uid()))',
      table_name
    );
  end loop;
end $$;

notify pgrst, 'reload schema';
