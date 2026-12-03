-- Beta: the database role, not a browser accountType value, gates Agent profiles.
-- Keep existing permissive ownership/status policies and add an AND boundary.
create policy "cultural agent insert role boundary"
on public.cultural_profiles as restrictive
for insert to authenticated
with check (
  owner_id = (select auth.uid())
  and exists (
    select 1 from public.profiles p
    where p.id = (select auth.uid()) and p.role = 'creator'
  )
  and verified_at is null
  and reference_source is null
  and reference_source_url is null
  and follower_count = 0
);

create policy "cultural agent update role boundary"
on public.cultural_profiles as restrictive
for update to authenticated
using (
  (select private.is_admin())
  or (owner_id = (select auth.uid()) and exists (
    select 1 from public.profiles p
    where p.id = (select auth.uid()) and p.role = 'creator'
  ))
)
with check (
  (select private.is_admin())
  or (owner_id = (select auth.uid()) and exists (
    select 1 from public.profiles p
    where p.id = (select auth.uid()) and p.role = 'creator'
  ))
);
