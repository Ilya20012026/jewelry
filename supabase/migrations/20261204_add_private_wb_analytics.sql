-- Private financial and advertising analytics for the RUSICH project.
-- The browser uses a public key and has no server-verifiable user session, so
-- these tables are intentionally service-role only until authentication is migrated.

create table if not exists public.wb_finance_reports (
  report_id bigint primary key,
  report_type integer not null,
  date_from date,
  date_to date,
  create_date date,
  currency text,
  retail_amount_sum numeric(16, 2) not null default 0,
  for_pay_sum numeric(16, 2) not null default 0,
  delivery_service_sum numeric(16, 2) not null default 0,
  paid_storage_sum numeric(16, 2) not null default 0,
  paid_acceptance_sum numeric(16, 2) not null default 0,
  penalty_sum numeric(16, 2) not null default 0,
  deduction_sum numeric(16, 2) not null default 0,
  additional_payment_sum numeric(16, 2) not null default 0,
  bank_payment_sum numeric(16, 2) not null default 0,
  updated_at timestamptz not null default now()
);

create table if not exists public.wb_finance_details (
  rrd_id bigint primary key,
  report_id bigint,
  nm_id bigint not null,
  vendor_code text,
  title text,
  subject_name text,
  document_type text,
  quantity integer not null default 0,
  retail_amount numeric(16, 2),
  for_pay numeric(16, 2),
  acquiring_fee numeric(16, 2),
  delivery_service numeric(16, 2),
  penalty numeric(16, 2),
  additional_payment numeric(16, 2),
  paid_storage numeric(16, 2),
  deduction numeric(16, 2),
  paid_acceptance numeric(16, 2),
  sale_date date,
  updated_at timestamptz not null default now()
);

create index if not exists wb_finance_details_date_idx on public.wb_finance_details (sale_date);
create index if not exists wb_finance_details_nm_date_idx on public.wb_finance_details (nm_id, sale_date);

create table if not exists public.wb_advertising_metrics (
  advert_id bigint not null,
  nm_id bigint not null,
  date date not null,
  placement text not null,
  conversion_type text not null,
  currency text not null default 'RUB',
  views bigint not null default 0,
  clicks bigint not null default 0,
  ctr numeric(10, 4) not null default 0,
  cpc numeric(16, 4) not null default 0,
  spend numeric(16, 2) not null default 0,
  add_to_cart bigint not null default 0,
  orders bigint not null default 0,
  conversion_rate numeric(10, 4) not null default 0,
  units bigint not null default 0,
  attributed_sales numeric(16, 2) not null default 0,
  canceled bigint not null default 0,
  avg_position numeric(10, 4),
  drr_percent numeric(10, 4),
  updated_at timestamptz not null default now(),
  primary key (advert_id, nm_id, date, placement, conversion_type)
);

create index if not exists wb_advertising_date_idx on public.wb_advertising_metrics (date);
create index if not exists wb_advertising_nm_date_idx on public.wb_advertising_metrics (nm_id, date);

-- Backfill cursor state is private too; values contain dates only.
create table if not exists public.wb_sync_state (
  key text primary key,
  value text not null,
  updated_at timestamptz not null default now()
);

alter table public.wb_finance_reports enable row level security;
alter table public.wb_finance_reports force row level security;
alter table public.wb_finance_details enable row level security;
alter table public.wb_finance_details force row level security;
alter table public.wb_advertising_metrics enable row level security;
alter table public.wb_advertising_metrics force row level security;
alter table public.wb_sync_state enable row level security;
alter table public.wb_sync_state force row level security;

revoke all on public.wb_finance_reports, public.wb_finance_details,
  public.wb_advertising_metrics, public.wb_sync_state from public, anon, authenticated;
grant all on public.wb_finance_reports, public.wb_finance_details,
  public.wb_advertising_metrics, public.wb_sync_state to service_role;

notify pgrst, 'reload schema';
