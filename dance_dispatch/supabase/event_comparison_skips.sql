create table if not exists public.event_comparison_skips (
  user_id uuid not null references auth.users (id) on delete cascade,
  event_a_id bigint not null,
  event_b_id bigint not null,
  created_at timestamptz not null default timezone('utc', now()),
  primary key (user_id, event_a_id, event_b_id),
  check (event_a_id < event_b_id)
);

alter table public.event_comparison_skips enable row level security;

grant select, insert, delete on public.event_comparison_skips to authenticated;

drop policy if exists "Users can read their own event comparison skips" on public.event_comparison_skips;
create policy "Users can read their own event comparison skips"
on public.event_comparison_skips
for select
using (auth.uid() = user_id);

drop policy if exists "Users can insert their own event comparison skips" on public.event_comparison_skips;
create policy "Users can insert their own event comparison skips"
on public.event_comparison_skips
for insert
with check (auth.uid() = user_id);

drop policy if exists "Users can delete their own event comparison skips" on public.event_comparison_skips;
create policy "Users can delete their own event comparison skips"
on public.event_comparison_skips
for delete
using (auth.uid() = user_id);
