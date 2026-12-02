-- Optional per-event tooltip text for the banner; falls back to the default in lib/event-banners.ts.
alter table public."Events" add column if not exists banner_note text;
