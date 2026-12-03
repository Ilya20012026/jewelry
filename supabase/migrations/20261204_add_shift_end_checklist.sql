begin;

alter table public.shifts
  add column if not exists end_checklist jsonb not null default '[]'::jsonb;

comment on column public.shifts.end_checklist is
  'End-of-shift checklist snapshot with completion timestamps and employee IDs.';

commit;
