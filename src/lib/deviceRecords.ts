import type { Allowance, FuelPurchase, Trip, Vehicle } from '../types';

// Keeps each person's records apart on the device, and never drops one before it is safely online.
// The old app's shared lists (byahe_trips, byahe_vehicles, ...) are only ever read, never changed.

export interface DeviceRecords {
  vehicles: Vehicle[];
  trips: Trip[];
  fuel_purchases: FuelPurchase[];
  allowances: Allowance[]; // At most one per account online (a database rule).
  pending: string[]; // IDs not confirmed online yet
  moved: string[]; // Old records already brought over, so deleted ones do not return
}

export type SyncedTable = 'vehicles' | 'trips' | 'fuel_purchases' | 'allowances';
type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;
type DbRow = Record<string, unknown>;

interface Person {
  id: string;
  email: string;
}

interface PreviousUser extends Person {
  name: string;
  claimedBy?: string;
  declinedBy?: string[];
}

export interface SyncApi {
  /** Must throw if the download fails, so nothing on the device is replaced. */
  fetch<T extends SyncedTable>(table: T): Promise<DeviceRecords[T]>;
  insert(table: SyncedTable, row: DbRow): Promise<'saved' | 'duplicate' | 'failed'>;
  /** Whether this person can see a row with that ID. Must throw if it cannot tell. */
  exists(table: SyncedTable, id: string): Promise<boolean>;
}

const PREVIOUS_USERS = 'byahe_previous_users';
const LEGACY_KEYS = {
  vehicles: 'byahe_vehicles',
  trips: 'byahe_trips',
  fuel_purchases: 'byahe_fuel_purchases',
  allowances: 'byahe_allowances',
} as const;
type RecordTable = keyof typeof LEGACY_KEYS;

const SYNCED_TABLES: SyncedTable[] = ['vehicles', 'trips', 'fuel_purchases', 'allowances']; // Vehicles first: trips link to them.
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const DEMO_ID = /^(veh-[1-4]|fp-log-[1-4]|allow-1|trip-\d+)$/; // Samples shipped with old versions

const COLUMNS: Record<SyncedTable, string[]> = {
  vehicles: [
    'id', 'user_id', 'vehicle_type', 'brand', 'model', 'version', 'year', 'fuel_type', 'plate_number',
    'toda_body_number', 'is_default', 'odometer_km', 'fuel_efficiency_km_per_l', 'created_at',
  ],
  trips: [
    'id', 'user_id', 'vehicle_id', 'vehicle_name', 'date', 'origin', 'destination', 'origin_lat', 'origin_lng',
    'destination_lat', 'destination_lng', 'distance_km', 'duration', 'purpose', 'passenger_count', 'fare',
    'fuel_cost', 'boundary_cost', 'other_expenses', 'net_amount', 'notes', 'created_at',
  ],
  fuel_purchases: [
    'id', 'user_id', 'station_id', 'station_name', 'municipality', 'fuel_type', 'price_per_liter', 'liters',
    'total_cost', 'odometer_km', 'notes', 'date', 'created_at',
  ],
  allowances: ['id', 'user_id', 'amount', 'period', 'start_date', 'end_date', 'created_at'],
};

function read<T>(store: Store, key: string, fallback: T): T {
  try {
    return (JSON.parse(store.getItem(key) ?? 'null') as T | null) ?? fallback;
  } catch {
    return fallback;
  }
}

const readList = <T>(store: Store, key: string): T[] => {
  const value = read<unknown>(store, key, []);
  return Array.isArray(value) ? (value as T[]) : [];
};

const sameEmail = (a: string, b: string) => a !== '' && a.toLowerCase() === b.toLowerCase();
export const recordsKey = (userId: string) => `byahe_records:${userId}`;

const legacyRows = (store: Store, table: RecordTable, ownerIds: string[]) =>
  readList<{ id: string; user_id: string; vehicle_id?: string }>(store, LEGACY_KEYS[table]).filter(
    row => ownerIds.includes(row.user_id) && !DEMO_ID.test(row.id)
  );

/** Deletes the old app's saved accounts and passwords. Runs every start: an old open tab can save them again. */
export function removeSavedAccounts(store: Store) {
  const lastId = read<string | null>(store, 'byahe_auth_user_id', null);
  const last = readList<PreviousUser>(store, 'byahe_users').find(user => user.id === lastId);
  store.removeItem('byahe_users'); // First, so passwords go even if a later step fails.

  if (last) {
    const previous = readList<PreviousUser>(store, PREVIOUS_USERS);
    if (!previous.some(user => user.id === last.id)) {
      try {
        const remembered = { id: last.id, name: last.name ?? '', email: last.email ?? '' };
        store.setItem(PREVIOUS_USERS, JSON.stringify([...previous, remembered]));
      } catch (error) {
        console.warn('Could not remember who used this device last:', error);
      }
    }
  }
  store.removeItem('byahe_auth_user_id');
  store.removeItem('byahe_active_user_id');
}

export function loadRecords(store: Store, userId: string): DeviceRecords {
  const empty: DeviceRecords = { vehicles: [], trips: [], fuel_purchases: [], allowances: [], pending: [], moved: [] };
  return { ...empty, ...read<Partial<DeviceRecords>>(store, recordsKey(userId), {}) };
}

/** Saves only this person's rows (admins can see everyone's). Throws if the device cannot save. */
export function saveRecords(store: Store, userId: string, records: DeviceRecords) {
  const mine = <T extends { user_id: string }>(rows: T[]) => rows.filter(row => row.user_id === userId);
  store.setItem(
    recordsKey(userId),
    JSON.stringify({
      ...records,
      vehicles: mine(records.vehicles),
      trips: mine(records.trips),
      fuel_purchases: mine(records.fuel_purchases),
      allowances: mine(records.allowances),
    })
  );
}

/** Copies this person's records out of the old shared lists. Throws, marking nothing as moved, if saving fails. */
export function claimDeviceRecords(store: Store, user: Person, newId: () => string) {
  const previous = readList<PreviousUser>(store, PREVIOUS_USERS);
  const matches = previous.filter(p => !p.claimedBy && (p.id === user.id || sameEmail(p.email, user.email)));
  if (matches.length > 0) {
    for (const match of matches) match.claimedBy = user.id;
    store.setItem(PREVIOUS_USERS, JSON.stringify(previous));
  }
  const ownerIds = [user.id, ...previous.filter(p => p.claimedBy === user.id).map(p => p.id)];

  const records = loadRecords(store, user.id);
  const moved = new Set(records.moved);
  const pending = new Set(records.pending);
  const newVehicleIds = new Map<string, string>();

  const bringOver = (table: RecordTable) =>
    legacyRows(store, table, ownerIds)
      .filter(row => !moved.has(`${table}:${row.id}`))
      .map(row => {
        moved.add(`${table}:${row.id}`);
        const id = UUID.test(row.id) ? row.id : newId();
        if (table === 'vehicles') newVehicleIds.set(row.id, id);
        pending.add(id);
        const vehicle_id = row.vehicle_id && (newVehicleIds.get(row.vehicle_id) ?? row.vehicle_id);
        return { ...row, id, user_id: user.id, ...(vehicle_id ? { vehicle_id } : {}) };
      });

  const add = <T extends { id: string }>(current: T[], table: RecordTable): T[] => {
    const have = new Set(current.map(row => row.id));
    return [...current, ...(bringOver(table) as unknown as T[]).filter(row => !have.has(row.id))];
  };

  const next: DeviceRecords = {
    ...records,
    vehicles: add(records.vehicles, 'vehicles'),
    trips: add(records.trips, 'trips'),
    fuel_purchases: add(records.fuel_purchases, 'fuel_purchases'),
    allowances: add(records.allowances, 'allowances'),
  };
  if (moved.size > records.moved.length) {
    // One write, so records and their "moved" marks are saved together or not at all.
    saveRecords(store, user.id, { ...next, pending: [...pending], moved: [...moved] });
  }
}

/** Records left by someone who used this device before and could not be matched automatically. */
export function findUnclaimed(store: Store, user: Person) {
  for (const p of readList<PreviousUser>(store, PREVIOUS_USERS)) {
    if (p.claimedBy || p.id === user.id || p.declinedBy?.includes(user.id)) continue;
    const count = (Object.keys(LEGACY_KEYS) as RecordTable[])
      .reduce((total, table) => total + legacyRows(store, table, [p.id]).length, 0);
    if (count > 0) return { id: p.id, name: p.name, count };
  }
  return null;
}

/** Saves the person's answer. "No" keeps the old records where they are, out of view. */
export function answerClaim(store: Store, user: Person, previousId: string, isMine: boolean) {
  const previous = readList<PreviousUser>(store, PREVIOUS_USERS).map(p => {
    if (p.id !== previousId || p.claimedBy) return p;
    return isMine ? { ...p, claimedBy: user.id } : { ...p, declinedBy: [...(p.declinedBy ?? []), user.id] };
  });
  store.setItem(PREVIOUS_USERS, JSON.stringify(previous));
}

/** Keeps only real database fields, and drops links the database would reject. Works for partial updates too. */
export function toDbRow(
  table: SyncedTable,
  row: object,
  known?: { vehicleIds: Set<string>; stationIds: Set<string> }
): DbRow {
  const dbRow: DbRow = Object.fromEntries(
    Object.entries(row).filter(([column, value]) => COLUMNS[table].includes(column) && value !== undefined)
  );
  const checkLink = (column: string, knownIds?: Set<string>) => {
    if (!(column in dbRow)) return;
    const id = String(dbRow[column]);
    if (!UUID.test(id) || (knownIds && !knownIds.has(id))) dbRow[column] = null;
  };
  checkLink('vehicle_id', known?.vehicleIds);
  checkLink('station_id', known?.stationIds);
  return dbRow;
}

/**
 * Downloads everything this person can see, then uploads their pending records that are missing online.
 * Changes nothing on the device: the caller applies the result, keeping anything still pending.
 */
export async function syncRecords(api: SyncApi, local: DeviceRecords, userId: string, stationIds: Set<string>) {
  const rows = {
    vehicles: await api.fetch('vehicles'),
    trips: await api.fetch('trips'),
    fuel_purchases: await api.fetch('fuel_purchases'),
    allowances: await api.fetch('allowances'),
  };
  const pending = new Set(local.pending);
  const saved = new Set<string>();
  const notMine = new Set<string>();

  for (const table of SYNCED_TABLES) {
    const online = new Set(rows[table].map(row => row.id));
    const vehicleIds = new Set(rows.vehicles.filter(v => v.user_id === userId).map(v => v.id));

    for (const row of local[table]) {
      if (!pending.has(row.id) || row.user_id !== userId) continue;
      if (online.has(row.id)) {
        saved.add(row.id);
        continue;
      }
      const result = await api.insert(table, toDbRow(table, row, { vehicleIds, stationIds }));
      if (result === 'saved') {
        saved.add(row.id);
        (rows[table] as object[]).unshift(row);
      } else if (result === 'duplicate' && !(await api.exists(table, row.id))) {
        notMine.add(row.id);
      }
    }
  }
  return { rows, saved, notMine };
}

/**
 * Combines a finished sync with what is on the device now. `touched` lists what the person really
 * edited or deleted while it ran; those changes are kept and returned so they can be sent again.
 * Never work them out from missing or different rows: another tab with older data would delete real records.
 */
export function applySync(
  current: DeviceRecords,
  touched: { edited: Set<string>; deleted: Set<string> },
  { rows, saved, notMine }: Awaited<ReturnType<typeof syncRecords>>
) {
  const pending = new Set(current.pending.filter(id => !saved.has(id) && !notMine.has(id)));
  const edited: { table: SyncedTable; row: object }[] = [];
  const deleted: { table: SyncedTable; id: string }[] = [];

  const combine = <T extends { id: string }>(table: SyncedTable, online: T[], now: T[]): T[] => {
    const nowById = new Map(now.map(row => [row.id, row]));
    const onlineIds = new Set(online.map(row => row.id));
    const result = now.filter(row => pending.has(row.id) && !onlineIds.has(row.id));

    for (const row of online) {
      const latest = nowById.get(row.id);
      if (touched.deleted.has(row.id)) {
        deleted.push({ table, id: row.id });
      } else if (latest && touched.edited.has(row.id)) {
        edited.push({ table, row: latest });
        result.push(latest);
      } else {
        result.push(row);
      }
    }
    return result;
  };

  const records: DeviceRecords = {
    ...current,
    vehicles: combine('vehicles', rows.vehicles, current.vehicles),
    trips: combine('trips', rows.trips, current.trips),
    fuel_purchases: combine('fuel_purchases', rows.fuel_purchases, current.fuel_purchases),
    // A second budget for the same account is refused online, so the online one is shown instead.
    allowances: combine('allowances', rows.allowances, current.allowances),
    pending: [...pending],
  };
  return { records, edited, deleted };
}
