begin;

-- A recurring occurrence can override the host inherited from its series.
alter table public."Events" add column host_override boolean not null default false;

-- Existing records are already public; only newly inserted records start pending.
alter table public."Hosts" add column status text not null default 'approve'
  check (status in ('pending', 'approve', 'rejected'));
alter table public."Venues" add column status text not null default 'approve'
  check (status in ('pending', 'approve', 'rejected'));
alter table public."Hosts" alter column status set default 'pending';
alter table public."Venues" alter column status set default 'pending';

create policy "Only approved hosts are public"
  on public."Hosts" as restrictive for select to anon, authenticated
  using (status = 'approve');
create policy "Only approved venues are public"
  on public."Venues" as restrictive for select to anon, authenticated
  using (status = 'approve');
create policy "New hosts require approval"
  on public."Hosts" as restrictive for insert to anon, authenticated
  with check (status = 'pending');
create policy "New venues require approval"
  on public."Venues" as restrictive for insert to anon, authenticated
  with check (status = 'pending');

create table public.edit_requests (
  id uuid primary key default gen_random_uuid(),
  event_id bigint references public."Events"(id) on delete cascade,
  venue_id bigint references public."Venues"(id) on delete cascade,
  host_id bigint references public."Hosts"(id) on delete cascade,
  status text not null default 'pending'
    check (status in ('pending', 'approved', 'rejected')),
  submitted_by uuid not null references auth.users(id),
  submitted_at timestamptz not null default now(),
  reviewed_by uuid references auth.users(id),
  reviewed_at timestamptz,
  review_note text,
  check (num_nonnulls(event_id, venue_id, host_id) = 1)
);

create table public.edit_request_items (
  id uuid primary key default gen_random_uuid(),
  request_id uuid not null references public.edit_requests(id) on delete cascade,
  table_name text not null check (table_name in
    ('venues', 'hosts', 'events', 'venue_attributes', 'host_media', 'event_hosts')),
  operation text not null check (operation in ('insert', 'update', 'delete')),
  record_id bigint,
  changes jsonb,
  previous jsonb,
  check ((operation = 'insert' and changes is not null and previous is null)
      or (operation = 'update' and changes is not null and previous is not null)
      or (operation = 'delete' and changes is null and previous is not null)),
  check ((table_name = 'event_hosts' and record_id is null)
      or (table_name <> 'event_hosts' and ((operation = 'insert' and record_id is null)
          or (operation <> 'insert' and record_id is not null))))
);

create index edit_requests_pending_idx
  on public.edit_requests (submitted_at)
  where status = 'pending';

alter table public.edit_requests enable row level security;
alter table public.edit_request_items enable row level security;
revoke all on public.edit_requests from public, anon, authenticated;
revoke all on public.edit_request_items from public, anon, authenticated;
grant select, insert, update on public.edit_requests to service_role;
grant select, insert on public.edit_request_items to service_role;

create function public.review_pending_entity(
  p_kind text, p_id bigint, p_reviewer_id uuid, p_approve boolean
)
returns boolean
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  updated_count integer;
begin
  if not exists (select 1 from public.admin_users where user_id = p_reviewer_id) then
    raise exception 'not authorized';
  end if;
  if p_approve is null then raise exception 'decision is required'; end if;

  if p_kind = 'host' then
    update public."Hosts" set status = case when p_approve then 'approve' else 'rejected' end
    where id = p_id and status = 'pending';
  elsif p_kind = 'venue' then
    update public."Venues" set status = case when p_approve then 'approve' else 'rejected' end
    where id = p_id and status = 'pending';
  else
    raise exception 'invalid entity type';
  end if;
  get diagnostics updated_count = row_count;
  return updated_count = 1;
end;
$$;

create function public.approve_pending_event(p_event_id bigint, p_reviewer_id uuid)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  venue_id bigint;
  series uuid;
  override_host boolean;
begin
  if not exists (select 1 from public.admin_users where user_id = p_reviewer_id) then
    raise exception 'not authorized';
  end if;
  select e.location, e.series_id, e.host_override into venue_id, series, override_host
  from public."Events" e
  join public.pending_events p on p.event_id = e.id
  where e.id = p_event_id and p.exclude = false
  for update of e, p;
  if not found then raise exception 'pending event not found'; end if;

  if venue_id is not null then
    perform 1 from public."Venues" where id = venue_id and status = 'approve' for share;
    if not found then raise exception 'event venue must be approved first'; end if;
  end if;
  perform h.id from public."Hosts" h
    join public.event_hosts eh on eh.host_id = h.id
    where eh.event_id = p_event_id for share of h;
  if exists (
    select 1 from public.event_hosts eh
    left join public."Hosts" h on h.id = eh.host_id
    where eh.event_id = p_event_id and h.status is distinct from 'approve'
  ) then raise exception 'event hosts must be approved first'; end if;
  if series is not null and not override_host and exists (
    select 1 from public."EventSeries" s
    left join public."Hosts" h on h.id = s.host_id
    where s.id = series and s.host_id is not null and h.status is distinct from 'approve'
  ) then raise exception 'event hosts must be approved first'; end if;

  update public.pending_events set exclude = true where event_id = p_event_id;
end;
$$;

revoke all on function public.review_pending_entity(text, bigint, uuid, boolean) from public, anon, authenticated;
revoke all on function public.approve_pending_event(bigint, uuid) from public, anon, authenticated;
grant execute on function public.review_pending_entity(text, bigint, uuid, boolean) to service_role;
grant execute on function public.approve_pending_event(bigint, uuid) to service_role;

commit;
