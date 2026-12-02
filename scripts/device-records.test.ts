// Run: npm test. Made-up records in memory only.
import assert from 'node:assert/strict';
import test from 'node:test';
import {
  answerClaim, applySync, claimDeviceRecords, findUnclaimed, loadRecords, removeSavedAccounts,
  saveRecords, syncRecords, toDbRow, type DeviceRecords, type SyncApi,
} from '../src/lib/deviceRecords.ts';

const A = '11111111-1111-4111-8111-111111111111';
const B = '22222222-2222-4222-8222-222222222222';
const CAR = 'aaaaaaaa-0000-4000-8000-000000000001';
const TRIP = 'bbbbbbbb-0000-4000-8000-000000000001';
const NEW_ID = 'cccccccc-0000-4000-8000-000000000001';

function memory(values: Record<string, unknown> = {}) {
  const data = new Map(Object.entries(values).map(([k, v]) => [k, JSON.stringify(v)]));
  return {
    data,
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => void data.set(key, value),
    removeItem: (key: string) => void data.delete(key),
  };
}

const row = (id: string, user_id: string, extra: object = {}) => ({ id, user_id, ...extra }) as never;
const records = (change: Partial<DeviceRecords> = {}): DeviceRecords => ({
  vehicles: [], trips: [], fuel_purchases: [], allowances: [], pending: [], moved: [], ...change,
});
const ids = (rows: { id: string }[]) => rows.map(r => r.id);

test('removes every saved password and account, remembering only who used the device last', () => {
  const store = memory({
    byahe_users: [
      { id: A, name: 'Driver A', email: 'a@example.test', password: 'secret-a' },
      { id: B, name: 'Driver B', email: 'b@example.test', password: 'secret-b' },
    ],
    byahe_auth_user_id: A,
    byahe_active_user_id: 'user-motorist-1',
    byahe_trips: [row(TRIP, A)],
  });
  removeSavedAccounts(store);
  removeSavedAccounts(store);
  const saved = [...store.data.values()].join();
  assert.doesNotMatch(saved, /secret|Driver B|b@example/);
  assert.deepEqual([...store.data.keys()].sort(), ['byahe_previous_users', 'byahe_trips']);
});

test('passwords are removed even when the saved list is damaged or storage is full', () => {
  const store = memory({ byahe_auth_user_id: A });
  store.data.set('byahe_users', '[{"password":"secret"');
  store.setItem = () => { throw new Error('full'); };
  removeSavedAccounts(store);
  assert.equal(store.data.has('byahe_users'), false);
});

test('moves only the signed-in person\'s old records, once, and keeps the originals', () => {
  const store = memory({
    byahe_vehicles: [row(CAR, A), row('veh-1', A)],
    byahe_trips: [row(TRIP, A), row('trip-1', A), row('dddddddd-0000-4000-8000-000000000001', B)],
    byahe_fuel_purchases: [row('fp-log-1', A)],
    byahe_allowances: [{ ...(row('allow-9', A) as object), amount: 5 }],
  });
  const before = new Map(store.data);
  claimDeviceRecords(store, { id: A, email: 'a@example.test' }, () => NEW_ID);

  let mine = loadRecords(store, A);
  assert.deepEqual([ids(mine.vehicles), ids(mine.trips), mine.fuel_purchases], [[CAR], [TRIP], []]);
  assert.deepEqual([...mine.pending].sort(), [CAR, TRIP, NEW_ID], 'the budget uploads too, with a new ID');
  assert.deepEqual(mine.allowances.map(a => [a.id, a.amount]), [[NEW_ID, 5]]);
  for (const [key, value] of before) assert.equal(store.data.get(key), value, `${key} unchanged`);

  saveRecords(store, A, { ...mine, trips: [], pending: [] }); // deleted later
  claimDeviceRecords(store, { id: A, email: 'a@example.test' }, () => NEW_ID);
  mine = loadRecords(store, A);
  assert.deepEqual(mine.trips, [], 'a deleted record does not keep coming back');
});

test('old IDs are replaced, and trips still point to their vehicle', () => {
  const store = memory({
    byahe_vehicles: [row('veh-1699999999999', A)],
    byahe_trips: [row(TRIP, A, { vehicle_id: 'veh-1699999999999' })],
  });
  claimDeviceRecords(store, { id: A, email: 'a@example.test' }, () => NEW_ID);
  const mine = loadRecords(store, A);
  assert.equal(mine.vehicles[0].id, NEW_ID);
  assert.equal(mine.trips[0].vehicle_id, NEW_ID);
});

test('nothing is marked as moved if saving fails', () => {
  const store = memory({ byahe_trips: [row(TRIP, A)] });
  const realSet = store.setItem;
  store.setItem = () => { throw new Error('full'); };
  assert.throws(() => claimDeviceRecords(store, { id: A, email: 'a@example.test' }, () => NEW_ID), /full/);
  store.setItem = realSet;
  claimDeviceRecords(store, { id: A, email: 'a@example.test' }, () => NEW_ID);
  assert.deepEqual(ids(loadRecords(store, A).trips), [TRIP]);
});

test('a different old account is matched by verified email, but never by name or blank email', () => {
  const previous = (email: string) => memory({
    byahe_previous_users: [{ id: B, name: 'Same Name', email }],
    byahe_trips: [row(TRIP, B)],
  });
  const matched = previous('A@Example.test');
  claimDeviceRecords(matched, { id: A, email: 'a@example.test' }, () => NEW_ID);
  assert.deepEqual(loadRecords(matched, A).trips.map(t => [t.id, t.user_id]), [[TRIP, A]]);

  const blank = previous('');
  claimDeviceRecords(blank, { id: A, email: '' }, () => NEW_ID);
  assert.deepEqual(loadRecords(blank, A).trips, []);
});

test('unmatched records are offered, and only a yes moves them', () => {
  const start = () => memory({
    byahe_previous_users: [{ id: B, name: 'Driver B', email: 'old@example.test' }],
    byahe_trips: [row(TRIP, B)],
  });
  const me = { id: A, email: 'a@example.test' };

  const yes = start();
  assert.deepEqual(findUnclaimed(yes, me), { id: B, name: 'Driver B', count: 1 });
  answerClaim(yes, me, B, true);
  claimDeviceRecords(yes, me, () => NEW_ID);
  assert.deepEqual(ids(loadRecords(yes, A).trips), [TRIP]);
  assert.equal(findUnclaimed(yes, me), null);
  assert.equal(findUnclaimed(yes, { id: NEW_ID, email: 'c@example.test' }), null, 'not offered to anyone else');

  const no = start();
  answerClaim(no, me, B, false);
  claimDeviceRecords(no, me, () => NEW_ID);
  assert.deepEqual(loadRecords(no, A).trips, []);
  assert.equal(findUnclaimed(no, me), null);
  assert.equal(no.data.get('byahe_trips'), start().data.get('byahe_trips'), 'kept');
});

test('a returning owner keeps their records from being offered to others', () => {
  const store = memory({
    byahe_previous_users: [{ id: B, name: 'Driver B', email: 'b@example.test' }],
    byahe_trips: [row(TRIP, B)],
  });
  claimDeviceRecords(store, { id: B, email: 'b@example.test' }, () => NEW_ID);
  assert.equal(findUnclaimed(store, { id: A, email: 'a@example.test' }), null);
});

test('each account\'s records are kept apart, and only its own rows are saved', () => {
  const store = memory();
  saveRecords(store, A, records({ trips: [row(TRIP, A), row(NEW_ID, B)] }));
  assert.deepEqual(ids(loadRecords(store, A).trips), [TRIP]);
  assert.deepEqual(loadRecords(store, B), records());
});

function server(existing: Partial<Record<string, { id: string; user_id?: string }[]>> = {}) {
  const tables: Record<string, { id: string; user_id?: string }[]> = { vehicles: [], trips: [], fuel_purchases: [], allowances: [], ...existing };
  const hidden = new Set<string>(); // IDs that belong to someone else
  const log: string[] = [];
  const api: SyncApi = {
    fetch: async table => [...tables[table]] as never,
    insert: async (table, dbRow) => {
      log.push(`${table}:${dbRow.id}`);
      if (hidden.has(dbRow.id as string)) return 'duplicate';
      tables[table].push(dbRow as never);
      return 'saved';
    },
    exists: async (table, id) => tables[table].some(r => r.id === id),
  };
  return { api, tables, hidden, log };
}

test('sync uploads missing records (vehicles first) and reports them as saved', async () => {
  const s = server();
  const result = await syncRecords(s.api, records({
    vehicles: [row(CAR, A)], trips: [row(TRIP, A, { vehicle_id: CAR })], pending: [TRIP, CAR],
  }), A, new Set());
  assert.deepEqual(s.log, [`vehicles:${CAR}`, `trips:${TRIP}`]);
  assert.equal((s.tables.trips[0] as { vehicle_id?: string }).vehicle_id, CAR);
  assert.deepEqual([...result.saved].sort(), [CAR, TRIP]);
  assert.deepEqual(ids(result.rows.trips), [TRIP]);
});

test('sync does not upload what the server already has, or what was never pending', async () => {
  const s = server({ trips: [{ id: TRIP, user_id: A }] });
  const result = await syncRecords(s.api, records({ trips: [row(TRIP, A), row(NEW_ID, A)], pending: [TRIP] }), A, new Set());
  assert.deepEqual(s.log, []);
  assert.deepEqual([...result.saved], [TRIP]);
});

test('sync never uploads another person\'s record', async () => {
  const s = server();
  await syncRecords(s.api, records({ trips: [row(TRIP, B)], pending: [TRIP] }), A, new Set());
  assert.deepEqual(s.log, []);
});

test('a failed upload stays pending; a record owned by someone else is reported', async () => {
  const failing = server();
  failing.api.insert = async () => 'failed';
  const local = records({ trips: [row(TRIP, A)], pending: [TRIP] });
  const failed = await syncRecords(failing.api, local, A, new Set());
  assert.deepEqual([[...failed.saved], [...failed.notMine]], [[], []]);

  const taken = server();
  taken.hidden.add(TRIP);
  const result = await syncRecords(taken.api, local, A, new Set());
  assert.deepEqual([[...result.saved], [...result.notMine]], [[], [TRIP]]);
});

test('a failed download stops the sync, so nothing on the device is replaced', async () => {
  const s = server();
  s.api.fetch = async () => { throw new Error('offline'); };
  await assert.rejects(syncRecords(s.api, records({ trips: [row(TRIP, A)] }), A, new Set()), /offline/);
});

const untouched = { edited: new Set<string>(), deleted: new Set<string>() };
const synced = (change: object) => ({
  rows: { vehicles: [], trips: [], fuel_purchases: [], allowances: [] }, saved: new Set<string>(), notMine: new Set<string>(), ...change,
}) as never;

test('applying a sync uses online rows but keeps records still waiting to upload', () => {
  const local = records({ trips: [row(TRIP, A), row(NEW_ID, A)], pending: [TRIP] });
  const next = applySync(local, untouched, synced({ rows: { vehicles: [row(CAR, A)], trips: [], fuel_purchases: [], allowances: [] } }));
  assert.deepEqual([ids(next.records.vehicles), ids(next.records.trips)], [[CAR], [TRIP]]);
  assert.deepEqual(next.records.pending, [TRIP]);
});

test('applying a sync clears confirmed records and hides ones owned by someone else', () => {
  const local = records({ trips: [row(TRIP, A), row(NEW_ID, A)], pending: [TRIP, NEW_ID] });
  const next = applySync(local, untouched, synced({
    rows: { vehicles: [], trips: [row(TRIP, A)], fuel_purchases: [], allowances: [] }, saved: new Set([TRIP]), notMine: new Set([NEW_ID]),
  }));
  assert.deepEqual([ids(next.records.trips), next.records.pending], [[TRIP], []]);
});

test('changes made during a slow upload are kept and sent again', () => {
  const before = records({ trips: [row(TRIP, A, { fare: 1 }), row(NEW_ID, A)], pending: [TRIP, NEW_ID] });
  const now = records({ trips: [row(CAR, A), row(TRIP, A, { fare: 2 })], pending: [CAR, TRIP] });
  const next = applySync(now, { edited: new Set([TRIP]), deleted: new Set([NEW_ID]) }, synced({
    rows: { vehicles: [], trips: [...before.trips], fuel_purchases: [], allowances: [] }, saved: new Set([TRIP, NEW_ID]),
  }));
  assert.deepEqual(next.records.trips.map(t => [t.id, t.fare]), [[CAR, undefined], [TRIP, 2]]);
  assert.deepEqual(next.records.pending, [CAR]);
  assert.deepEqual(next.edited, [{ table: 'trips', row: now.trips[1] }]);
  assert.deepEqual(next.deleted, [{ table: 'trips', id: NEW_ID }]);
});

test('a record missing from this tab is never treated as deleted or edited', () => {
  const next = applySync(records({ trips: [row(CAR, A, { fare: 1 })] }), untouched, synced({
    rows: { vehicles: [], trips: [row(TRIP, A), row(CAR, A, { fare: 9 })], fuel_purchases: [], allowances: [] },
  }));
  assert.deepEqual([next.deleted, next.edited], [[], []]);
  assert.deepEqual(next.records.trips.map(t => [t.id, t.fare]), [[TRIP, undefined], [CAR, 9]]);
});

test('a budget saved only on this device uploads like any other record', async () => {
  const s = server();
  const budget = row(NEW_ID, A, { amount: 1500, period: 'monthly', start_date: '2026-12-01', end_date: '2026-12-31', extra: 'x' });
  const result = await syncRecords(s.api, records({ allowances: [budget], pending: [NEW_ID] }), A, new Set());
  assert.deepEqual(s.log, [`allowances:${NEW_ID}`]);
  assert.deepEqual(s.tables.allowances, [toDbRow('allowances', budget)]);
  assert.equal('extra' in s.tables.allowances[0], false);
  assert.deepEqual([...result.saved], [NEW_ID]);
});

test('when the account already has a budget online, this device uses it and keeps its own copy out of view', async () => {
  const online = row(TRIP, A, { amount: 1500 });
  const s = server({ allowances: [online] });
  s.api.insert = async () => 'duplicate'; // The database allows one budget per account.
  const local = records({ allowances: [row(NEW_ID, A, { amount: 3000 })], pending: [NEW_ID] });
  const next = applySync(local, untouched, await syncRecords(s.api, local, A, new Set()));
  assert.deepEqual(next.records.allowances.map(a => [a.id, a.amount]), [[TRIP, 1500]]);
  assert.deepEqual(next.records.pending, []);
});

test('database rows contain only known fields, with unusable links removed', () => {
  assert.deepEqual(
    toDbRow('trips', { id: TRIP, vehicle_id: 'veh-default', vehicle_name: 'Car', role: 'admin', notes: undefined }),
    { id: TRIP, vehicle_id: null, vehicle_name: 'Car' }
  );
  const known = { vehicleIds: new Set([CAR]), stationIds: new Set<string>() };
  assert.equal(toDbRow('trips', { vehicle_id: CAR }, known).vehicle_id, CAR);
  assert.equal(toDbRow('trips', { vehicle_id: NEW_ID }, known).vehicle_id, null);
  assert.equal(toDbRow('fuel_purchases', { station_id: NEW_ID }, known).station_id, null);
  assert.deepEqual(toDbRow('vehicles', { plate_number: 'X' }), { plate_number: 'X' });
});
