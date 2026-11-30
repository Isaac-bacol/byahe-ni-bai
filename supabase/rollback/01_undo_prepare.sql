-- Undoes update 1. ONLY for use BEFORE the lock (update 2), after putting the old app back.
-- Keeps every driver record, the added columns and any copied sign-in accounts.
-- Trips stay closed to the old app on purpose: opening them could erase trips saved only on phones.
-- There is deliberately no file that undoes the lock: that would expose everyone's data again.
begin;

do $$
begin
  if not exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'users' and column_name = 'password'
  ) then
    raise exception 'Stopped: the database is already locked. Keep it locked and fix the new app instead.';
  end if;
end
$$;

drop trigger if exists byahe_create_profile on auth.users;
drop trigger if exists byahe_sync_email on auth.users;
drop function if exists public.byahe_create_profile();
drop function if exists public.byahe_sync_email();
drop function if exists public.is_admin();
drop table if exists public.admin_members;

notify pgrst, 'reload schema';
commit;
