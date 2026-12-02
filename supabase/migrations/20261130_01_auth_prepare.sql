-- Update 1 of 2: adds what the new sign-in needs and makes trips private. The old app keeps working.
-- EVERYTHING EXCEPT TRIPS IS STILL OPEN after this. Only update 2 locks it all. Safe to run again.
begin;
set local lock_timeout = '10s';

-- Fields the app already sends but the database may not have.
alter table public.users
  add column if not exists terms_accepted_at timestamptz,
  add column if not exists privacy_accepted_at timestamptz;
alter table public.vehicles add column if not exists version text;
alter table public.trips add column if not exists vehicle_name text;

-- Close trips to the old app BEFORE vehicle_name lets it save them. As soon as it can download one trip,
-- it replaces every trip on the phone, and phones may hold the only copy. Budgets close too: the old app
-- never uses them online, and the new app starts saving them. Skipped once the lock has run.
do $$
declare
  old_policy record;
  t text;
begin
  if exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'users' and column_name = 'password'
  ) then
    foreach t in array array['trips', 'allowances'] loop
      for old_policy in select policyname from pg_policies where schemaname = 'public' and tablename = t loop
        execute format('drop policy %I on public.%I', old_policy.policyname, t);
      end loop;
      execute format('alter table public.%I enable row level security', t);
      execute format('revoke all on public.%I from public, anon, authenticated', t);
      execute format('grant select, insert, update, delete on public.%I to authenticated', t);
      execute format('create policy "Own rows until the lock" on public.%I for all to authenticated
        using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()))', t);
    end loop;
  end if;
end
$$;

-- The account tool (scripts/accounts.ts) needs these. Newer Supabase projects no longer allow it automatically.
grant select (id, email) on public.users to service_role;

-- One budget per account, so every device shows the same one. Stops here if an account already has two.
create unique index if not exists allowances_one_per_user on public.allowances (user_id);

-- Who is an admin. No policies and no grants, so the app can never read or change it.
create table if not exists public.admin_members (
  user_id uuid primary key references auth.users(id) on delete cascade,
  added_at timestamptz not null default now()
);
alter table public.admin_members enable row level security;
revoke all on public.admin_members from public, anon, authenticated;

create or replace function public.is_admin() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.admin_members where user_id = auth.uid())
$$;
revoke all on function public.is_admin() from public, anon;
grant execute on function public.is_admin() to authenticated;

-- Every new account gets an ordinary profile. Any role sent by the browser is ignored.
create or replace function public.byahe_create_profile() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  meta jsonb := coalesce(new.raw_user_meta_data, '{}'::jsonb);
  vehicle jsonb := meta -> 'vehicle';
begin
  -- An existing account copied with its original ID keeps its profile.
  if exists (select 1 from public.users where id = new.id) then
    return new;
  end if;

  if exists (select 1 from public.users where lower(email) = lower(new.email)) then
    raise exception 'This email already has an account';
  end if;

  insert into public.users (id, name, email, user_type, role, phone_number, municipality, avatar_url)
  values (
    new.id,
    coalesce(nullif(left(btrim(meta ->> 'name'), 120), ''), 'Driver'),
    lower(new.email),
    case when meta ->> 'user_type' in ('motorist', 'habal_habal', 'tricycle') then meta ->> 'user_type' else 'motorist' end,
    'user',
    left(meta ->> 'phone_number', 40),
    coalesce(nullif(left(meta ->> 'municipality', 80), ''), 'Tagbilaran City'),
    'https://api.dicebear.com/7.x/bottts/svg?seed=' || new.id
  );

  if jsonb_typeof(vehicle) = 'object' then
    begin
      insert into public.vehicles (
        user_id, vehicle_type, brand, model, version, year, fuel_type,
        plate_number, toda_body_number, is_default, odometer_km, fuel_efficiency_km_per_l
      ) values (
        new.id, vehicle ->> 'vehicle_type', left(vehicle ->> 'brand', 80), left(vehicle ->> 'model', 80),
        left(vehicle ->> 'version', 80), extract(year from now())::integer,
        coalesce(vehicle ->> 'fuel_type', 'Gasoline'), left(vehicle ->> 'plate_number', 40),
        case when vehicle ->> 'vehicle_type' = 'tricycle' then left(vehicle ->> 'plate_number', 40) end,
        true, 0, coalesce((vehicle ->> 'fuel_efficiency_km_per_l')::numeric, 40)
      );
    exception when others then
      -- Bad vehicle details must not block the account; the driver can add the vehicle later.
      raise warning 'Vehicle was not added for the new account';
    end;
  end if;

  return new;
end
$$;
revoke all on function public.byahe_create_profile() from public, anon, authenticated;

create or replace function public.byahe_sync_email() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  update public.users set email = lower(new.email) where id = new.id;
  return new;
end
$$;
revoke all on function public.byahe_sync_email() from public, anon, authenticated;

drop trigger if exists byahe_create_profile on auth.users;
create trigger byahe_create_profile after insert on auth.users
  for each row execute function public.byahe_create_profile();

drop trigger if exists byahe_sync_email on auth.users;
create trigger byahe_sync_email after update of email on auth.users
  for each row when (old.email is distinct from new.email)
  execute function public.byahe_sync_email();

notify pgrst, 'reload schema';
commit;
