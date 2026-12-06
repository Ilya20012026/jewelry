-- Read-only WB Promotion balances and spending data; never expose to anon.
create table if not exists public.wb_promotion_balances (
  snapshot_at timestamptz primary key,
  currency text not null default 'RUB',
  balance numeric(16,2) not null default 0,
  settlement_net numeric(16,2) not null default 0,
  bonus numeric(16,2) not null default 0,
  cashbacks jsonb not null default '[]'::jsonb
);
create table if not exists public.wb_promotion_budgets (
  advert_id bigint primary key,
  currency text not null default 'RUB',
  budget_total numeric(16,2) not null default 0,
  updated_at timestamptz not null default now()
);
create table if not exists public.wb_promotion_daily_limits (
  advert_id bigint primary key,
  enabled boolean not null default false,
  daily_limit_minor bigint not null default 0,
  spent_today_minor bigint not null default 0,
  currency text not null default 'RUB',
  carry_over_enabled boolean not null default false,
  valid boolean not null default true,
  required_limit_minor bigint not null default 0,
  updated_at timestamptz not null default now()
);
create table if not exists public.wb_promotion_spend (
  event_id text primary key,
  event_at timestamptz,
  advert_id bigint,
  campaign_name text,
  amount numeric(16,2) not null default 0,
  currency text not null default 'RUB',
  payment_type text,
  advert_type integer,
  advert_status integer,
  updated_at timestamptz not null default now()
);
create index if not exists wb_promotion_spend_date_idx on public.wb_promotion_spend (event_at desc);
create table if not exists public.wb_promotion_topups (
  event_id text primary key,
  event_at timestamptz,
  amount numeric(16,2) not null default 0,
  currency text not null default 'RUB',
  payment_type integer,
  status_id integer,
  card_status text,
  updated_at timestamptz not null default now()
);
create index if not exists wb_promotion_topups_date_idx on public.wb_promotion_topups (event_at desc);

alter table public.wb_promotion_balances enable row level security;
alter table public.wb_promotion_budgets enable row level security;
alter table public.wb_promotion_daily_limits enable row level security;
alter table public.wb_promotion_spend enable row level security;
alter table public.wb_promotion_topups enable row level security;
alter table public.wb_promotion_balances force row level security;
alter table public.wb_promotion_budgets force row level security;
alter table public.wb_promotion_daily_limits force row level security;
alter table public.wb_promotion_spend force row level security;
alter table public.wb_promotion_topups force row level security;
revoke all on public.wb_promotion_balances, public.wb_promotion_budgets,
  public.wb_promotion_daily_limits, public.wb_promotion_spend, public.wb_promotion_topups
  from public, anon, authenticated;
grant all on public.wb_promotion_balances, public.wb_promotion_budgets,
  public.wb_promotion_daily_limits, public.wb_promotion_spend, public.wb_promotion_topups
  to service_role;
notify pgrst, 'reload schema';
