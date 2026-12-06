-- Public-safe WB customer-service counts; no buyer names, texts or IDs.
create table if not exists public.wb_customer_service_summary (
  period_date date primary key,
  questions_unanswered integer not null default 0,
  questions_unanswered_today integer not null default 0,
  feedbacks_unanswered integer not null default 0,
  feedbacks_unanswered_today integer not null default 0,
  has_new_questions boolean not null default false,
  has_new_feedbacks boolean not null default false,
  incoming_buyer_messages integer not null default 0,
  updated_at timestamptz not null default now()
);
alter table public.wb_customer_service_summary add column if not exists incoming_buyer_messages integer not null default 0;

alter table public.wb_customer_service_summary enable row level security;
alter table public.wb_customer_service_summary force row level security;
revoke all on public.wb_customer_service_summary from public, anon, authenticated;
grant select on public.wb_customer_service_summary to anon, authenticated;
grant all on public.wb_customer_service_summary to service_role;
drop policy if exists wb_customer_service_summary_read on public.wb_customer_service_summary;
create policy wb_customer_service_summary_read on public.wb_customer_service_summary
  for select to anon, authenticated using (true);

-- Idempotency store for chat activity counts: hashes only, no buyer/chat IDs or text.
create table if not exists public.wb_buyer_chat_event_digests (
  event_hash text primary key,
  event_date date not null,
  created_at timestamptz not null default now()
);
create index if not exists wb_buyer_chat_event_digests_date_idx on public.wb_buyer_chat_event_digests (event_date);
alter table public.wb_buyer_chat_event_digests enable row level security;
alter table public.wb_buyer_chat_event_digests force row level security;
revoke all on public.wb_buyer_chat_event_digests from public, anon, authenticated;
grant all on public.wb_buyer_chat_event_digests to service_role;
notify pgrst, 'reload schema';
