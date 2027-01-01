-- Run after deploying the app version that records points from the server.
-- Replaces the grant in record_badge_activity_permissions.sql; do not re-run that file afterwards.
begin;

-- The service role skips these policies. Reading points is unchanged.
drop policy if exists "Server adds points" on public."UserPoints";
create policy "Server adds points" on public."UserPoints" as restrictive for insert to anon, authenticated
  with check (false);
drop policy if exists "Server updates points" on public."UserPoints";
create policy "Server updates points" on public."UserPoints" as restrictive for update to anon, authenticated
  using (false) with check (false);
drop policy if exists "Server deletes points" on public."UserPoints";
create policy "Server deletes points" on public."UserPoints" as restrictive for delete to anon, authenticated
  using (false);

revoke insert, update, delete on public.point_activity_events from anon, authenticated;

do $$
declare
  fn regprocedure;
begin
  for fn in
    select p.oid::regprocedure from pg_proc p
    where p.pronamespace = 'public'::regnamespace and p.proname = 'record_badge_activity'
  loop
    execute format('revoke execute on function %s from public, anon, authenticated', fn);
    execute format('grant execute on function %s to service_role', fn);
  end loop;
end
$$;

commit;
