begin;

-- Restrictive policies combine with the existing permissive policies using AND.
drop policy if exists "Private reviews are for their author" on public."Reviews";
create policy "Private reviews are for their author" on public."Reviews" as restrictive for select to public
  using (privacy_level <> 'private' or user_id = (select auth.uid()));

drop policy if exists "Own review inserts" on public."Reviews";
create policy "Own review inserts" on public."Reviews" as restrictive for insert to public
  with check (user_id = (select auth.uid()));

drop policy if exists "Own review updates" on public."Reviews";
create policy "Own review updates" on public."Reviews" as restrictive for update to public
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

commit;
