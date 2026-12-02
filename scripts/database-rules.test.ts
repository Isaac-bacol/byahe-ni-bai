// Run: npm test. Uses PGlite (Postgres in memory) and made-up people; never connects to a real project.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { PGlite } from '@electric-sql/pglite';
import { uuid_ossp } from '@electric-sql/pglite/contrib/uuid_ossp';
import { checkBackup } from './check-backup.ts';

const A = '11111111-1111-4111-8111-111111111111';
const B = '22222222-2222-4222-8222-222222222222';
const ADMIN = '33333333-3333-4333-8333-333333333333';
const NEW = '44444444-4444-4444-8444-444444444444';
const OLD_ADMIN = 'a0000000-0000-0000-0000-000000000001';
const CAR_A = 'aaaaaaaa-0000-4000-8000-000000000001';
const CAR_B = 'bbbbbbbb-0000-4000-8000-000000000001';

const TABLES = ['users', 'vehicles', 'trips', 'allowances', 'fuel_purchases', 'fuel_stations', 'fuel_price_history'];
const OWNED = ['vehicles', 'trips', 'allowances', 'fuel_purchases'];
const DENIED = /permission denied|row-level security/;

const file = (path: string) => readFile(new URL(`../supabase/${path}`, import.meta.url), 'utf8');
const prepare = async (db: PGlite) => db.exec(await file('migrations/20261130_01_auth_prepare.sql'));
const undoPrepare = async (db: PGlite) => db.exec(await file('rollback/01_undo_prepare.sql'));

async function lock(db: PGlite) {
  try {
    await db.exec(await file('migrations/20261130_02_auth_lock.sql'));
  } catch (error) {
    await db.exec('rollback');
    throw error;
  }
}

// Only the parts of Supabase that the SQL relies on, including its open default table grants.
async function freshDb() {
  const db = new PGlite({ extensions: { uuid_ossp } });
  await db.exec(`
    create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;
    create schema auth;
    create table auth.users (
      id uuid primary key, email text unique, email_confirmed_at timestamptz, raw_user_meta_data jsonb default '{}'
    );
    create function auth.uid() returns uuid language sql stable
      as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
    grant usage on schema auth, public to anon, authenticated, service_role;
    alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
  `);
  await db.exec(await file('schema.sql'));
  return db;
}

// The live app before this change: plain-text passwords and open policies.
async function legacyDb() {
  const db = await freshDb();
  await db.exec('alter table public.users add column if not exists password text');
  for (const table of TABLES) {
    await db.exec(`create policy "Old open ${table}" on public.${table} for all using (true) with check (true)`);
  }
  await db.exec(`
    insert into public.users (id, name, email, password, user_type, role) values
      ('${A}', 'Driver A', 'A@example.test', 'old-a', 'motorist', 'admin'),
      ('${B}', 'Driver B', 'b@example.test', 'old-b', 'tricycle', 'user'),
      ('${OLD_ADMIN}', 'Old admin', 'admin@gmail.com', 'old-admin', 'admin', 'admin');
    insert into public.vehicles (id, user_id, vehicle_type, brand, model, year) values
      ('${CAR_A}', '${A}', 'motorcycle', 'Test', 'A', 2024), ('${CAR_B}', '${B}', 'tricycle', 'Test', 'B', 2024);
    insert into public.trips (user_id, vehicle_id, origin, destination) values
      ('${A}', '${CAR_A}', 'X', 'Y'), ('${B}', '${CAR_B}', 'X', 'Y');
    insert into public.allowances (user_id, amount, start_date, end_date) values
      ('${A}', 1, '2026-11-01', '2026-11-30'), ('${B}', 1, '2026-11-01', '2026-11-30');
    insert into public.fuel_purchases (user_id, fuel_type, price_per_liter, liters, total_cost) values
      ('${A}', 'Diesel', 60, 1, 60), ('${B}', 'Diesel', 60, 1, 60);
  `);
  return db;
}

async function addAuthUser(db: PGlite, id: string, email: string, confirmed = false, meta: object = {}) {
  await db.query('insert into auth.users values ($1, $2, case when $3::boolean then now() end, $4::jsonb)', [
    id, email, confirmed, JSON.stringify(meta),
  ]);
}

async function readyToLock() {
  const db = await legacyDb();
  await prepare(db);
  await addAuthUser(db, ADMIN, 'admin@example.test', true);
  await db.query('insert into public.admin_members (user_id) values ($1)', [ADMIN]);
  await addAuthUser(db, A, 'a@example.test');
  await addAuthUser(db, B, 'b@example.test');
  return db;
}

async function lockedDb() {
  const db = await readyToLock();
  await lock(db);
  return db;
}

/** Runs one statement the way the app would: signed out (no uid) or signed in as uid. */
async function as(db: PGlite, uid: string | null, statement: string) {
  return db.transaction(async tx => {
    await tx.query("select set_config('request.jwt.claim.sub', $1, true)", [uid ?? '']);
    await tx.exec(`set local role ${uid ? 'authenticated' : 'anon'}`);
    const result = await tx.query<Record<string, unknown>>(statement);
    return { rows: result.rows, changed: result.affectedRows ?? 0 };
  });
}

const one = async (db: PGlite, statement: string) =>
  Object.values((await db.query<Record<string, unknown>>(statement)).rows[0] ?? {})[0];

const hasPassword = (db: PGlite) =>
  one(db, `select count(*)::int from information_schema.columns
    where table_schema = 'public' and table_name = 'users' and column_name = 'password'`);

const newRow: Record<string, (owner: string) => string> = {
  vehicles: o => `insert into public.vehicles (user_id, vehicle_type, brand, model, year) values ('${o}', 'motorcycle', 'N', 'N', 2025)`,
  trips: o => `insert into public.trips (user_id, origin, destination) values ('${o}', 'N', 'N')`,
  allowances: o => `insert into public.allowances (user_id, amount, start_date, end_date) values ('${o}', 2, '2026-12-01', '2026-12-31')`,
  fuel_purchases: o => `insert into public.fuel_purchases (user_id, fuel_type, price_per_liter, liters, total_cost) values ('${o}', 'Diesel', 60, 2, 120)`,
};

test('a new database starts closed, with no default admin or password column', async () => {
  const db = await freshDb();
  assert.equal(await one(db, "select count(*)::int from pg_policies where schemaname = 'public'"), 0);
  assert.equal(await one(db, 'select count(*)::int from public.users'), 0);
  assert.equal(await hasPassword(db), 0);
});

test('the first update is repeatable and keeps the old app working', async () => {
  const db = await legacyDb();
  await prepare(db);
  await prepare(db);
  await as(db, null, `insert into public.users (id, name, email, password, user_type)
    values ('${NEW}', 'Late', 'late@example.test', 'x', 'motorist')`);
  await as(db, null, `update public.vehicles set version = 'V2' where id = '${CAR_A}'`);
  assert.equal(await one(db, "select count(*)::int from public.users where email = 'late@example.test'"), 1);
  await assert.rejects(as(db, null, 'select * from public.admin_members'), DENIED);
});

// The old app replaces all trips on a phone as soon as it can download one, and phones may hold the only copy.
test('from the first update on, even after undo, the old app cannot download or save trips', async () => {
  const db = await readyToLock();
  const oldAppIsShutOut = async () => {
    await assert.rejects(as(db, null, 'select * from public.trips'), DENIED);
    await assert.rejects(as(db, null, newRow.trips(A)), DENIED);
  };
  await oldAppIsShutOut();
  assert.equal((await as(db, A, newRow.trips(A))).changed, 1, 'the new app can already save its own trips');
  assert.deepEqual((await as(db, B, 'select user_id from public.trips')).rows, [{ user_id: B }]);
  await undoPrepare(db);
  await oldAppIsShutOut();
  assert.equal(await one(db, 'select count(*)::int from public.trips'), 3);
});

// Supabase projects made since May 2026 may not give any role access to tables automatically.
test('the account tool can read only IDs and emails without automatic table access', async () => {
  const db = await legacyDb();
  await db.exec('revoke all on all tables in schema public from service_role');
  await prepare(db);
  const asTool = (statement: string) => db.transaction(async tx => {
    await tx.exec('set local role service_role');
    return (await tx.query(statement)).rows.length;
  });
  assert.equal(await asTool('select id, email from public.users'), 3);
  await assert.rejects(asTool('select password from public.users'), DENIED);
});

test('from the first update on, the old app cannot see budgets, and each account has at most one', async () => {
  const db = await readyToLock();
  await assert.rejects(as(db, null, 'select * from public.allowances'), DENIED);
  await assert.rejects(as(db, null, newRow.allowances(B)), DENIED);
  assert.deepEqual((await as(db, B, 'select user_id from public.allowances')).rows, [{ user_id: B }]);
  await assert.rejects(as(db, B, newRow.allowances(B)), /duplicate|unique/);
  await lock(db);
  await assert.rejects(as(db, B, newRow.allowances(B)), /duplicate|unique/);
});

test('running the first update again after the lock does not weaken any rule', async () => {
  const db = await lockedDb();
  const rules = () => db.query("select * from pg_policies where schemaname = 'public' order by tablename, policyname");
  const before = (await rules()).rows;
  await prepare(db);
  assert.deepEqual((await rules()).rows, before);
});

test('the lock stops, changing nothing, unless a confirmed admin is on the protected list', async () => {
  const db = await legacyDb(); // Driver A already has the old role = admin label.
  await prepare(db);
  await addAuthUser(db, A, 'a@example.test', true);
  await addAuthUser(db, B, 'b@example.test');
  await assert.rejects(lock(db), /confirmed admin/);

  await addAuthUser(db, ADMIN, 'admin@example.test', false);
  await db.query('insert into public.admin_members (user_id) values ($1)', [ADMIN]);
  await assert.rejects(lock(db), /confirmed admin/);

  assert.equal(await hasPassword(db), 1);
  assert.equal(await one(db, `select password from public.users where id = '${A}'`), 'old-a');
  assert.equal(await one(db, "select count(*)::int from pg_policies where policyname like 'Old open %'"), TABLES.length - 2); // Update 1 already closed trips and budgets.
});

test('the lock stops when an account was not copied', async () => {
  const db = await readyToLock();
  await db.query('delete from auth.users where id = $1', [B]);
  await assert.rejects(lock(db), /not copied/);
  assert.equal(await hasPassword(db), 1);
});

test('the lock stops when an email changed after the account was copied', async () => {
  const db = await readyToLock();
  await as(db, null, `update public.users set email = 'attacker@example.test' where id = '${B}'`);
  await assert.rejects(lock(db), /email/);
  assert.equal(await hasPassword(db), 1);
});

test('the lock accepts the no-email placeholder only for that same account', async () => {
  const db = await readyToLock();
  await db.query('update auth.users set email = $1 where id = $2', [`${A}@no-email.invalid`, B]);
  await db.query("update public.users set email = 'b@bohol.ph' where id = $1", [B]);
  await assert.rejects(lock(db), /email/);
  await db.query('update auth.users set email = $1 where id = $2', [`${B}@no-email.invalid`, B]);
  await db.query("update public.users set email = 'b@bohol.ph' where id = $1", [B]);
  await lock(db);
  assert.equal(await one(db, `select email from public.users where id = '${B}'`), `${B}@no-email.invalid`);
});

test('the lock removes passwords, every old policy and leftover permissions, and can be rerun', async () => {
  const db = await readyToLock();
  await db.exec(`
    create policy "Added by hand" on public.trips for select using (true);
    grant select on public.users to public;
    grant update (role) on public.users to authenticated;
  `);
  await lock(db);
  await lock(db);
  assert.equal(await hasPassword(db), 0);
  assert.equal(await one(db, `select count(*)::int from pg_policies
    where policyname like 'Old open %' or policyname = 'Added by hand'`), 0);
  assert.equal(await one(db, `select count(*)::int from pg_tables where schemaname = 'public' and not rowsecurity`), 0);
  await assert.rejects(as(db, null, 'select * from public.users'), DENIED);
  await assert.rejects(as(db, A, `update public.users set role = 'admin' where id = '${A}'`), DENIED);
});

test('the lock keeps every record and never trusts old admin labels', async () => {
  const db = await lockedDb();
  for (const table of OWNED) assert.equal(await one(db, `select count(*)::int from public.${table}`), 2, table);
  assert.deepEqual((await db.query('select id from public.users where role = $1', ['admin'])).rows, [{ id: ADMIN }]);
  assert.equal(await one(db, `select count(*)::int from public.users where id = '${OLD_ADMIN}'`), 1);
  assert.equal((await as(db, A, 'select public.is_admin() as ok')).rows[0].ok, false);
  assert.equal((await as(db, OLD_ADMIN, 'select public.is_admin() as ok')).rows[0].ok, false);
  assert.equal((await as(db, ADMIN, 'select public.is_admin() as ok')).rows[0].ok, true);
});

for (const table of OWNED) {
  test(`${table}: visitors get nothing; drivers get only their own; admins can only look`, async () => {
    const db = await lockedDb();
    const everyStatement = [
      `select * from public.${table}`, newRow[table](A),
      `update public.${table} set created_at = now()`, `delete from public.${table}`,
    ];
    for (const statement of everyStatement) await assert.rejects(as(db, null, statement), DENIED, statement);

    const mine = (await as(db, A, `select user_id from public.${table}`)).rows;
    assert.deepEqual(mine, [{ user_id: A }]);
    assert.equal((await as(db, ADMIN, `select user_id from public.${table}`)).rows.length, 2);

    await assert.rejects(as(db, A, newRow[table](B)), DENIED);
    await assert.rejects(as(db, ADMIN, newRow[table](A)), DENIED);
    await assert.rejects(as(db, A, `update public.${table} set user_id = '${B}' where user_id = '${A}'`), DENIED);
    for (const outsider of [A, ADMIN]) {
      assert.equal((await as(db, outsider, `update public.${table} set created_at = now() where user_id = '${B}'`)).changed, 0);
      assert.equal((await as(db, outsider, `delete from public.${table} where user_id = '${B}'`)).changed, 0);
    }

    assert.equal((await as(db, A, `delete from public.${table}`)).changed, 1);
    assert.equal((await as(db, A, newRow[table](A))).changed, 1);
    assert.equal((await as(db, A, `update public.${table} set created_at = now()`)).changed, 1);
    assert.equal(await one(db, `select count(*)::int from public.${table}`), 2);
  });
}

test('a trip cannot use another driver\'s vehicle', async () => {
  const db = await lockedDb();
  const trip = (car: string) =>
    `insert into public.trips (user_id, vehicle_id, origin, destination) values ('${A}', '${car}', 'X', 'Y')`;
  await assert.rejects(as(db, A, trip(CAR_B)), DENIED);
  await assert.rejects(as(db, A, `update public.trips set vehicle_id = '${CAR_B}'`), DENIED);
  assert.equal((await as(db, A, trip(CAR_A))).changed, 1);
});

test('people can edit only safe parts of their own profile', async () => {
  const db = await lockedDb();
  assert.deepEqual((await as(db, A, 'select id from public.users')).rows, [{ id: A }]);
  assert.equal((await as(db, ADMIN, 'select id from public.users')).rows.length, 4);
  for (const statement of [
    'select * from public.users', "update public.users set name = 'x'", 'delete from public.users',
    `insert into public.users (id, name, email, user_type) values ('${NEW}', 'x', 'x@example.test', 'motorist')`,
  ]) await assert.rejects(as(db, null, statement), DENIED, statement);

  for (const change of ["role = 'admin'", "email = 'x@example.test'", `id = '${NEW}'`, 'created_at = now()']) {
    await assert.rejects(as(db, A, `update public.users set ${change} where id = '${A}'`), DENIED, change);
  }
  await assert.rejects(as(db, A, `update public.users set user_type = 'admin' where id = '${A}'`), DENIED);
  await assert.rejects(as(db, A, 'delete from public.users'), DENIED);
  await assert.rejects(
    as(db, A, `insert into public.users (id, name, email, user_type) values ('${NEW}', 'x', 'x@example.test', 'motorist')`),
    DENIED
  );
  for (const outsider of [A, ADMIN]) {
    assert.equal((await as(db, outsider, `update public.users set name = 'x' where id = '${B}'`)).changed, 0);
  }
  assert.equal((await as(db, A, `update public.users set name = 'New name', phone_number = '1', municipality = 'Loon',
    user_type = 'tricycle', terms_accepted_at = now(), privacy_accepted_at = now() where id = '${A}'`)).changed, 1);
  assert.equal((await as(db, ADMIN, `update public.users set terms_accepted_at = now() where id = '${ADMIN}'`)).changed, 1);
});

test('nobody can see or change the admin list through the app', async () => {
  const db = await lockedDb();
  for (const who of [null, A, ADMIN]) {
    for (const statement of [
      'select * from public.admin_members', `insert into public.admin_members (user_id) values ('${A}')`,
      'update public.admin_members set added_at = now()', 'delete from public.admin_members',
    ]) await assert.rejects(as(db, who, statement), DENIED, `${who}: ${statement}`);
  }
});

test('everyone can read stations and prices, but only admins can change them', async () => {
  const db = await lockedDb();
  const rows = {
    fuel_stations: "insert into public.fuel_stations (name, municipality, latitude, longitude) values ('N', 'Loon', 9, 123)",
    fuel_price_history: "insert into public.fuel_price_history (fuel_type, price_per_liter) values ('Diesel', 61)",
  };
  for (const [table, insert] of Object.entries(rows)) {
    for (const who of [null, A, ADMIN]) {
      assert.ok((await as(db, who, `select * from public.${table}`)).rows.length > 0, `${who} reads ${table}`);
    }
    const update = `update public.${table} set municipality = 'Loon'`;
    for (const statement of [insert, update, `delete from public.${table}`]) {
      await assert.rejects(as(db, null, statement), DENIED, statement);
    }
    await assert.rejects(as(db, A, insert), DENIED);
    assert.equal((await as(db, A, update)).changed, 0);
    assert.equal((await as(db, A, `delete from public.${table}`)).changed, 0);
    assert.equal((await as(db, ADMIN, insert)).changed, 1);
    assert.ok((await as(db, ADMIN, update)).changed > 1);
    assert.ok((await as(db, ADMIN, `delete from public.${table}`)).changed > 1);
  }
});

test('a new account gets a normal profile and vehicle, whatever role it asks for', async () => {
  const db = await lockedDb();
  await addAuthUser(db, NEW, 'New@Example.test', false, {
    name: ' New Driver ', role: 'admin', user_type: 'admin', municipality: 'Loon',
    vehicle: { vehicle_type: 'motorcycle', brand: 'Honda', model: 'Click', version: 'V2', fuel_type: 'Gasoline', fuel_efficiency_km_per_l: 45 },
  });
  const profile = (await db.query('select name, email, role, user_type, municipality from public.users where id = $1', [NEW])).rows[0];
  assert.deepEqual(profile, {
    name: 'New Driver', email: 'new@example.test', role: 'user', user_type: 'motorist', municipality: 'Loon',
  });
  assert.deepEqual(
    (await db.query('select brand, version, is_default from public.vehicles where user_id = $1', [NEW])).rows,
    [{ brand: 'Honda', version: 'V2', is_default: true }]
  );
  assert.equal((await as(db, NEW, 'select public.is_admin() as ok')).rows[0].ok, false);
});

test('bad vehicle details do not block a new account', async () => {
  const db = await lockedDb();
  await addAuthUser(db, NEW, 'new@example.test', false, { name: 'N', vehicle: { vehicle_type: 'spaceship', brand: 'X', model: 'Y' } });
  assert.equal(await one(db, `select count(*)::int from public.users where id = '${NEW}'`), 1);
  assert.equal(await one(db, `select count(*)::int from public.vehicles where user_id = '${NEW}'`), 0);
});

test('a stranger cannot sign up with an existing driver\'s email, in any letter case', async () => {
  const db = await legacyDb();
  await prepare(db);
  await assert.rejects(addAuthUser(db, NEW, 'a@EXAMPLE.test'), /already/);
  assert.equal(await one(db, 'select count(*)::int from auth.users'), 0);
});

test('copying an account keeps its profile, and later email changes reach the profile', async () => {
  const db = await readyToLock();
  assert.equal(await one(db, `select name from public.users where id = '${A}'`), 'Driver A');
  await lock(db);
  await db.query("update auth.users set email = 'Real@Example.test' where id = $1", [A]);
  assert.equal(await one(db, `select email from public.users where id = '${A}'`), 'real@example.test');
});

test('the owner can add only a confirmed account as admin', async () => {
  const db = await lockedDb();
  const addAdmin = async (email: string) =>
    db.exec((await file('admin/add_admin.sql')).replace('PUT-ADMIN-EMAIL-HERE', email));
  await assert.rejects(addAdmin('a@example.test'), /no confirmed account/);
  await db.query('update auth.users set email_confirmed_at = now() where id = $1', [A]);
  await addAdmin('A@example.test');
  assert.equal((await as(db, A, 'select public.is_admin() as ok')).rows[0].ok, true);
  assert.equal(await one(db, `select role || user_type from public.users where id = '${A}'`), 'adminadmin');
});

test('undo works before the lock and keeps every record', async () => {
  const db = await readyToLock();
  await undoPrepare(db);
  for (const table of OWNED) assert.equal(await one(db, `select count(*)::int from public.${table}`), 2, table);
  assert.equal(await one(db, "select count(*)::int from pg_trigger where tgname like 'byahe_%'"), 0);
  assert.equal(await one(db, "select to_regclass('public.admin_members')::text"), null);
  assert.equal(await one(db, `select password from public.users where id = '${B}'`), 'old-b');
  await prepare(db); // It can be started again.
});

test('undo refuses to run after the lock', async () => {
  const db = await lockedDb();
  await assert.rejects(undoPrepare(db), /already locked/);
  await db.exec('rollback');
  assert.equal((await as(db, ADMIN, 'select public.is_admin() as ok')).rows[0].ok, true);
});

for (const stage of ['before', 'after'] as const) {
  test(`a backup made ${stage} the first update has no passwords and restores every record`, async () => {
    const db = await legacyDb();
    // Anyone can edit the live tables, so a name could try to run SQL during a restore.
    await db.query('update public.users set name = $1 where id = $2', [`Niño '); $$ drop table public.users; -- "`, A]);
    if (stage === 'after') {
      await prepare(db);
      await db.query("update public.trips set vehicle_name = 'Test A'");
    }
    const backup = String(await one(db, await file('backup/export.sql')));
    assert.match(backup, /^[A-Za-z0-9+/]+={0,2}$/);
    assert.doesNotMatch(Buffer.from(backup, 'base64').toString(), /password|old-a|old-b|old-admin/);

    assert.deepEqual(await checkBackup(`backup\r\n${backup}\r\n`), {
      users: 3, vehicles: 2, fuel_stations: 14, fuel_price_history: 4, fuel_purchases: 2, allowances: 2, trips: 2,
    });
  });
}

test('the backup check rejects damaged, incomplete and unexpected backups', async () => {
  const backup = String(await one(await legacyDb(), await file('backup/export.sql')));
  const changed = (edit: (data: Record<string, Record<string, unknown>[]>) => void) => {
    const data = JSON.parse(Buffer.from(backup, 'base64').toString());
    edit(data);
    return Buffer.from(JSON.stringify(data)).toString('base64');
  };
  await assert.rejects(checkBackup('backup\r\n'), /one backup/);
  await assert.rejects(checkBackup(backup.slice(0, -100)));
  await assert.rejects(checkBackup(changed(data => { delete data.trips; })), /trips/);
  await assert.rejects(checkBackup(changed(data => { data.users[0].password = 'x'; })), /password/);
  await assert.rejects(checkBackup(changed(data => { data.trips[0].unknown_field = 'x'; })), /trips/);
});

test('restore refuses to run where there are already users, such as the live project', async () => {
  const db = await legacyDb();
  const backup = String(await one(db, await file('backup/export.sql')));
  const restore = (await file('backup/restore.sql')).replace('PASTE-BACKUP-HERE', backup);
  await assert.rejects(db.exec(restore), /already has users/);
  await db.exec('rollback');
  assert.equal(await one(db, 'select count(*)::int from public.users'), 3);
});

test('the pre-move check runs without changing anything or returning personal details', async () => {
  const db = await legacyDb();
  await db.exec(`
    create function public.owner_function() returns event_trigger language plpgsql security definer as $$ begin end $$;
    create event trigger test_event_trigger on ddl_command_end execute function public.owner_function();
    begin read only;
  `);
  const results = await db.exec(await file('checks/01_before_you_start.sql'));
  await db.exec('rollback');
  const output = JSON.stringify(results.map(r => r.rows));
  assert.ok(output.includes('Old open users'), 'lists the live policies');
  for (const detail of ['CREATE OR REPLACE FUNCTION public.owner_function', 'test_event_trigger', 'FOREIGN KEY', 'required']) {
    assert.ok(output.includes(detail), detail);
  }
  assert.doesNotMatch(output, /example\.test|Driver A|old-a|admin@gmail\.com/);
});
