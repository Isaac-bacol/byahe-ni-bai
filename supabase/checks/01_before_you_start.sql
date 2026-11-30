-- READ-ONLY. Changes nothing. Shows structure, rules and counts: no names, emails or passwords.
-- One query on purpose: the Supabase SQL editor only shows the last result.
-- If it says a table does not exist, stop: the live database differs from schema.sql.
with tables as (
  select c.oid, c.relname, c.relkind, c.relrowsecurity
  from pg_class c join pg_namespace n on n.oid = c.relnamespace
  where n.nspname = 'public' and c.relkind in ('r', 'p', 'v', 'm')
), people as (
  -- to_jsonb works whether or not the password column exists; only counts leave this query.
  select id, lower(email) as email, role, to_jsonb(u) ->> 'password' as secret from public.users u
)
select '1 table or view' as section, relname::text as item,
  case when relkind in ('v', 'm') then 'VIEW: check what it shows' when relrowsecurity then 'row rules on' else 'ROW RULES OFF' end as detail
from tables
union all
select '2 column', table_name || '.' || column_name,
  concat_ws(' | ', data_type, case when is_nullable = 'NO' then 'required' end, 'default ' || column_default)
from information_schema.columns where table_schema = 'public'
union all
select '3 policy', tablename || ': ' || policyname,
  concat_ws(' | ', cmd, roles::text, 'using ' || coalesce(qual, '-'), 'check ' || coalesce(with_check, '-'))
from pg_policies where schemaname = 'public'
union all
select '4 trigger', t.tgrelid::regclass::text, t.tgname::text
from pg_trigger t join pg_class c on c.oid = t.tgrelid join pg_namespace n on n.oid = c.relnamespace
where not t.tgisinternal and (n.nspname = 'public' or (n.nspname = 'auth' and c.relname = 'users'))
union all
select '4 event trigger', evtname::text, concat_ws(' | ', evtevent, evtfoid::regproc::text, 'enabled ' || evtenabled::text)
from pg_event_trigger
union all
select '4 table rule', conrelid::regclass::text || ': ' || conname, pg_get_constraintdef(oid)
from pg_constraint where connamespace = 'public'::regnamespace and contype <> 'n' -- 'required' is shown above
union all
select '5 function', p.proname::text,
  case when p.prosecdef then 'RUNS WITH OWNER RIGHTS: ' || pg_get_functiondef(p.oid) else 'normal' end
from pg_proc p join pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'public'
  and not exists (select 1 from pg_depend d where d.objid = p.oid and d.deptype = 'e')
union all
select '6 live updates', tablename::text, pubname::text
from pg_publication_tables where schemaname = 'public'
union all
select '7 count', label, total::text from (
  select 'users' as label, count(*) as total from people
  union all select 'users with a stored password', count(*) from people where secret is not null
  union all select 'users with no password', count(*) from people where secret is null
  union all select 'users labelled admin', count(*) from people where role = 'admin'
  union all select 'users with a bohol.ph email (treated as made up)', count(*) from people where email like '%@bohol.ph'
  union all select 'users with a badly formed email', count(*) from people where email !~ '^[^@[:space:]]+@[^@[:space:]]+[.][^@[:space:]]+$'
  union all select 'emails used twice (ignoring capitals)', count(*) from (select 1 from people group by email having count(*) > 1) d
  union all select 'users whose ID cannot be copied', count(*) from people where id::text !~ '^.{8}-.{4}-4.{3}-[89ab].{3}-.{12}$'
  union all select 'sign-in accounts that already exist', count(*) from auth.users
  union all select 'vehicles', count(*) from public.vehicles
  union all select 'trips', count(*) from public.trips
  union all select 'trips using another person''s vehicle', count(*)
    from public.trips t join public.vehicles v on v.id = t.vehicle_id where v.user_id <> t.user_id
  union all select 'allowances', count(*) from public.allowances
  union all select 'fuel purchases', count(*) from public.fuel_purchases
  union all select 'fuel stations', count(*) from public.fuel_stations
  union all select 'fuel prices', count(*) from public.fuel_price_history
) counts
order by 1, 2;
