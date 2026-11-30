import React, { useState } from 'react';
import { Check, Copy, Minus, Plus, RotateCcw } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useData } from '../../context/DataContext';
import { estimateTravelTime } from '../../lib/boholData';
import { PHILIPPINE_VEHICLE_CATALOG } from '../../lib/vehicleCatalog';
import type { FuelType, VehicleType } from '../../types';

// Road distance from Tagbilaran City, one way
const ROUTES = [
  { name: 'Baclayon', km: 7 },
  { name: 'Panglao', km: 18 },
  { name: 'Loboc', km: 24 },
  { name: 'Tubigon', km: 54 },
  { name: 'Carmen', km: 55 },
  { name: 'Jagna', km: 63 },
  { name: 'Ubay', km: 124 },
];

const FUELS: { type: FuelType; label: string }[] = [
  { type: 'Gasoline', label: 'Gasoline' },
  { type: 'Regular', label: 'Regular' },
  { type: 'Premium 95', label: 'Premium' },
  { type: 'Diesel', label: 'Diesel' },
];

interface VehicleOption {
  id: string;
  group: string;
  label: string;
  type: VehicleType;
  fuel: FuelType;
  kmPerL: number;
}

const COMMON_TYPES: VehicleOption[] = [
  { id: 'type-scooter', label: 'Scooter or motorcycle', type: 'motorcycle', kmPerL: 45 },
  { id: 'type-tricycle', label: 'Tricycle', type: 'tricycle', kmPerL: 28 },
  { id: 'type-sedan', label: 'Sedan or hatchback', type: '4wheel', kmPerL: 14 },
  { id: 'type-suv', label: 'SUV, van or pickup', type: '4wheel', kmPerL: 10 },
].map(v => ({ ...v, type: v.type as VehicleType, group: 'Not sure? Pick a type', fuel: 'Gasoline' as FuelType }));

// Years come first because owners know the year better than the version name.
const CATALOG: VehicleOption[] = PHILIPPINE_VEHICLE_CATALOG.map(c => ({
  id: c.id,
  group: c.brand,
  label: `${c.brand} ${c.model}, ${c.years}, ${c.version}`,
  type: c.vehicle_type,
  fuel: c.fuel_type,
  kmPerL: c.fuel_efficiency_km_per_l,
}));

const DEFAULT_DISTANCE = '18';
const DEFAULT_CATALOG_ID = 'honda-click125-v2';

const peso = (n: number) => new Intl.NumberFormat('en-PH', { style: 'currency', currency: 'PHP' }).format(n);
const positive = (s: string) => Math.max(0, Number(s) || 0);

const hint = 'text-sm text-muted dark:text-[#a3abb4]';
const input = 'glass-input w-full h-12 rounded-xl px-3.5 text-base font-semibold';
const link = 'text-sm font-semibold text-route dark:text-[#7aa7ff] hover:underline cursor-pointer';
const stepBtn =
  'glass-btn size-12 shrink-0 rounded-xl grid place-items-center cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-route';
const track = 'grid gap-1 p-1 rounded-xl bg-[#e7e9ec] dark:bg-[#20262e]';
const segment = (on: boolean) =>
  `h-11 rounded-lg text-[15px] cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-route ${
    on
      ? 'bg-white dark:bg-[#2f363f] font-semibold shadow-[0_1px_2px_rgba(16,24,40,.12)]'
      : 'text-muted dark:text-[#a3abb4] hover:text-ink dark:hover:text-white'
  }`;

export const FuelCostCalculator: React.FC = () => {
  const { userType } = useAuth();
  const { userVehicles, defaultVehicle, fuelPrices, financialSummary } = useData();

  const [distance, setDistance] = useState(DEFAULT_DISTANCE);
  const [roundTrip, setRoundTrip] = useState(false);
  // null means "use the value that comes with the vehicle or this week's price"
  const [vehicleId, setVehicleId] = useState<string | null>(null);
  const [kmPerLInput, setKmPerLInput] = useState<string | null>(null);
  const [fuelInput, setFuelInput] = useState<FuelType | null>(null);
  const [priceInput, setPriceInput] = useState<string | null>(null);
  const [copyState, setCopyState] = useState<'idle' | 'copied' | 'failed'>('idle');

  const garage: VehicleOption[] = userVehicles.map(v => ({
    id: v.id,
    group: 'My garage',
    label: `${v.brand} ${v.model}${v.version ? `, ${v.version}` : ''}`,
    type: v.vehicle_type,
    fuel: v.fuel_type,
    kmPerL: v.fuel_efficiency_km_per_l || 40,
  }));
  const options = [...garage, ...COMMON_TYPES, ...CATALOG];
  const groups = [...new Set(options.map(o => o.group))];
  const findVehicle = (id?: string | null) => options.find(o => o.id === id);
  const vehicle =
    findVehicle(vehicleId) ?? findVehicle(defaultVehicle?.id) ?? garage[0] ?? findVehicle(DEFAULT_CATALOG_ID) ?? COMMON_TYPES[0];

  const fuel = fuelInput ?? vehicle.fuel;
  const weeklyPrice =
    fuelPrices.find(p => p.fuel_type === fuel)?.price_per_liter || (fuel === 'Diesel' ? 58.9 : fuel === 'Premium 95' ? 66.5 : 63.85);

  const oneWayKm = positive(distance);
  const totalKm = roundTrip ? oneWayKm * 2 : oneWayKm;
  const kmPerL = kmPerLInput === null ? vehicle.kmPerL : positive(kmPerLInput);
  const price = priceInput === null ? weeklyPrice : positive(priceInput);

  const problem =
    vehicle.fuel === 'Electric'
      ? "This vehicle is electric, so it doesn't use fuel. Choose another vehicle."
      : !oneWayKm
        ? 'Enter a distance to see the cost.'
        : !kmPerL
          ? 'Enter how many kilometers you get per liter.'
          : !price
            ? 'Enter a price per liter.'
            : null;

  const liters = problem ? 0 : totalKm / kmPerL;
  const cost = liters * price;
  const costPerKm = problem ? 0 : price / kmPerL;
  const travelTime = estimateTravelTime(totalKm, vehicle.type);
  const tripLabel = `${totalKm} km ${roundTrip ? 'round trip' : 'one way'}`;

  const { allowanceBudget, allowanceRemaining } = financialSummary;
  const allowanceShare = allowanceBudget > 0 ? Math.round((cost / allowanceBudget) * 100) : 0;

  const stepDistance = (by: number) => setDistance(String(Math.max(1, Math.round((oneWayKm + by) * 10) / 10)));

  const pickVehicle = (id: string) => {
    const next = findVehicle(id);
    setVehicleId(id);
    setKmPerLInput(null);
    setFuelInput(null);
    // A typed pump price only still applies if the fuel stays the same.
    if (next?.fuel !== fuel) setPriceInput(null);
  };

  const pickFuel = (type: FuelType) => {
    if (type !== fuel) setPriceInput(null);
    setFuelInput(type);
  };

  const reset = () => {
    setDistance(DEFAULT_DISTANCE);
    setRoundTrip(false);
    setVehicleId(null);
    setKmPerLInput(null);
    setFuelInput(null);
    setPriceInput(null);
  };

  const copy = async () => {
    const text = [
      'Byahe ni Bai fuel estimate',
      `Distance: ${tripLabel}`,
      `Vehicle: ${vehicle.label} (${kmPerL} km/L)`,
      `Fuel: ${liters.toFixed(2)} L of ${fuel} at ${peso(price)} per liter`,
      `Total fuel cost: ${peso(cost)}`,
      `Cost per km: ${peso(costPerKm)}`,
      `Travel time: about ${travelTime}`,
    ].join('\n');
    try {
      await navigator.clipboard.writeText(text);
      setCopyState('copied');
    } catch {
      setCopyState('failed');
    }
    setTimeout(() => setCopyState('idle'), 2500);
  };

  return (
    <section aria-labelledby="fuel-calculator-title" className="glass-panel rounded-2xl text-ink dark:text-[#e6e9ec]">
      <header className="flex items-start justify-between gap-3 px-5 pt-5 sm:px-6 sm:pt-6 pb-4">
        <div>
          <h3 id="fuel-calculator-title" className="text-xl font-bold tracking-tight">
            Fuel cost calculator
          </h3>
          <p className={`${hint} mt-0.5`}>See what a trip will cost before you go.</p>
        </div>
        <button
          type="button"
          onClick={reset}
          className="glass-btn h-11 px-3.5 rounded-xl text-sm font-semibold flex items-center gap-2 shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-route"
        >
          <RotateCcw className="size-4" /> Reset
        </button>
      </header>

      {/* Phones and tablets: keep the total in view while the inputs below change. The full result is announced instead. */}
      <div
        aria-hidden="true"
        className="lg:hidden sticky top-14 sm:top-16 z-20 flex items-baseline justify-between gap-3 px-5 sm:px-6 py-3 bg-white dark:bg-[#1b2027] border-y border-[#e3e6ea] dark:border-[#2a3038]"
      >
        <span className={hint}>{problem ? 'Fuel cost' : tripLabel}</span>
        <span className="font-sign text-2xl leading-none font-extrabold text-sign dark:text-[#3fbf8a]">{problem ? '–' : peso(cost)}</span>
      </div>

      <div className="grid lg:grid-cols-[minmax(0,1fr)_320px] gap-6 lg:gap-8 px-5 sm:px-6 pt-5 lg:pt-2 pb-5 sm:pb-6">
        <div className="min-w-0 space-y-8">
          {/* Distance */}
          <fieldset className="min-w-0">
            <legend className="text-base font-semibold">How far are you going?</legend>

            <p className={`${hint} mt-3`}>From Tagbilaran to</p>
            <div className="flex flex-wrap gap-2 mt-2">
              {ROUTES.map(r => {
                const on = oneWayKm === r.km;
                return (
                  <button
                    key={r.name}
                    type="button"
                    aria-pressed={on}
                    onClick={() => setDistance(String(r.km))}
                    className={`h-11 px-3.5 rounded-xl border text-sm font-medium cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-route ${
                      on
                        ? 'bg-sign border-sign text-white'
                        : 'border-[#d3d8de] dark:border-[#343b45] hover:border-[#9aa3ad] dark:hover:border-[#5a6470]'
                    }`}
                  >
                    {r.name} <span className={on ? 'text-white/85' : 'text-muted dark:text-[#a3abb4]'}>{r.km} km</span>
                  </button>
                );
              })}
            </div>

            <div className="grid sm:grid-cols-2 gap-4 mt-4">
              <div>
                <label htmlFor="calc-distance" className={hint}>
                  Or enter one-way distance (km)
                </label>
                <div className="flex gap-2 mt-1.5">
                  <button type="button" onClick={() => stepDistance(-1)} disabled={oneWayKm <= 1} aria-label="1 km less" className={`${stepBtn} disabled:opacity-40 disabled:cursor-not-allowed`}>
                    <Minus className="size-5" />
                  </button>
                  <input
                    id="calc-distance"
                    type="number"
                    inputMode="decimal"
                    min="0"
                    step="any"
                    value={distance}
                    onChange={e => setDistance(e.target.value)}
                    className={`${input} min-w-0 text-center`}
                  />
                  <button type="button" onClick={() => stepDistance(1)} aria-label="1 km more" className={stepBtn}>
                    <Plus className="size-5" />
                  </button>
                </div>
              </div>

              <div role="group" aria-labelledby="calc-trip">
                <span id="calc-trip" className={hint}>
                  Trip
                </span>
                <div className={`${track} grid-cols-2 mt-1.5`}>
                  <button type="button" aria-pressed={!roundTrip} onClick={() => setRoundTrip(false)} className={segment(!roundTrip)}>
                    One way
                  </button>
                  <button type="button" aria-pressed={roundTrip} onClick={() => setRoundTrip(true)} className={segment(roundTrip)}>
                    Round trip
                  </button>
                </div>
              </div>
            </div>
          </fieldset>

          {/* Vehicle */}
          <fieldset className="min-w-0">
            <legend className="text-base font-semibold">What are you driving?</legend>
            <div className="grid sm:grid-cols-[minmax(0,1fr)_160px] gap-4 mt-3">
              <div className="min-w-0">
                <label htmlFor="calc-vehicle" className={hint}>
                  Vehicle
                </label>
                <select id="calc-vehicle" value={vehicle.id} onChange={e => pickVehicle(e.target.value)} className={`${input} mt-1.5 truncate cursor-pointer`}>
                  {groups.map(g => (
                    <optgroup key={g} label={g}>
                      {options
                        .filter(o => o.group === g)
                        .map(o => (
                          <option key={o.id} value={o.id}>
                            {o.label}
                          </option>
                        ))}
                    </optgroup>
                  ))}
                </select>
              </div>
              <div>
                <label htmlFor="calc-kmpl" className={hint}>
                  Km per liter
                </label>
                <input
                  id="calc-kmpl"
                  type="number"
                  inputMode="decimal"
                  min="0"
                  step="any"
                  value={kmPerLInput ?? vehicle.kmPerL}
                  onChange={e => setKmPerLInput(e.target.value)}
                  aria-describedby="calc-kmpl-hint"
                  className={`${input} mt-1.5`}
                />
              </div>
            </div>
            <p id="calc-kmpl-hint" className={`${hint} mt-2`}>
              {kmPerLInput === null ? (
                'Filled in for this vehicle. Change it if you know your real mileage.'
              ) : (
                <button type="button" onClick={() => setKmPerLInput(null)} className={link}>
                  Use {vehicle.kmPerL} km/L for this vehicle
                </button>
              )}
            </p>
          </fieldset>

          {/* Fuel */}
          <fieldset className="min-w-0">
            <legend className="text-base font-semibold">Which fuel do you use?</legend>
            <div className={`${track} grid-cols-2 sm:grid-cols-4 mt-3`}>
              {FUELS.map(f => (
                <button key={f.type} type="button" aria-pressed={fuel === f.type} onClick={() => pickFuel(f.type)} className={segment(fuel === f.type)}>
                  {f.label}
                </button>
              ))}
            </div>
            <div className="mt-4 sm:max-w-[240px]">
              <label htmlFor="calc-price" className={hint}>
                Price per liter (₱)
              </label>
              <input
                id="calc-price"
                type="number"
                inputMode="decimal"
                min="0"
                step="any"
                value={priceInput ?? weeklyPrice.toFixed(2)}
                onChange={e => setPriceInput(e.target.value)}
                aria-describedby="calc-price-hint"
                className={`${input} mt-1.5`}
              />
            </div>
            <p id="calc-price-hint" className={`${hint} mt-2`}>
              {priceInput === null ? (
                'Bohol estimate. Change it to match the price at your pump.'
              ) : (
                <button type="button" onClick={() => setPriceInput(null)} className={link}>
                  Use the Bohol estimate, {peso(weeklyPrice)}
                </button>
              )}
            </p>
          </fieldset>
        </div>

        {/* Result */}
        <aside aria-label="Estimate" className="self-start lg:sticky lg:top-20 rounded-2xl p-5 bg-[#f5f6f7] dark:bg-[#151a20] border border-[#e3e6ea] dark:border-[#2a3038]">
          <div aria-live="polite" aria-atomic="true">
            <p className={hint}>Estimated fuel cost</p>
            {problem ? (
              <p className="text-base font-semibold mt-2">{problem}</p>
            ) : (
              <>
                <p className="font-sign text-[40px] leading-none font-extrabold text-sign dark:text-[#3fbf8a] mt-2 break-words">{peso(cost)}</p>
                <p className={`${hint} mt-1`}>for {tripLabel}</p>
              </>
            )}
          </div>

          {!problem && (
            <>
              <dl className="mt-4 divide-y divide-[#e3e6ea] dark:divide-[#2a3038] text-[15px]">
                {[
                  ['Fuel needed', `${liters.toFixed(2)} L`],
                  ['Cost per km', peso(costPerKm)],
                  ['Travel time', `About ${travelTime}`],
                ].map(([label, value]) => (
                  <div key={label} className="flex items-baseline justify-between gap-3 py-2">
                    <dt className="text-muted dark:text-[#a3abb4]">{label}</dt>
                    <dd className="font-semibold tabular-nums">{value}</dd>
                  </div>
                ))}
              </dl>

              {userType === 'motorist' && (
                <p className="mt-3 text-sm leading-6">
                  {cost > allowanceRemaining ? (
                    <span className="font-semibold text-pin dark:text-[#ff8a7d]">
                      This is {peso(cost - allowanceRemaining)} more than you have left in your allowance.
                    </span>
                  ) : (
                    <>
                      Uses {allowanceShare < 1 ? 'less than 1' : allowanceShare}% of your allowance and leaves{' '}
                      <span className="font-semibold">{peso(allowanceRemaining - cost)}</span>.
                    </>
                  )}
                </p>
              )}

              {(userType === 'habal_habal' || userType === 'tricycle') && (
                <p className="mt-3 text-sm leading-6">
                  Fuel plus 50% for other costs is <span className="font-semibold">{peso(Math.round(cost * 1.5))}</span>. This is only a guide.
                  Charge the fare set by your LGU or TODA.
                </p>
              )}

              <p className={`${hint} mt-3`}>
                {totalKm} km ÷ {kmPerL} km/L × {peso(price)}
              </p>

              <button
                type="button"
                onClick={copy}
                className="mt-4 w-full h-12 rounded-xl bg-sign hover:bg-sign-dark text-white font-semibold flex items-center justify-center gap-2 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:ring-sign"
              >
                {copyState === 'copied' ? <Check className="size-5" /> : <Copy className="size-5" />}
                <span aria-live="polite">
                  {copyState === 'copied' ? 'Copied' : copyState === 'failed' ? "Couldn't copy. Try again." : 'Copy estimate'}
                </span>
              </button>
            </>
          )}
        </aside>
      </div>
    </section>
  );
};
