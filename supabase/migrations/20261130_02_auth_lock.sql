-- Update 2 of 2: THE LOCK. Run straight after the new app is live and its sign-in tests pass.
-- It either finishes completely or changes nothing. Safe to run again.
-- Passwords are erased for good. Never go back to the old app or the open rules after this.
begin;
set local lock_timeout = '10s';

do $$
begin
  if to_regclass('public.admin_members') is null then
    raise exception 'Stopped: run update 1 first.';
  end if;
end
$$;

-- Nobody can change an account between the checks and the lock.
lock table public.users, public.admin_members in share row exclusive mode;

do $$
declare
  problems integer;
begin
  if not exists (
    select 1 from public.admin_members m
    join auth.users a on a.id = m.user_id and a.email_confirmed_at is not null
    join public.users p on p.id = m.user_id
  ) then
    raise exception 'Stopped: there is no confirmed admin on the protected list.';
  end if;

  -- The old default admin is retired: its row stays, but nobody can sign in to it.
  select count(*) into problems
  from public.users p left join auth.users a on a.id = p.id
  where a.id is null
    and p.id <> 'a0000000-0000-0000-0000-000000000001'
    and lower(p.email) <> 'admin@gmail.com';
  if problems > 0 then
    raise exception 'Stopped: % account(s) were not copied. Run the account copy again.', problems;
  end if;

  select count(*) into problems
  from public.users p join auth.users a on a.id = p.id
  where lower(a.email) is distinct from lower(p.email)
    and a.email is distinct from p.id || '@no-email.invalid';
  if problems > 0 then
    raise exception 'Stopped: the email changed on % account(s) after copying. Check them before locking.', problems;
  end if;
end
$$;

-- Remove EVERY old policy (whatever its name) and every old permission.
do $$
declare
  t text;
  old_policy record;
begin
  foreach t in array array[
    'users', 'vehicles', 'trips', 'allowances', 'fuel_purchases',
    'fuel_stations', 'fuel_price_history', 'admin_members'
  ] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from public, anon, authenticated', t);
    for old_policy in
      select policyname from pg_policies where schemaname = 'public' and tablename = t
    loop
      execute format('drop policy %I on public.%I', old_policy.policyname, t);
    end loop;
  end loop;
end
$$;

-- Profiles: read your own (admins read all); edit only your own safe fields.
grant select on public.users to authenticated;
grant update (name, phone_number, municipality, user_type, terms_accepted_at, privacy_accepted_at)
  on public.users to authenticated;
create policy "Read own profile or as admin" on public.users for select to authenticated
  using (id = (select auth.uid()) or (select public.is_admin()));
create policy "Update own profile" on public.users for update to authenticated
  using (id = (select auth.uid()))
  with check (id = (select auth.uid()) and (user_type <> 'admin' or (select public.is_admin())));

-- Drivers' records: full control of your own; admins can only look.
do $$
declare
  t text;
begin
  foreach t in array array['vehicles', 'trips', 'allowances', 'fuel_purchases'] loop
    execute format('grant select, insert, update, delete on public.%I to authenticated', t);
    execute format('create policy "Read own rows or as admin" on public.%I for select to authenticated
      using (user_id = (select auth.uid()) or (select public.is_admin()))', t);
    execute format('create policy "Add own rows" on public.%I for insert to authenticated
      with check (user_id = (select auth.uid()))', t);
    execute format('create policy "Update own rows" on public.%I for update to authenticated
      using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()))', t);
    execute format('create policy "Delete own rows" on public.%I for delete to authenticated
      using (user_id = (select auth.uid()))', t);
  end loop;
end
$$;

-- On top of the rules above, a trip can only use the driver's own vehicle.
create policy "New trips use own vehicle" on public.trips as restrictive for insert to authenticated
  with check (vehicle_id is null or exists (
    select 1 from public.vehicles v where v.id = vehicle_id and v.user_id = (select auth.uid())));
create policy "Changed trips use own vehicle" on public.trips as restrictive for update to authenticated
  with check (vehicle_id is null or exists (
    select 1 from public.vehicles v where v.id = vehicle_id and v.user_id = (select auth.uid())));

-- Stations and prices: everyone reads, only admins change.
do $$
declare
  t text;
begin
  foreach t in array array['fuel_stations', 'fuel_price_history'] loop
    execute format('grant select on public.%I to anon, authenticated', t);
    execute format('grant insert, update, delete on public.%I to authenticated', t);
    execute format('create policy "Everyone can read" on public.%I for select to anon, authenticated using (true)', t);
    execute format('create policy "Admins can add" on public.%I for insert to authenticated
      with check ((select public.is_admin()))', t);
    execute format('create policy "Admins can update" on public.%I for update to authenticated
      using ((select public.is_admin())) with check ((select public.is_admin()))', t);
    execute format('create policy "Admins can delete" on public.%I for delete to authenticated
      using ((select public.is_admin()))', t);
  end loop;
end
$$;

-- Supabase Auth now owns emails. Labels follow the protected list, never the other way round.
update public.users p set email = lower(a.email)
from auth.users a where a.id = p.id and p.email is distinct from lower(a.email);

update public.users p set
  role = case when m.is_member then 'admin' else 'user' end,
  user_type = case when m.is_member then 'admin' when p.user_type = 'admin' then 'motorist' else p.user_type end
from (
  select u.id, exists (select 1 from public.admin_members am where am.user_id = u.id) as is_member
  from public.users u
) m
where m.id = p.id;

-- Erase the old passwords, then remove the column. A view that still uses it stops the whole update.
do $$
begin
  if exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'users' and column_name = 'password'
  ) then
    execute 'update public.users set password = null';
    execute 'alter table public.users drop column password';
  end if;
end
$$;

notify pgrst, 'reload schema';
commit;
