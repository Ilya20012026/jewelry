-- Private, read-only buyer questions, feedback and incoming WB chat messages.
-- Store no buyer names, phone numbers, order IDs, chat IDs or reply signatures.

create table if not exists public.wb_customer_service_records (
  record_hash text primary key,
  record_type text not null check (record_type in ('question', 'feedback')),
  created_at timestamptz,
  nm_id bigint,
  vendor_code text,
  product_name text,
  rating smallint,
  is_answered boolean not null default false,
  body text,
  pros text,
  cons text,
  seller_answer text,
  updated_at timestamptz not null default now()
);
create index if not exists wb_customer_service_records_date_idx
  on public.wb_customer_service_records (created_at desc, record_type);
alter table public.wb_customer_service_records enable row level security;
alter table public.wb_customer_service_records force row level security;
revoke all on public.wb_customer_service_records from public, anon, authenticated;
grant all on public.wb_customer_service_records to service_role;

create table if not exists public.wb_buyer_chat_event_digests (
  event_hash text primary key,
  event_date date not null,
  created_at timestamptz not null default now()
);
alter table public.wb_buyer_chat_event_digests
  add column if not exists chat_hash text,
  add column if not exists sender text,
  add column if not exists message_text text;
create index if not exists wb_buyer_chat_event_digests_date_idx
  on public.wb_buyer_chat_event_digests (event_date desc);
create index if not exists wb_buyer_chat_event_digests_chat_idx
  on public.wb_buyer_chat_event_digests (chat_hash, event_date desc);
alter table public.wb_buyer_chat_event_digests enable row level security;
alter table public.wb_buyer_chat_event_digests force row level security;
revoke all on public.wb_buyer_chat_event_digests from public, anon, authenticated;
grant all on public.wb_buyer_chat_event_digests to service_role;

notify pgrst, 'reload schema';
