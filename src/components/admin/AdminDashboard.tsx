import React, { useState, useMemo } from 'react';
import {
  Users,
  Fuel,
  Plus,
  RefreshCw,
  Database,
  MapPin,
  ExternalLink,
  Sparkles,
  Search,
  Check,
  ArrowUpRight,
  Globe,
  AlertTriangle,
  X,
} from 'lucide-react';
import { PageHeader } from '../common/PageHeader';
import { useAuth } from '../../context/AuthContext';
import { useData } from '../../context/DataContext';
import type { FuelPriceRecord, FuelType } from '../../types';
import { PriceComparisonView } from '../fuel/PriceComparisonView';
import { syncFuelPriceFeed } from '../../lib/fuelPriceSync';
import { SEED_FUEL_PURCHASES, SEED_USERS } from '../../lib/storage';

const FEED_NAME = 'FuelPrice PH (www.fuelprice.ph)';
const REGULAR_ESTIMATE = 'Estimate: gasoline minus ₱1.50';

// Built into the app, not registered by anyone. The built-in admin account is a real sign-in.
const SAMPLE_USER_IDS = new Set(SEED_USERS.filter(u => u.role !== 'admin').map(u => u.id));
const SAMPLE_RECEIPT_IDS = new Set(SEED_FUEL_PURCHASES.map(f => f.id));

const priceText = (record?: FuelPriceRecord) => (record ? `₱${record.price_per_liter.toFixed(2)}` : 'No price');

const priceSource = (record?: FuelPriceRecord) => {
  if (!record) return 'Not set';
  // The weekly feed has no Regular price; DataContext works it out from gasoline.
  if (record.fuel_type === 'Regular' && record.station_name === FEED_NAME) return REGULAR_ESTIMATE;
  return record.station_name || 'Unknown source';
};

const priceDate = (record?: FuelPriceRecord) =>
  record ? new Date(record.date_recorded).toLocaleDateString('en-PH', { year: 'numeric', month: 'short', day: 'numeric' }) : '-';

interface Props {
  onNavigate?: (tab: string) => void;
}

export const AdminDashboard: React.FC<Props> = ({ onNavigate }) => {
  const { allUsers, currentUser } = useAuth();
  const {
    fuelPrices,
    trips,
    fuelPurchases,
    addOrUpdateFuelPrice,
    resetDataToDemo,
    supabaseConnected,
    fuelStations,
    isSyncing,
    syncWithSupabase,
  } = useData();

  const [activeAdminTab, setActiveAdminTab] = useState<'users' | 'fuelwatch' | 'prices' | 'system'>('users');
  const [userSearchTerm, setUserSearchTerm] = useState('');
  const [roleFilter, setRoleFilter] = useState<'all' | 'motorist' | 'habal_habal' | 'tricycle' | 'admin'>('all');

  // Fuel Price Benchmark State
  const [isPriceModalOpen, setIsPriceModalOpen] = useState(false);
  const [priceFuelType, setPriceFuelType] = useState<FuelType>('Gasoline');
  const [priceValue, setPriceValue] = useState<number | ''>('');
  const [calibrateFeedback, setCalibrateFeedback] = useState<string | null>(null);

  // Filtered users calculation
  const filteredUsers = useMemo(() => {
    return allUsers.filter(u => {
      const matchesRole = roleFilter === 'all' || u.user_type === roleFilter;
      const term = userSearchTerm.toLowerCase().trim();
      const matchesSearch =
        !term ||
        u.name.toLowerCase().includes(term) ||
        u.email.toLowerCase().includes(term) ||
        u.municipality.toLowerCase().includes(term) ||
        u.user_type.toLowerCase().includes(term);
      return matchesRole && matchesSearch;
    });
  }, [allUsers, roleFilter, userSearchTerm]);

  const motoristCount = allUsers.filter(u => u.user_type === 'motorist').length;
  const habalCount = allUsers.filter(u => u.user_type === 'habal_habal').length;
  const tricycleCount = allUsers.filter(u => u.user_type === 'tricycle').length;
  const adminCount = allUsers.filter(u => u.user_type === 'admin').length;

  const sampleCount = allUsers.filter(u => SAMPLE_USER_IDS.has(u.id)).length;
  const priceFor = (fuel: FuelType) => fuelPrices.find(p => p.fuel_type === fuel);

  const handleOpenUpdateModal = (fuel: FuelType) => {
    setPriceFuelType(fuel);
    setPriceValue(priceFor(fuel)?.price_per_liter ?? '');
    setIsPriceModalOpen(true);
  };

  const handleAutoCalibrateAllFromFuelWatch = async () => {
    const feed = await syncFuelPriceFeed(true);
    if (!feed.isLiveSynced) {
      setCalibrateFeedback("Couldn't get prices from fuelprice.ph. No prices were changed.");
      setTimeout(() => setCalibrateFeedback(null), 4000);
      return;
    }
    const prices: { fuel_type: FuelType; price_per_liter: number; source?: string }[] = [
      { fuel_type: 'Gasoline', price_per_liter: feed.gasoline.price },
      { fuel_type: 'Diesel', price_per_liter: feed.diesel.price },
      { fuel_type: 'Premium 95', price_per_liter: feed.premium95.price },
      { fuel_type: 'Regular', price_per_liter: Math.max(40, Math.round((feed.gasoline.price - 1.5) * 100) / 100), source: REGULAR_ESTIMATE },
    ];

    prices.forEach(d => {
      addOrUpdateFuelPrice({
        municipality: 'Province of Bohol',
        station_name: d.source ?? FEED_NAME,
        fuel_type: d.fuel_type,
        price_per_liter: d.price_per_liter,
      });
    });

    setCalibrateFeedback(
      `Prices updated from fuelprice.ph, effective ${feed.effectiveDateDisplay}. Regular is estimated from gasoline.`
    );
    setTimeout(() => setCalibrateFeedback(null), 4000);
  };

  const handleQuickAdjust = (fuel: FuelType, delta: number) => {
    const existing = priceFor(fuel);
    if (!existing) return;
    const newPrice = Math.round((existing.price_per_liter + delta) * 100) / 100;
    addOrUpdateFuelPrice({
      municipality: 'Province of Bohol',
      station_name: 'Set by an admin',
      fuel_type: fuel,
      price_per_liter: newPrice,
    });
    setCalibrateFeedback(`Changed ${fuel} to ₱${newPrice.toFixed(2)}/L`);
    setTimeout(() => setCalibrateFeedback(null), 3000);
  };

  const handleUpdatePrice = (e: React.FormEvent) => {
    e.preventDefault();
    addOrUpdateFuelPrice({
      municipality: 'Province of Bohol',
      station_name: 'Set by an admin',
      fuel_type: priceFuelType,
      price_per_liter: Number(priceValue),
    });
    setIsPriceModalOpen(false);
    setCalibrateFeedback(`Changed ${priceFuelType} to ₱${Number(priceValue).toFixed(2)}/L`);
    setTimeout(() => setCalibrateFeedback(null), 3000);
  };

  return (
    <div className="space-y-4 pb-20 md:pb-6">
      <PageHeader title="Admin console" subtitle="Accounts, fuel prices and system status">
        <button type="button" onClick={syncWithSupabase} disabled={isSyncing} className="btn btn-secondary">
          <RefreshCw className={`size-4 ${isSyncing ? 'animate-spin' : ''}`} /> {isSyncing ? 'Syncing' : 'Sync data'}
        </button>
      </PageHeader>

      <dl className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        {[
          ['Accounts', String(allUsers.length), `${motoristCount} motorists, ${habalCount + tricycleCount} drivers${sampleCount ? `. Includes ${sampleCount} sample ${sampleCount === 1 ? 'account' : 'accounts'}` : ''}`],
          ['Trips recorded', String(trips.length), 'All users'],
          ['Gasoline', priceText(priceFor('Gasoline')), `Per liter. ${priceSource(priceFor('Gasoline'))}, ${priceDate(priceFor('Gasoline'))}`],
          ['Database', supabaseConnected ? 'Connected' : isSyncing ? 'Checking' : 'Offline', supabaseConnected ? 'Supabase' : 'Saving on this device only'],
        ].map(([label, value, note]) => (
          <div key={label} className="glass-panel rounded-2xl p-4">
            <dt className="text-sm text-muted">{label}</dt>
            <dd className="mt-1 font-sign text-2xl font-extrabold text-ink dark:text-white">{value}</dd>
            <dd className="text-sm text-muted">{note}</dd>
          </div>
        ))}
      </dl>

      {/* 2. Structured Admin Tab Navigation */}
      <div className="segmented grid-flow-row grid-cols-2 sm:grid-cols-4">
        <button
          onClick={() => setActiveAdminTab('users')}
          aria-pressed={activeAdminTab === 'users'}
        >
          <Users className="w-4 h-4" />
          <span>Users ({allUsers.length})</span>
        </button>

        <button
          onClick={() => setActiveAdminTab('fuelwatch')}
          aria-pressed={activeAdminTab === 'fuelwatch'}
        >
          <Globe className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
          <span>Pump prices</span>
        </button>

        <button
          onClick={() => setActiveAdminTab('prices')}
          aria-pressed={activeAdminTab === 'prices'}
        >
          <Fuel className="w-4 h-4 text-amber-600 dark:text-amber-400" />
          <span>App prices</span>
        </button>

        <button
          onClick={() => setActiveAdminTab('system')}
          aria-pressed={activeAdminTab === 'system'}
        >
          <Database className="w-4 h-4 text-blue-600 dark:text-blue-400" />
          <span>System Health</span>
        </button>
      </div>

      {/* ------------------------------------------------------------- */}
      {/* TAB 1: USERS DIRECTORY (ENHANCED HIERARCHY & SEARCH/FILTER)    */}
      {/* ------------------------------------------------------------- */}
      {activeAdminTab === 'users' && (
        <div className="glass-panel rounded-2xl p-5 sm:p-6 space-y-4 ">
          {/* Header & Subtitle */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-slate-200/60 dark:border-slate-800/80">
            <div>
              <h2 className="text-xl font-bold text-slate-900 dark:text-white flex items-center space-x-2">
                <Users className="w-5 h-5 text-blue-600 dark:text-blue-400" />
                <span>Registered Bohol Motorists & Drivers</span>
              </h2>
              <p className="text-xs text-muted mt-0.5">
                Roles and towns are what each person entered. The app doesn't verify them.
              </p>
            </div>
            <div className="flex items-center space-x-2 shrink-0">
              <span className="px-3 py-1 rounded-full text-xs font-bold bg-blue-500/15 text-blue-800 dark:text-blue-300 border border-blue-500/30">
                {filteredUsers.length} of {allUsers.length} Accounts
              </span>
            </div>
          </div>

          {/* Quick Category Filter Chips */}
          <div className="flex flex-wrap items-center gap-1.5 text-xs font-bold">
            <button
              onClick={() => setRoleFilter('all')}
              className="chip" aria-pressed={roleFilter === 'all'}
            >
              All ({allUsers.length})
            </button>
            <button
              onClick={() => setRoleFilter('motorist')}
              className="chip" aria-pressed={roleFilter === 'motorist'}
            >
              Motorists ({motoristCount})
            </button>
            <button
              onClick={() => setRoleFilter('habal_habal')}
              className="chip" aria-pressed={roleFilter === 'habal_habal'}
            >
              Habal-Habal ({habalCount})
            </button>
            <button
              onClick={() => setRoleFilter('tricycle')}
              className="chip" aria-pressed={roleFilter === 'tricycle'}
            >
              Tricycles ({tricycleCount})
            </button>
            <button
              onClick={() => setRoleFilter('admin')}
              className="chip" aria-pressed={roleFilter === 'admin'}
            >
              Admins ({adminCount})
            </button>
          </div>

          {/* Search Input Bar */}
          <div className="relative">
            <Search className="w-4 h-4 text-muted absolute left-3.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={userSearchTerm}
              onChange={e => setUserSearchTerm(e.target.value)}
              placeholder="Search by driver name, email, or Bohol municipality..."
              className="glass-input w-full pl-10 pr-9 py-2.5 rounded-2xl text-xs text-slate-900 dark:text-slate-100 placeholder:text-slate-400"
            />
            {userSearchTerm && (
              <button
                onClick={() => setUserSearchTerm('')}
                className="absolute right-3 top-1/2 -translate-y-1/2 text-muted hover:text-slate-600 dark:hover:text-slate-200 cursor-pointer p-0.5"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          {/* Structured User Cards Grid */}
          {filteredUsers.length === 0 ? (
            <div className="text-center py-12 rounded-xl glass-panel-subtle border border-slate-200/50 dark:border-slate-800/60">
              <Users className="w-8 h-8 text-muted mx-auto mb-2" />
              <p className="text-xs font-bold text-slate-700 dark:text-slate-300">
                No users match "{userSearchTerm}"
              </p>
              <p className="text-xs text-muted mt-0.5">
                Try searching for another name, role, or Bohol town.
              </p>
              <button
                onClick={() => { setUserSearchTerm(''); setRoleFilter('all'); }}
                className="btn btn-secondary mt-3"
              >
                Reset Filter
              </button>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3 pt-1">
              {filteredUsers.map(u => (
                <div
                  key={u.id}
                  className="rounded-xl glass-panel-subtle p-4 border border-slate-200/70 dark:border-slate-800/80 hover:border-blue-500/40 transition-all flex flex-col justify-between space-y-3"
                >
                  <div className="flex items-start justify-between gap-2.5">
                    <div className="flex items-center space-x-3 min-w-0">
                      <div className="shrink-0">
                        <img
                          src={u.avatar_url}
                          alt={u.name}
                          className="w-11 h-11 rounded-2xl object-cover border border-slate-200/80 dark:border-slate-700/80 "
                        />
                      </div>
                      <div className="min-w-0">
                        <div className="flex items-center space-x-1.5">
                          <h3 className="text-lg font-bold text-slate-900 dark:text-white truncate">
                            {u.name}
                          </h3>
                          {u.role === 'admin' && (
                            <span className="text-xs font-bold px-1.5 py-0.2 rounded bg-blue-500/20 text-blue-700 dark:text-blue-300 border border-blue-400/30">
                              Admin
                            </span>
                          )}
                        </div>
                        <p className="text-xs text-muted truncate mt-0.5">
                          {u.email}
                        </p>
                      </div>
                    </div>

                    <span
                      className={`px-2.5 py-1 rounded-full text-xs font-bold shrink-0 ${
                        u.user_type === 'motorist'
                          ? 'bg-blue-500/15 text-blue-800 dark:text-blue-300 border border-blue-400/30'
                          : u.user_type === 'habal_habal'
                          ? 'bg-emerald-500/15 text-emerald-800 dark:text-emerald-300 border border-emerald-400/30'
                          : u.user_type === 'tricycle'
                          ? 'bg-amber-500/15 text-amber-800 dark:text-amber-300 border border-amber-400/30'
                          : 'bg-blue-500/15 text-blue-800 dark:text-blue-300 border border-blue-400/30'
                      }`}
                    >
                      {u.user_type.replace('_', ' ')}
                    </span>
                  </div>

                  <div className="pt-2 border-t border-slate-200/60 dark:border-slate-800/60 flex items-center justify-between text-xs text-muted ">
                    <div className="flex items-center space-x-1.5 truncate">
                      <MapPin className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400 shrink-0" />
                      <span className="font-semibold text-slate-700 dark:text-slate-300 truncate">
                        {u.municipality}, Bohol
                      </span>
                    </div>
                    {SAMPLE_USER_IDS.has(u.id) && <span className="shrink-0 font-semibold">Sample account</span>}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* ------------------------------------------------------------- */}
      {/* TAB 2: FUELWATCH PH (LIVE BOHOL PUMP PRICES)                   */}
      {/* ------------------------------------------------------------- */}
      {activeAdminTab === 'fuelwatch' && (
        <PriceComparisonView />
      )}

      {/* ------------------------------------------------------------- */}
      {/* TAB 3: FUEL PRICE BENCHMARK MANAGER                            */}
      {/* ------------------------------------------------------------- */}
      {activeAdminTab === 'prices' && (
        <div className="space-y-4">
          {/* FuelWatch PH Official Live Bohol Feed Banner */}
          <div className="glass-panel p-5 rounded-2xl border border-amber-400/30 flex flex-col lg:flex-row lg:items-center justify-between gap-4 ">
            <div className="space-y-1.5">
              <div className="flex flex-wrap items-center gap-2">
                <div className="flex items-center space-x-1.5 text-amber-900 dark:text-amber-300 font-bold text-sm">
                  <Fuel className="w-4 h-4 text-amber-600 dark:text-amber-400" />
                  <span>Fuel prices used in the app</span>
                </div>
              </div>
              <p className="text-xs text-muted dark:text-slate-300 max-w-2xl leading-relaxed">
                The app uses these prices for its fuel cost estimates. They come from the weekly averages on <strong>fuelprice.ph</strong>, or from an admin. They aren't official Bohol prices or prices from each station.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => setActiveAdminTab('fuelwatch')}
                className="btn btn-primary"
              >
                <span>See pump prices</span>
                <ArrowUpRight className="w-3.5 h-3.5" />
              </button>
              <a
                href="https://www.fuelprice.ph"
                target="_blank"
                rel="noreferrer"
                className="btn btn-secondary"
              >
                <span>www.fuelprice.ph</span>
                <ExternalLink className="w-3 h-3 text-muted" />
              </a>
            </div>
          </div>

          {/* Toast feedback banner */}
          {calibrateFeedback && (
            <div className="p-3.5 rounded-2xl bg-emerald-500/15 border border-emerald-400/40 text-emerald-800 dark:text-emerald-300 text-xs font-semibold flex items-center space-x-2 animate-in fade-in duration-200 ">
              <Check className="w-4 h-4 text-emerald-600 shrink-0" />
              <span>{calibrateFeedback}</span>
            </div>
          )}

          {/* Quick Benchmark Controls Action Bar */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-4 rounded-xl glass-panel-subtle ">
            <div>
              <h4 className="text-base font-semibold text-slate-800 dark:text-slate-100">
                Update prices
              </h4>
              <p className="text-xs text-muted ">
                Get the latest weekly averages from fuelprice.ph, or enter a price yourself
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={handleAutoCalibrateAllFromFuelWatch}
                className="px-3 py-1.5 rounded-xl border border-amber-500/40 bg-amber-500/15 text-amber-900 dark:text-amber-300 text-xs font-bold flex items-center space-x-1.5 hover:bg-amber-500/25 cursor-pointer transition-colors "
                title="Get the latest weekly averages from fuelprice.ph"
              >
                <Sparkles className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400" />
                <span>Get fuelprice.ph prices</span>
              </button>

              <button
                onClick={() => handleOpenUpdateModal('Gasoline')}
                className="btn btn-primary"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Enter a price</span>
              </button>
            </div>
          </div>

          {/* Benchmark Cards Grid with Elevated Hierarchy */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            {[
              {
                type: 'Gasoline' as FuelType,
                grade: 'Unleaded (91/95 RON)',
                accentColor: 'border-emerald-500/30',
              },
              {
                type: 'Diesel' as FuelType,
                grade: 'Euro 4 / Euro 5',
                accentColor: 'border-blue-500/30',
              },
              {
                type: 'Premium 95' as FuelType,
                grade: 'High Octane 95+',
                accentColor: 'border-amber-500/30',
              },
              {
                type: 'Regular' as FuelType,
                grade: 'Regular 91 RON',
                accentColor: 'border-blue-500/30',
              },
            ].map(item => {
              const current = priceFor(item.type);

              return (
                <div
                  key={item.type}
                  className={`rounded-2xl glass-panel-subtle p-5 flex flex-col justify-between space-y-3.5 border ${item.accentColor} hover:border-amber-400/50 transition-colors`}
                >
                  <div className="flex items-center justify-between">
                    <div>
                      <h4 className="text-base font-semibold text-slate-800 dark:text-slate-100">{item.type}</h4>
                      <span className="text-xs text-muted font-medium">{item.grade}</span>
                    </div>
                  </div>

                  <div>
                    <div className="flex items-baseline space-x-1">
                      <span className="text-3xl font-sign font-extrabold text-slate-900 dark:text-white">
                        {priceText(current)}
                      </span>
                      {current && <span className="text-xs text-muted font-medium">/ Liter</span>}
                    </div>
                    <p className="mt-1 text-xs text-muted">{priceSource(current)}, {priceDate(current)}</p>
                  </div>

                  {/* Quick Adjust buttons */}
                  <div className="pt-3 border-t border-slate-200/50 dark:border-slate-800/60 flex items-center justify-between gap-1.5">
                    <div className="flex items-center space-x-1">
                      <button
                        type="button"
                        onClick={() => handleQuickAdjust(item.type, -0.50)}
                        disabled={!current}
                        className="btn btn-secondary"
                        title="Decrease by ₱0.50"
                      >
                        -0.50
                      </button>
                      <button
                        type="button"
                        onClick={() => handleQuickAdjust(item.type, 0.50)}
                        disabled={!current}
                        className="btn btn-secondary"
                        title="Increase by ₱0.50"
                      >
                        +0.50
                      </button>
                    </div>

                    <button
                      type="button"
                      onClick={() => handleOpenUpdateModal(item.type)}
                      className="btn btn-primary"
                    >
                      Edit
                    </button>
                  </div>
                </div>
              );
            })}
          </div>

          {/* Official Benchmark Summary Table */}
          <div className="glass-panel rounded-2xl p-5 space-y-3 ">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-lg font-bold text-slate-800 dark:text-slate-100 flex items-center space-x-2">
                  <Fuel className="w-4 h-4 text-amber-600 dark:text-amber-400" />
                  <span>Where each price came from</span>
                </h3>
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left">
                <thead>
                  <tr className="border-b border-slate-200/50 dark:border-slate-800/60 text-muted font-bold text-xs">
                    <th className="py-2.5 px-3">Fuel Type</th>
                    <th className="py-2.5 px-3">Price</th>
                    <th className="py-2.5 px-3">Source</th>
                    <th className="py-2.5 px-3">Date</th>
                    <th className="py-2.5 px-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200/50 dark:divide-slate-800/60">
                  {(['Gasoline', 'Diesel', 'Premium 95', 'Regular'] as FuelType[]).map(type => {
                    const rec = priceFor(type);
                    return (
                      <tr key={type} className="hover:bg-white/10 dark:hover:bg-white/5 transition-colors">
                        <td className="py-3 px-3 font-bold text-slate-800 dark:text-slate-100">
                          {type}
                        </td>
                        <td className="py-3 px-3 font-bold text-amber-600 dark:text-amber-400 text-sm">
                          {rec ? `${priceText(rec)} / L` : priceText(rec)}
                        </td>
                        <td className="py-3 px-3">
                          {priceSource(rec)}
                        </td>
                        <td className="py-3 px-3 text-muted">
                          {priceDate(rec)}
                        </td>
                        <td className="py-3 px-3 text-right">
                          <button
                            type="button"
                            onClick={() => handleOpenUpdateModal(type)}
                            className="btn btn-secondary"
                          >
                            Edit
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* ------------------------------------------------------------- */}
      {/* TAB 4: SYSTEM HEALTH & TELEMETRY (ENHANCED HIERARCHY)          */}
      {/* ------------------------------------------------------------- */}
      {activeAdminTab === 'system' && (
        <div className="space-y-4">
          {/* Primary Connection Status Hero Banner */}
          <div className="glass-panel rounded-2xl p-5 sm:p-6 space-y-4 ">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-slate-200/60 dark:border-slate-800/80">
              <div className="flex items-center space-x-3">
                <div className={`p-3 rounded-2xl border ${
                  supabaseConnected
                    ? 'bg-emerald-500/15 border-emerald-500/30 text-emerald-600 dark:text-emerald-400'
                    : 'bg-amber-500/15 border-amber-500/30 text-amber-600 dark:text-amber-400'
                }`}>
                  <Database className="w-6 h-6" />
                </div>
                <div>
                  <h3 className="text-lg font-bold text-slate-900 dark:text-white flex items-center space-x-2">
                    <span>Database Status & Telemetry</span>
                    <span className={`inline-flex items-center space-x-1.5 px-2.5 py-0.5 rounded-full text-xs font-bold border ${
                      supabaseConnected
                        ? 'bg-emerald-500/15 border-emerald-400/40 text-emerald-700 dark:text-emerald-300'
                        : 'bg-amber-500/15 border-amber-400/40 text-amber-700 dark:text-amber-300'
                    }`}>
                      <span className={`w-1.5 h-1.5 rounded-full ${supabaseConnected ? 'bg-emerald-500 ' : 'bg-amber-500'}`} />
                      <span>{supabaseConnected ? 'Live Postgres' : 'Offline Cache'}</span>
                    </span>
                  </h3>
                  <p className="text-xs text-muted mt-0.5">
                    {supabaseConnected
                      ? 'Connected to Supabase PostgreSQL cloud database. Data syncs across all devices in real-time.'
                      : 'Operating in local browser storage mode. Configure Supabase in settings to enable cloud sync.'}
                  </p>
                </div>
              </div>

              <button
                onClick={syncWithSupabase}
                disabled={isSyncing}
                className="btn btn-secondary self-start sm:self-auto shrink-0"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${isSyncing ? 'animate-spin' : ''}`} />
                <span>Sync Now</span>
              </button>
            </div>

            {/* Telemetry Metrics Grid */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              <div className="p-3.5 rounded-xl glass-panel-subtle text-center">
                <span className="text-xs font-bold text-muted block mb-0.5">Total Users</span>
                <span className="text-xl sm:text-2xl font-sign font-extrabold text-slate-900 dark:text-white">{allUsers.length}</span>
                <span className="text-xs text-blue-600 dark:text-blue-400 block mt-0.5">{sampleCount ? `Includes ${sampleCount} sample` : 'Accounts'}</span>
              </div>

              <div className="p-3.5 rounded-xl glass-panel-subtle text-center">
                <span className="text-xs font-bold text-muted block mb-0.5">Trips Logged</span>
                <span className="text-xl sm:text-2xl font-sign font-extrabold text-slate-900 dark:text-white">{trips.length}</span>
                <span className="text-xs text-emerald-600 dark:text-emerald-400 block mt-0.5">All users</span>
              </div>

              <div className="p-3.5 rounded-xl glass-panel-subtle text-center">
                <span className="text-xs font-bold text-muted block mb-0.5">Fuel Receipts</span>
                <span className="text-xl sm:text-2xl font-sign font-extrabold text-slate-900 dark:text-white">{fuelPurchases.filter(f => !SAMPLE_RECEIPT_IDS.has(f.id)).length}</span>
                <span className="text-xs text-amber-600 dark:text-amber-400 block mt-0.5">Without samples</span>
              </div>

              <div className="p-3.5 rounded-xl glass-panel-subtle text-center">
                <span className="text-xs font-bold text-muted block mb-0.5">Gas Stations</span>
                <span className="text-xl sm:text-2xl font-sign font-extrabold text-slate-900 dark:text-white">{fuelStations.filter(f => f.is_active).length}</span>
                <span className="text-xs text-blue-600 dark:text-blue-400 block mt-0.5">Active in the app's list</span>
              </div>
            </div>
          </div>

          {/* Danger Zone: Maintenance & Reset */}
          <div className="rounded-2xl p-5 sm:p-6 border border-red-500/40 bg-red-500/5 dark:bg-red-950/20 space-y-3 ">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-start space-x-3">
                <div className="p-2.5 rounded-2xl bg-red-500 text-white shrink-0 mt-0.5 ">
                  <AlertTriangle className="w-5 h-5" />
                </div>
                <div>
                  <h4 className="text-base font-semibold text-red-700 dark:text-red-400">
                    Danger Zone: Reset Demo Records
                  </h4>
                  <p className="text-xs text-muted dark:text-slate-300 mt-0.5 max-w-xl leading-relaxed">
                    Clears the trips saved on this device and replaces its accounts, vehicles, allowances, fuel receipts, stations and fuel prices with the app's built-in data, including samples. It can't be undone.
                  </p>
                </div>
              </div>

              <button
                onClick={() => {
                  if (confirm('Clear the trips saved on this device, and replace its accounts, vehicles, allowances, fuel receipts, stations and fuel prices with built-in data, including samples? This can\'t be undone.')) {
                    resetDataToDemo();
                  }
                }}
                className="btn btn-danger self-start sm:self-center shrink-0"
              >
                Reset Demo Data
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Update Price Modal */}
      {isPriceModalOpen && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-4 bg-black/40 animate-in fade-in duration-200">
          <div className="glass-modal w-full max-w-md max-h-[92vh] overflow-y-auto rounded-t-2xl sm:rounded-2xl shadow-2xl p-6 space-y-4">
            <div>
              <div className="flex items-center justify-between">
                <h3 className="text-lg font-bold text-slate-800 dark:text-slate-100">
                  Edit fuel price
                </h3>
                <a
                  href="https://www.fuelprice.ph"
                  target="_blank"
                  rel="noreferrer"
                  className="text-xs font-semibold text-amber-700 dark:text-amber-400 hover:underline flex items-center gap-1"
                >
                  <span>Check fuelprice.ph</span>
                  <ExternalLink className="size-3" />
                </a>
              </div>
              <p className="text-xs text-muted mt-0.5">
                The app uses this price for fuel cost estimates. It will show as set by an admin.
              </p>
            </div>

            <form onSubmit={handleUpdatePrice} className="space-y-3.5 text-xs">
              <div>
                <label className="block font-semibold mb-1 text-slate-700 dark:text-slate-300">Fuel Type</label>
                <select
                  value={priceFuelType}
                  onChange={e => {
                    const val = e.target.value as FuelType;
                    setPriceFuelType(val);
                    setPriceValue(priceFor(val)?.price_per_liter ?? '');
                  }}
                  className="glass-input w-full px-3 py-2 rounded-xl text-slate-900 dark:text-slate-100"
                >
                  <option value="Gasoline" className="bg-white dark:bg-slate-900">Gasoline (Unleaded)</option>
                  <option value="Diesel" className="bg-white dark:bg-slate-900">Diesel</option>
                  <option value="Premium 95" className="bg-white dark:bg-slate-900">Premium 95</option>
                  <option value="Regular" className="bg-white dark:bg-slate-900">Regular</option>
                </select>
              </div>

              <div>
                <label className="block font-semibold mb-1 text-slate-700 dark:text-slate-300">
                  Price per liter (₱)
                </label>
                <input
                  type="number"
                  min="0.01"
                  step="0.01"
                  required
                  value={priceValue}
                  onChange={e => setPriceValue(e.target.value === '' ? '' : Number(e.target.value))}
                  className="glass-input w-full px-3 py-2 rounded-xl font-bold text-base text-amber-900 dark:text-amber-300"
                />
              </div>

              <div className="pt-2 flex justify-end space-x-2">
                <button
                  type="button"
                  onClick={() => setIsPriceModalOpen(false)}
                  className="btn btn-secondary"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="btn btn-primary"
                >
                  Save price
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
