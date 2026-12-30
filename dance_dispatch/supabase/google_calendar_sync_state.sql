-- Apply before deploying hourly Google Calendar sync.
begin;

create table if not exists public.google_calendar_sync_state (
  id text primary key check (id = 'calendar'),
  sync_token text,
  updated_at timestamptz not null default now()
);

alter table public.google_calendar_sync_state enable row level security;
revoke all on public.google_calendar_sync_state from public, anon, authenticated;
grant select, insert, update on public.google_calendar_sync_state to service_role;

commit;
