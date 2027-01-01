begin;

-- The app only reads these columns; the account email comes from the signed-in session.
revoke select on public.profiles from anon, authenticated;
grant select (id, created_at, full_name, username, profile_picture, bio, genres)
  on public.profiles to anon, authenticated;

-- Also in profile_customization.sql; repeated here so this file is enough on its own.
drop policy if exists "Own profile inserts" on public.profiles;
create policy "Own profile inserts" on public.profiles as restrictive for insert to public
  with check (id = (select auth.uid()));
drop policy if exists "Own profile updates" on public.profiles;
create policy "Own profile updates" on public.profiles as restrictive for update to public
  using (id = (select auth.uid())) with check (id = (select auth.uid()));

commit;
