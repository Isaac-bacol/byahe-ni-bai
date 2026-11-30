-- Restores a backup from export.sql into a NEW, private project where only schema.sql has been run.
-- NEVER run it on the live project: it stops if there are any users. It either finishes completely or changes nothing.
-- Never open a restored database to the old app: accounts without a password need none to sign in there.
begin;
set local time zone 'UTC';

-- Fields added by update 1, so backups made before or after it both work.
alter table public.users
  add column if not exists terms_accepted_at timestamptz,
  add column if not exists privacy_accepted_at timestamptz;
alter table public.vehicles add column if not exists version text;
alter table public.trips add column if not exists vehicle_name text;

do $$
declare
  backup jsonb := convert_from(decode('PASTE-BACKUP-HERE', 'base64'), 'UTF8')::jsonb;
  t text;
  problems integer;
begin
  if exists (select 1 from public.users) then
    raise exception 'Stopped: this project already has users. Never restore over the live project.';
  end if;
  if jsonb_path_exists(backup, '$.users[*].password') then
    raise exception 'Stopped: this backup contains a password.';
  end if;

  -- In this order, so each record is restored after anything it links to.
  foreach t in array array[
    'users', 'vehicles', 'fuel_stations', 'fuel_price_history', 'fuel_purchases', 'allowances', 'trips'
  ] loop
    if jsonb_typeof(backup -> t) is distinct from 'array' then
      raise exception 'Stopped: % is missing from this backup.', t;
    end if;
    execute format('insert into public.%1$I select * from jsonb_populate_recordset(null::public.%1$I, $1)', t)
      using backup -> t;
    -- Every field in the backup must match the restored record.
    execute format('select count(*) from jsonb_array_elements($1) b
      where not exists (select 1 from public.%I r where to_jsonb(r) @> b)', t)
      into problems using backup -> t;
    if problems > 0 then
      raise exception 'Stopped: % record(s) in % did not restore exactly.', problems, t;
    end if;
  end loop;
end
$$;
commit;
