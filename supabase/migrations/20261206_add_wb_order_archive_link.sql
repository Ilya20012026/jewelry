-- Link outbound FBS write-offs to a later buyout without storing WB's raw srid.
alter table public.archive add column if not exists "wbNmId" text;
alter table public.archive add column if not exists "wbOrderKey" text;
create index if not exists archive_wb_fbs_match_idx on public.archive ("wbNmId", "channel") where "channel" = 'WB FBS';
notify pgrst, 'reload schema';
