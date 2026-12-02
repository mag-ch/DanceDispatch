-- Highlight banner shown on event cards (e.g. 'dispatchers_pick'). Valid values live in lib/event-banners.ts.
alter table public."Events" add column if not exists banner_type text;
