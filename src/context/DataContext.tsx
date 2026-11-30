import React, { createContext, useContext, useState, useEffect, useMemo, useRef } from 'react';
import type {
  Allowance,
  FinancialSummary,
  FuelPriceRecord,
  FuelPurchase,
  FuelStation,
  Trip,
  UserProfile,
  Vehicle
} from '../types';
import { useAuth } from './AuthContext';
import {
  answerClaim,
  applySync,
  claimDeviceRecords,
  findUnclaimed,
  loadRecords,
  recordsKey,
  saveRecords,
  syncRecords,
  toDbRow,
  type DeviceRecords,
  type SyncApi,
  type SyncedTable,
} from '../lib/deviceRecords';
import { loadFromStorage, saveToStorage } from '../lib/storage';
import { INITIAL_FUEL_PRICES, INITIAL_FUEL_STATIONS } from '../lib/boholData';
import { syncFuelPriceFeed } from '../lib/fuelPriceSync';
import { fetchAllRows, getSupabaseClient, isSupabaseConfigured, generateUUID } from '../lib/supabase';

interface DataContextType {
  vehicles: Vehicle[];
  userVehicles: Vehicle[];
  defaultVehicle: Vehicle | undefined;
  trips: Trip[];
  userTrips: Trip[];
  fuelPurchases: FuelPurchase[];
  userFuelPurchases: FuelPurchase[];
  allowances: Allowance[];
  userAllowance: Allowance | undefined;
  fuelStations: FuelStation[];
  fuelPrices: FuelPriceRecord[];
  financialSummary: FinancialSummary;
  isSyncing: boolean;
  supabaseConnected: boolean;
  /** Records saved only on this device so far. */
  pendingCount: number;
  syncError: string | null;
  /** Records an earlier account left on this device, waiting for a yes or no. */
  unclaimed: { name: string; count: number } | null;
  answerUnclaimed: (isMine: boolean) => void;

  addTrip: (tripData: Partial<Trip>) => Trip;
  deleteTrip: (id: string) => void;
  addVehicle: (vehicleData: Partial<Vehicle>) => Vehicle;
  updateVehicle: (id: string, updates: Partial<Vehicle>) => void;
  deleteVehicle: (id: string) => void;
  setDefaultVehicle: (id: string) => void;
  addFuelPurchase: (purchaseData: Partial<FuelPurchase>) => FuelPurchase;
  updateFuelPurchase: (id: string, updates: Partial<FuelPurchase>) => void;
  deleteFuelPurchase: (id: string) => void;
  updateAllowance: (amount: number, period?: 'daily' | 'weekly' | 'monthly') => void;

  addFuelStation: (station: Omit<FuelStation, 'id'>) => FuelStation;
  updateFuelStation: (id: string, updated: Partial<FuelStation>) => void;
  deleteFuelStation: (id: string) => void;
  addOrUpdateFuelPrice: (record: Omit<FuelPriceRecord, 'id' | 'date_recorded'>) => void;

  resetDataToDemo: () => void;
  syncWithSupabase: () => Promise<void>;
}

const DataContext = createContext<DataContextType | undefined>(undefined);

/** Everything needed to download and upload one person's records. */
function createSyncApi(client: NonNullable<ReturnType<typeof getSupabaseClient>>, userId: string, isAdmin: boolean): SyncApi {
  return {
    fetch: <T extends SyncedTable>(table: T) =>
      fetchAllRows((from, to) => {
        const query = client.from(table).select('*');
        // The database enforces this too; the filter also keeps it true before the database is locked.
        return (isAdmin ? query : query.eq('user_id', userId))
          .order('created_at', { ascending: table === 'vehicles' })
          .order('id')
          .range(from, to);
      }) as Promise<DeviceRecords[T]>,
    insert: async (table, row) => {
      const { error } = await client.from(table).insert(row);
      if (!error) return 'saved';
      if (error.code === '23505') return 'duplicate';
      console.warn(`Could not upload to ${table}:`, error.message);
      return 'failed';
    },
    exists: async (table, id) => {
      const { data, error } = await client.from(table).select('id').eq('id', id).maybeSingle();
      if (error) throw new Error(error.message);
      return Boolean(data);
    },
  };
}

function openRecords(user: UserProfile | null): DeviceRecords {
  if (!user) return loadRecords(localStorage, '');
  try {
    claimDeviceRecords(localStorage, user, generateUUID);
  } catch (error) {
    console.warn('Older records were not brought over yet. They are still on this device:', error);
  }
  return loadRecords(localStorage, user.id);
}

export const DataProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { currentUser } = useAuth();
  // Start fresh for each account and role, so one person's records never carry over to the next.
  const key = currentUser ? `${currentUser.id}:${currentUser.role}` : 'signed-out';
  return <AccountDataProvider key={key} currentUser={currentUser}>{children}</AccountDataProvider>;
};

const AccountDataProvider: React.FC<{ currentUser: UserProfile | null; children: React.ReactNode }> = ({
  currentUser,
  children,
}) => {
  const userId = currentUser?.id ?? '';
  const isAdmin = currentUser?.role === 'admin';

  const [records, setRecords] = useState<DeviceRecords>(() => openRecords(currentUser));
  const { vehicles, trips, allowances, fuel_purchases: fuelPurchases } = records;
  // The latest records, for code that runs after waiting for the network.
  const recordsRef = useRef(records);
  const [fuelStations, setFuelStations] = useState<FuelStation[]>(() => loadFromStorage('byahe_fuel_stations', INITIAL_FUEL_STATIONS));
  const [fuelPrices, setFuelPrices] = useState<FuelPriceRecord[]>(() => loadFromStorage('byahe_fuel_prices', INITIAL_FUEL_PRICES));
  const [isSyncing, setIsSyncing] = useState(false);
  const [supabaseConnected, setSupabaseConnected] = useState(false);
  const [syncError, setSyncError] = useState<string | null>(null);
  const [unclaimed, setUnclaimed] = useState(() =>
    currentUser && !isAdmin ? findUnclaimed(localStorage, currentUser) : null
  );

  const isActive = useRef(true);
  const syncState = useRef({ running: false, again: false });
  // What this person really changed and may not be online yet. Never guessed from missing rows.
  const touched = useRef({ edited: new Set<string>(), deleted: new Set<string>() });
  const stationIds = useRef(new Set<string>());

  useEffect(() => { saveToStorage('byahe_fuel_stations', fuelStations); }, [fuelStations]);
  useEffect(() => { saveToStorage('byahe_fuel_prices', fuelPrices); }, [fuelPrices]);

  const changeRecords = (update: (current: DeviceRecords) => DeviceRecords) => {
    recordsRef.current = update(recordsRef.current);
    setRecords(recordsRef.current);
    if (!userId) return;
    try {
      saveRecords(localStorage, userId, recordsRef.current);
    } catch (error) {
      console.error('Could not save records on this device:', error);
      setSyncError('This device could not save your records. Keep this page open and connect to the internet.');
    }
  };

  // Follow changes made in another tab. Admins also keep the other people's rows they downloaded.
  useEffect(() => {
    if (!userId) return;
    const onStorage = (e: StorageEvent) => {
      if (e.key !== recordsKey(userId) || !e.newValue) return;
      const stored = loadRecords(localStorage, userId);
      const current = recordsRef.current;
      const others = <T extends { user_id: string }>(rows: T[]) => rows.filter(row => row.user_id !== userId);
      recordsRef.current = {
        ...stored,
        vehicles: [...stored.vehicles, ...others(current.vehicles)],
        trips: [...stored.trips, ...others(current.trips)],
        fuel_purchases: [...stored.fuel_purchases, ...others(current.fuel_purchases)],
      };
      setRecords(recordsRef.current);
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, [userId]);

  // Keep provincial benchmark prices synced weekly with https://www.fuelprice.ph
  useEffect(() => {
    let active = true;
    syncFuelPriceFeed().then((feed) => {
      if (!active || !feed.isLiveSynced) return;
      const feedIso = `${feed.effectiveDateIso}T06:00:00Z`;
      setFuelPrices((prev) =>
        prev.map((record) => {
          const isAutoFeed =
            record.id.startsWith('bm-') ||
            record.recorded_by === 'fuelprice.ph Weekly Feed' ||
            record.recorded_by === 'FuelWatch PH Live Feed';
          if (!isAutoFeed) return record;

          let nextPrice = record.price_per_liter;
          if (record.fuel_type === 'Gasoline') nextPrice = feed.gasoline.price;
          else if (record.fuel_type === 'Diesel') nextPrice = feed.diesel.price;
          else if (record.fuel_type === 'Premium 95') nextPrice = feed.premium95.price;
          else if (record.fuel_type === 'Regular') nextPrice = Math.max(40, Math.round((feed.gasoline.price - 1.5) * 100) / 100);

          return {
            ...record,
            station_name: 'FuelPrice PH (www.fuelprice.ph)',
            price_per_liter: nextPrice,
            date_recorded: feedIso,
            recorded_by: 'fuelprice.ph Weekly Feed',
          };
        })
      );
    });
    return () => { active = false; };
  }, []);

  const sendUpdate = async (table: SyncedTable, id: string, changes: object) => {
    const client = getSupabaseClient();
    if (!client) return;
    const { vehicles: current, pending } = recordsRef.current;
    const vehicleIds = new Set(current.filter(v => v.user_id === userId && !pending.includes(v.id)).map(v => v.id));
    const { data, error } = await client
      .from(table)
      .update(toDbRow(table, changes, { vehicleIds, stationIds: stationIds.current }))
      .eq('id', id)
      .select('id');
    touched.current.edited.delete(id);
    if (!isActive.current) return;
    if (error || data.length === 0) {
      console.error(`Could not update ${table}:`, error?.message);
      setSyncError('Your last change was not saved online. Check your internet connection and try again.');
      return;
    }
    setSyncError(null);
    void syncWithSupabase();
  };

  const sendDelete = async (table: SyncedTable, id: string) => {
    const client = getSupabaseClient();
    if (!client) return;
    const { error } = await client.from(table).delete().eq('id', id);
    if (!error) return;
    touched.current.deleted.delete(id); // It is still online, so the next sync shows it again.
    console.error(`Could not delete from ${table}:`, error.message);
    if (isActive.current) setSyncError('That record was not deleted online. Check your internet connection and try again.');
  };

  const runSync = async () => {
    const client = getSupabaseClient();
    if (!client) {
      setSupabaseConnected(false);
      return;
    }

    const { data: stationsData, error: stErr } = await client.from('fuel_stations').select('*');
    if (!isActive.current) return;
    setSupabaseConnected(!stErr); // supabase-js returns network failures as errors instead of throwing
    if (stErr) return;
    stationIds.current = new Set(stationsData.map((station: FuelStation) => station.id));
    if (stationsData.length > 0) setFuelStations(stationsData);

    const { data: priceData, error: prErr } = await client.from('fuel_price_history').select('*');
    if (!isActive.current) return;
    if (!prErr && priceData && priceData.length > 0) setFuelPrices(priceData);

    if (!userId) return;
    const api = createSyncApi(client, userId, isAdmin);
    const result = await syncRecords(api, recordsRef.current, userId, stationIds.current);
    if (!isActive.current) return; // Someone else may be signed in now.
    const { records: next, edited, deleted } = applySync(recordsRef.current, touched.current, result);
    changeRecords(() => next);
    for (const { table, row } of edited) void sendUpdate(table, (row as { id: string }).id, row);
    for (const { table, id } of deleted) void sendDelete(table, id);
  };

  const syncWithSupabase = async () => {
    if (syncState.current.running) {
      syncState.current.again = true; // Run once more afterwards, to pick up whatever just changed.
      return;
    }
    syncState.current.running = true;
    setIsSyncing(true);
    try {
      do {
        syncState.current.again = false;
        await runSync();
      } while (syncState.current.again && isActive.current);
    } catch (err) {
      // Nothing on the device was replaced.
      setSupabaseConnected(false);
      console.warn('Sync failed, keeping the records on this device:', err);
    } finally {
      syncState.current.running = false;
      setIsSyncing(false);
    }
  };

  // Initial load, live updates, and another try when the connection returns
  useEffect(() => {
    isActive.current = true;
    if (!isSupabaseConfigured()) return;
    const sync = () => void syncWithSupabase();
    sync();
    window.addEventListener('online', sync);

    const client = getSupabaseClient();
    const channel = client
      ?.channel('public:db-realtime-sync')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'trips' }, sync)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'vehicles' }, sync)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'fuel_stations' }, sync)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'fuel_price_history' }, sync)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'fuel_purchases' }, sync)
      .subscribe();

    return () => {
      isActive.current = false;
      window.removeEventListener('online', sync);
      if (client && channel) void client.removeChannel(channel);
    };
  }, []);

  const answerUnclaimed = (isMine: boolean) => {
    if (!currentUser || !unclaimed) return;
    try {
      answerClaim(localStorage, currentUser, unclaimed.id, isMine);
      if (isMine) {
        claimDeviceRecords(localStorage, currentUser, generateUUID);
        changeRecords(() => loadRecords(localStorage, currentUser.id));
        void syncWithSupabase();
      }
      setUnclaimed(findUnclaimed(localStorage, currentUser));
    } catch (error) {
      console.error('Could not bring over older records:', error);
      setSyncError('The older records could not be added yet. They are still saved on this device.');
    }
  };

  const addRow = <T extends SyncedTable>(table: T, row: DeviceRecords[T][number]) => {
    changeRecords(current => ({
      ...current,
      [table]: table === 'vehicles' ? [...current[table], row] : [row, ...current[table]],
      pending: [...current.pending, row.id],
    }));
    void syncWithSupabase(); // Uploads it, and keeps it on the device until that works.
  };

  const isOwn = (table: SyncedTable, id: string) => {
    if (recordsRef.current[table].some(row => row.id === id && row.user_id === userId)) return true;
    alert('You can view this record, but only its owner can change it.');
    return false;
  };

  const editRow = (table: SyncedTable, id: string, changes: object) => {
    if (!isOwn(table, id)) return;
    touched.current.edited.add(id);
    changeRecords(current => ({
      ...current,
      [table]: current[table].map(row => (row.id === id ? { ...row, ...changes } : row)),
    }));
    // A record still waiting to upload is sent with its latest details.
    if (!recordsRef.current.pending.includes(id)) void sendUpdate(table, id, changes);
  };

  const deleteRow = (table: SyncedTable, id: string) => {
    if (!isOwn(table, id)) return;
    touched.current.deleted.add(id);
    changeRecords(current => ({
      ...current,
      [table]: (current[table] as { id: string }[]).filter(row => row.id !== id),
      pending: current.pending.filter(pendingId => pendingId !== id),
    }));
    void sendDelete(table, id);
  };

  const userVehicles = useMemo(() => {
    if (!currentUser) return [];
    if (currentUser.role === 'admin') return vehicles;
    return vehicles.filter(v => v.user_id === currentUser.id);
  }, [vehicles, currentUser]);

  const defaultVehicle = useMemo(() => {
    return userVehicles.find(v => v.is_default) || userVehicles[0];
  }, [userVehicles]);

  const userTrips = useMemo(() => {
    if (!currentUser) return [];
    if (currentUser.role === 'admin') return trips;
    return trips.filter(t => t.user_id === currentUser.id);
  }, [trips, currentUser]);

  const userFuelPurchases = useMemo(() => {
    if (!currentUser) return [];
    if (currentUser.role === 'admin') return fuelPurchases;
    return fuelPurchases.filter(f => f.user_id === currentUser.id);
  }, [fuelPurchases, currentUser]);

  const userAllowance = useMemo((): Allowance => {
    if (!currentUser) {
      return {
        id: 'allow-guest',
        user_id: 'guest',
        amount: 3000,
        period: 'monthly' as const,
        start_date: '2026-09-01',
        end_date: '2026-09-30',
      };
    }
    const found = allowances.find(a => a.user_id === currentUser.id);
    if (found) return found;

    return {
      id: `allow-${currentUser.id}`,
      user_id: currentUser.id,
      amount: 3000,
      period: 'monthly' as const,
      start_date: '2026-09-01',
      end_date: '2026-09-30',
    };
  }, [allowances, currentUser]);

  const financialSummary = useMemo<FinancialSummary>(() => {
    const todayStr = new Date().toISOString().split('T')[0];
    const tripsToday = userTrips.filter(t => t.date.startsWith(todayStr));

    const allowanceBudget = userAllowance.amount;
    const totalFuelPurchaseCost = userFuelPurchases.reduce((acc, f) => acc + (Number(f.total_cost) || 0), 0);
    const totalTripFuelCost = userTrips.reduce((acc, t) => acc + (Number(t.fuel_cost) || 0), 0);
    const allowanceUsed = Math.max(totalFuelPurchaseCost, totalTripFuelCost);
    const allowanceRemaining = Math.max(0, allowanceBudget - allowanceUsed);

    const todayFares = tripsToday.reduce((acc, t) => acc + (Number(t.fare) || 0), 0);
    const todayTripFuel = tripsToday.reduce((acc, t) => acc + (Number(t.fuel_cost) || 0), 0);
    const todayOtherExp = tripsToday.reduce((acc, t) => acc + (Number(t.other_expenses) || 0), 0);
    const habalNetEarnings = todayFares - (todayTripFuel + todayOtherExp);

    const triFares = tripsToday.reduce((acc, t) => acc + (Number(t.fare) || 0), 0);
    const triFuel = tripsToday.reduce((acc, t) => acc + (Number(t.fuel_cost) || 0), 0);
    const triBoundary = tripsToday.reduce((acc, t) => acc + (Number(t.boundary_cost) || 0), 0);
    const triOther = tripsToday.reduce((acc, t) => acc + (Number(t.other_expenses) || 0), 0);
    const triNetEarnings = triFares - (triFuel + triBoundary + triOther);

    const totalDistanceKm = userTrips.reduce((acc, t) => acc + (Number(t.distance_km) || 0), 0);
    const totalTripsCount = userTrips.length;

    return {
      allowanceBudget,
      allowanceUsed,
      allowanceRemaining,
      totalFares: todayFares,
      fuelExpenses: todayTripFuel,
      otherExpenses: todayOtherExp,
      netEarnings: habalNetEarnings,
      tricycleFares: triFares,
      tricycleFuel: triFuel,
      boundaryExpenses: triBoundary,
      tricycleOtherExpenses: triOther,
      tricycleNetEarnings: triNetEarnings,
      totalDistanceKm: Math.round(totalDistanceKm * 10) / 10,
      totalTripsCount,
    };
  }, [userTrips, userFuelPurchases, userAllowance]);

  const addTrip = (tripData: Partial<Trip>): Trip => {
    const newTrip: Trip = {
      id: generateUUID(),
      user_id: currentUser?.id || 'guest',
      vehicle_id: tripData.vehicle_id || defaultVehicle?.id || 'veh-default',
      vehicle_name: tripData.vehicle_name || (defaultVehicle ? `${defaultVehicle.brand} ${defaultVehicle.model}` : 'Vehicle'),
      date: tripData.date || new Date().toISOString(),
      origin: tripData.origin || 'Tagbilaran City',
      destination: tripData.destination || 'Panglao',
      origin_lat: tripData.origin_lat,
      origin_lng: tripData.origin_lng,
      destination_lat: tripData.destination_lat,
      destination_lng: tripData.destination_lng,
      distance_km: Number(tripData.distance_km) || 0,
      duration: tripData.duration || '20 min',
      purpose: tripData.purpose || 'Commute',
      passenger_count: Number(tripData.passenger_count) || 0,
      fare: Number(tripData.fare) || 0,
      fuel_cost: Number(tripData.fuel_cost) || 0,
      boundary_cost: Number(tripData.boundary_cost) || 0,
      other_expenses: Number(tripData.other_expenses) || 0,
      net_amount: Number(tripData.net_amount) || 0,
      notes: tripData.notes || '',
      created_at: new Date().toISOString(),
    };

    addRow('trips', newTrip);
    return newTrip;
  };

  const deleteTrip = (id: string) => deleteRow('trips', id);

  const addVehicle = (vehicleData: Partial<Vehicle>): Vehicle => {
    const newVeh: Vehicle = {
      id: generateUUID(),
      user_id: currentUser?.id || 'guest',
      vehicle_type: vehicleData.vehicle_type || 'motorcycle',
      brand: vehicleData.brand || 'Honda',
      model: vehicleData.model || 'Click 125',
      version: vehicleData.version || '',
      year: Number(vehicleData.year) || 2024,
      fuel_type: vehicleData.fuel_type || 'Gasoline',
      plate_number: vehicleData.plate_number || '',
      toda_body_number: vehicleData.toda_body_number || '',
      is_default: userVehicles.length === 0 || Boolean(vehicleData.is_default),
      odometer_km: Number(vehicleData.odometer_km) || 0,
      fuel_efficiency_km_per_l: Number(vehicleData.fuel_efficiency_km_per_l) || 40.0,
      created_at: new Date().toISOString(),
    };

    addRow('vehicles', newVeh);
    return newVeh;
  };

  const deleteVehicle = (id: string) => deleteRow('vehicles', id);

  const updateVehicle = (id: string, updates: Partial<Vehicle>) => editRow('vehicles', id, updates);

  const setDefaultVehicle = (id: string) => {
    for (const v of recordsRef.current.vehicles) {
      if (v.user_id === userId && v.is_default !== (v.id === id)) {
        editRow('vehicles', v.id, { is_default: v.id === id });
      }
    }
  };

  const addFuelPurchase = (purchaseData: Partial<FuelPurchase>): FuelPurchase => {
    const price = Number(purchaseData.price_per_liter) || 63.85;
    const liters = Number(purchaseData.liters) || 1;
    const total = Math.round(price * liters * 100) / 100;

    const newPurchase: FuelPurchase = {
      id: generateUUID(),
      user_id: currentUser?.id || 'guest',
      station_id: purchaseData.station_id,
      station_name: purchaseData.station_name || 'Petron Station',
      municipality: purchaseData.municipality || 'Tagbilaran City',
      fuel_type: purchaseData.fuel_type || 'Gasoline',
      price_per_liter: price,
      liters: liters,
      total_cost: total,
      odometer_km: purchaseData.odometer_km,
      notes: purchaseData.notes,
      date: purchaseData.date || new Date().toISOString(),
      created_at: new Date().toISOString(),
    };

    addRow('fuel_purchases', newPurchase);
    return newPurchase;
  };

  const updateFuelPurchase = (id: string, updates: Partial<FuelPurchase>) => {
    const purchase = recordsRef.current.fuel_purchases.find(p => p.id === id);
    if (!purchase) return;
    const price = Number(updates.price_per_liter ?? purchase.price_per_liter);
    const liters = Number(updates.liters ?? purchase.liters);
    const total = Number(updates.total_cost ?? Math.round(price * liters * 100) / 100);
    editRow('fuel_purchases', id, { ...updates, price_per_liter: price, liters, total_cost: total });
  };

  const deleteFuelPurchase = (id: string) => deleteRow('fuel_purchases', id);

  const updateAllowance = (amount: number, period: 'daily' | 'weekly' | 'monthly' = 'monthly') => {
    if (!currentUser) return;
    const existingIndex = allowances.findIndex(a => a.user_id === currentUser.id);
    const now = new Date();
    const startDate = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-01`;
    const endDate = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-30`;

    if (existingIndex >= 0) {
      changeRecords(current => ({
        ...current,
        allowances: current.allowances.map(a =>
          a.user_id === currentUser.id ? { ...a, amount, period, start_date: startDate, end_date: endDate } : a
        ),
      }));
    } else {
      const newAllow: Allowance = {
        id: `allow-${Date.now()}`,
        user_id: currentUser.id,
        amount,
        period,
        start_date: startDate,
        end_date: endDate,
      };
      changeRecords(current => ({ ...current, allowances: [...current.allowances, newAllow] }));
    }
  };

  const addFuelStation = (station: Omit<FuelStation, 'id'>): FuelStation => {
    const newStation: FuelStation = {
      ...station,
      id: `fs-${Date.now()}`,
    };
    setFuelStations(prev => [...prev, newStation]);
    const client = getSupabaseClient();
    if (client) {
      client.from('fuel_stations').insert([newStation]).then(({ error }) => {
        if (error) console.error(error);
      });
    }
    return newStation;
  };

  const updateFuelStation = (id: string, updated: Partial<FuelStation>) => {
    setFuelStations(prev => prev.map(s => (s.id === id ? { ...s, ...updated } : s)));
    const client = getSupabaseClient();
    if (client) {
      client.from('fuel_stations').update(updated).eq('id', id).then(({ error }) => {
        if (error) console.error(error);
      });
    }
  };

  const deleteFuelStation = (id: string) => {
    setFuelStations(prev => prev.filter(s => s.id !== id));
    const client = getSupabaseClient();
    if (client) {
      client.from('fuel_stations').delete().eq('id', id).then(({ error }) => {
        if (error) console.error(error);
      });
    }
  };

  const addOrUpdateFuelPrice = (record: Omit<FuelPriceRecord, 'id' | 'date_recorded'>) => {
    const newRec: FuelPriceRecord = {
      ...record,
      id: `fp-${Date.now()}`,
      date_recorded: new Date().toISOString(),
      recorded_by: currentUser?.id || 'admin',
    };
    setFuelPrices(prev => {
      const idx = prev.findIndex(p => p.fuel_type === record.fuel_type);
      if (idx >= 0) {
        const updated = [...prev];
        updated[idx] = {
          ...updated[idx],
          ...record,
          date_recorded: new Date().toISOString(),
          recorded_by: currentUser?.id || 'admin',
        };
        return updated;
      }
      return [newRec, ...prev];
    });
    const client = getSupabaseClient();
    if (client) {
      client.from('fuel_price_history').insert([newRec]).then(({ error }) => {
        if (error) console.error(error);
      });
    }
  };

  // Only resets stations and prices on this device. It never touches accounts or anyone's records.
  const resetDataToDemo = () => {
    setFuelStations(INITIAL_FUEL_STATIONS);
    setFuelPrices(INITIAL_FUEL_PRICES);
  };

  return (
    <DataContext.Provider
      value={{
        vehicles,
        userVehicles,
        defaultVehicle,
        trips,
        userTrips,
        fuelPurchases,
        userFuelPurchases,
        allowances,
        userAllowance,
        fuelStations,
        fuelPrices,
        financialSummary,
        isSyncing,
        supabaseConnected,
        pendingCount: records.pending.length,
        syncError,
        unclaimed,
        answerUnclaimed,
        addTrip,
        deleteTrip,
        addVehicle,
        updateVehicle,
        deleteVehicle,
        setDefaultVehicle,
        addFuelPurchase,
        updateFuelPurchase,
        deleteFuelPurchase,
        updateAllowance,
        addFuelStation,
        updateFuelStation,
        deleteFuelStation,
        addOrUpdateFuelPrice,
        resetDataToDemo,
        syncWithSupabase,
      }}
    >
      {children}
    </DataContext.Provider>
  );
};

export const useData = (): DataContextType => {
  const context = useContext(DataContext);
  if (!context) {
    throw new Error('useData must be used within a DataProvider');
  }
  return context;
};
