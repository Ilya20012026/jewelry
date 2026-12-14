-- Read-only WB inventory history, FBW supply reconciliation and buyer return claims.
-- Customer claim text is PII-redacted and owner-auth-only; no raw payload, SRID, photos or buyer IDs.

create table if not exists public.wb_stock_history (
  row_key text primary key,
  snapshot_date date not null,
  nm_id bigint not null,
  vendor_code text,
  brand_name text,
  subject_name text,
  warehouse_name text,
  region_name text,
  tech_size text,
  barcode text,
  quantity numeric(16, 3) not null default 0,
  in_way_to_client numeric(16, 3) not null default 0,
  in_way_from_client numeric(16, 3) not null default 0,
  updated_at timestamptz not null default now()
);
create index if not exists wb_stock_history_date_idx on public.wb_stock_history(snapshot_date);
create index if not exists wb_stock_history_nm_date_idx on public.wb_stock_history(nm_id, snapshot_date);

create table if not exists public.wb_fbw_supplies (
  supply_ref text primary key,
  supply_id bigint,
  preorder_id bigint,
  is_preorder boolean not null default false,
  status_id integer,
  created_at timestamptz,
  planned_at timestamptz,
  shipped_at timestamptz,
  updated_at timestamptz,
  warehouse_name text,
  actual_warehouse_name text,
  transit_warehouse_name text,
  quantity integer not null default 0,
  accepted_quantity integer not null default 0,
  unloading_quantity integer not null default 0,
  ready_for_sale_quantity integer not null default 0,
  corrected_quantity integer not null default 0,
  discrepancies integer not null default 0,
  box_type_id integer,
  acceptance_cost numeric(16, 2),
  reject_reason text,
  synced_at timestamptz not null default now()
);
create index if not exists wb_fbw_supplies_updated_idx on public.wb_fbw_supplies(updated_at desc);

create table if not exists public.wb_fbw_supply_items (
  item_key text primary key,
  supply_ref text not null references public.wb_fbw_supplies(supply_ref) on delete cascade,
  nm_id bigint,
  vendor_code text,
  barcode text,
  tech_size text,
  quantity integer not null default 0,
  accepted_quantity integer not null default 0,
  unloading_quantity integer not null default 0,
  ready_for_sale_quantity integer not null default 0,
  corrected_quantity integer not null default 0,
  updated_at timestamptz not null default now()
);
create index if not exists wb_fbw_items_supply_idx on public.wb_fbw_supply_items(supply_ref);

create table if not exists public.wb_return_claims (
  claim_id uuid primary key,
  is_archive boolean not null default false,
  claim_type integer,
  status integer,
  status_ex integer,
  nm_id bigint,
  product_name text,
  created_at timestamptz,
  updated_at timestamptz,
  order_at timestamptz,
  delivery_at timestamptz,
  price numeric(16, 2),
  currency_code text,
  buyer_comment text,
  seller_comment text,
  available_actions jsonb not null default '[]'::jsonb,
  synced_at timestamptz not null default now()
);
create index if not exists wb_return_claims_updated_idx on public.wb_return_claims(updated_at desc);

do $$
declare table_name text;
begin
  foreach table_name in array array[
    'wb_stock_history', 'wb_fbw_supplies', 'wb_fbw_supply_items', 'wb_return_claims'
  ] loop
    execute format('alter table public.%I enable row level security', table_name);
    execute format('alter table public.%I force row level security', table_name);
    execute format('revoke all on public.%I from public, anon, authenticated', table_name);
    execute format('grant all on public.%I to service_role', table_name);
    execute format('grant select on public.%I to authenticated', table_name);
    execute format('drop policy if exists wb_analytics_owner_read on public.%I', table_name);
    execute format(
      'create policy wb_analytics_owner_read on public.%I for select to authenticated using (exists (select 1 from public.wb_analytics_access a where a.user_id = auth.uid()))',
      table_name
    );
  end loop;
end $$;

notify pgrst, 'reload schema';
