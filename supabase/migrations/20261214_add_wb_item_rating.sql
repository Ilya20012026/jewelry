-- Protected product and seller rating aggregates from Analytics Item Rating API.
-- Contains no buyer-level identity or review text; expose only to allowlisted Auth users.
create table if not exists public.wb_seller_rating_snapshots (
  snapshot_date date primary key,
  seller_rating numeric(8,3),
  seller_rating_dynamic numeric(8,3),
  feedback_count_current numeric(14,3),
  feedback_count_total numeric(14,3),
  feedback_count_dynamic numeric(14,3),
  feedback_stars jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);

create table if not exists public.wb_item_rating_metrics (
  nm_id text not null,
  snapshot_date date not null,
  title text,
  vendor_code text,
  subject_name text,
  card_rating numeric(8,3),
  feedback_rating numeric(8,3),
  feedback_rating_dynamic numeric(8,3),
  feedback_rating_percentile numeric(8,3),
  feedback_count numeric(14,3),
  feedback_count_dynamic numeric(14,3),
  five_star_count numeric(14,3),
  five_star_dynamic numeric(14,3),
  four_star_count numeric(14,3),
  four_star_dynamic numeric(14,3),
  three_star_count numeric(14,3),
  three_star_dynamic numeric(14,3),
  two_star_count numeric(14,3),
  two_star_dynamic numeric(14,3),
  one_star_count numeric(14,3),
  one_star_dynamic numeric(14,3),
  disqualified_count numeric(14,3),
  is_shadowed boolean not null default false,
  updated_at timestamptz not null default now(),
  primary key (nm_id, snapshot_date)
);

create index if not exists wb_item_rating_metrics_date_idx
  on public.wb_item_rating_metrics (snapshot_date desc, feedback_rating asc);

alter table public.wb_seller_rating_snapshots enable row level security;
alter table public.wb_seller_rating_snapshots force row level security;
alter table public.wb_item_rating_metrics enable row level security;
alter table public.wb_item_rating_metrics force row level security;
revoke all on public.wb_seller_rating_snapshots, public.wb_item_rating_metrics from public, anon, authenticated;
grant select on public.wb_seller_rating_snapshots, public.wb_item_rating_metrics to authenticated;
grant all on public.wb_seller_rating_snapshots, public.wb_item_rating_metrics to service_role;

drop policy if exists wb_seller_rating_snapshots_read on public.wb_seller_rating_snapshots;
create policy wb_seller_rating_snapshots_read on public.wb_seller_rating_snapshots
  for select to authenticated using (exists (select 1 from public.wb_analytics_access a where a.user_id = auth.uid()));
drop policy if exists wb_item_rating_metrics_read on public.wb_item_rating_metrics;
create policy wb_item_rating_metrics_read on public.wb_item_rating_metrics
  for select to authenticated using (exists (select 1 from public.wb_analytics_access a where a.user_id = auth.uid()));

notify pgrst, 'reload schema';
