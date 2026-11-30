import type { FuelPurchase, Trip, UserType } from '../types';

export type ReportPeriod = 'daily' | 'weekly' | 'monthly';

export interface ReportLine {
  label: string;
  value: number;
  unit: 'trips' | 'km' | 'peso';
}

export interface ReportInput {
  period: ReportPeriod;
  trips: Trip[];
  purchases: FuelPurchase[];
  userType: UserType;
  // Allowance totals cover every recorded date, as on the Finances screen.
  allowance: { budget: number; used: number; remaining: number; isDefault: boolean };
  now: Date;
}

export type Report = ReturnType<typeof buildReport>;

const round = (n: number, places: number) => Math.round((n + Number.EPSILON) * 10 ** places) / 10 ** places;
const pad = (n: number) => String(n).padStart(2, '0');

export const localDay = (d: Date): string => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

export const localDateTime = (date: string): string => {
  const d = new Date(date);
  return `${localDay(d)} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
};

export const formatLine = ({ value, unit }: ReportLine, currency: string): string => {
  if (unit === 'trips') return String(value);
  if (unit === 'km') return `${value.toFixed(1)} km`;
  const amount = Math.abs(value).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return `${value < 0 ? '-' : ''}${currency}${amount}`;
};

export const labelWithUnit = ({ label, unit }: ReportLine): string =>
  unit === 'trips' ? label : `${label} (${unit === 'km' ? 'km' : 'PHP'})`;

/** Every figure in the Reports screen, PDF, Excel and CSV comes from here. */
export function buildReport({ period, trips: allTrips, purchases: allPurchases, userType, allowance, now }: ReportInput) {
  const first = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  if (period === 'weekly') first.setDate(first.getDate() - 6);
  if (period === 'monthly') first.setDate(1);
  const from = localDay(first);
  const to = localDay(now);

  // shortcut: receipts are saved at midnight UTC, so west of UTC they fall on the day before; store a plain date if the app leaves the Philippines
  const inPeriod = ({ date }: { date: string }) => {
    const day = localDay(new Date(date));
    return day >= from && day <= to;
  };
  const trips = allTrips.filter(inPeriod);
  const purchases = allPurchases.filter(inPeriod);

  const sum = (key: 'distance_km' | 'fuel_cost' | 'fare' | 'boundary_cost' | 'other_expenses') =>
    trips.reduce((a, t) => a + (Number(t[key]) || 0), 0);

  // Receipts and trip costs can describe the same fuel, so count each person's larger total (an admin's report covers everyone).
  const fuelByUser = new Map<string, { receipts: number; trips: number }>();
  const userFuel = (id: string) => {
    const entry = fuelByUser.get(id) ?? { receipts: 0, trips: 0 };
    fuelByUser.set(id, entry);
    return entry;
  };
  purchases.forEach(p => { userFuel(p.user_id).receipts += Number(p.total_cost) || 0; });
  trips.forEach(t => { userFuel(t.user_id).trips += Number(t.fuel_cost) || 0; });

  const tripCount = trips.length;
  const distance = sum('distance_km');
  const distanceKm = round(distance, 1);
  const receiptFuel = round(purchases.reduce((a, p) => a + (Number(p.total_cost) || 0), 0), 2);
  const tripFuel = round(sum('fuel_cost'), 2);
  const fuelCost = round([...fuelByUser.values()].reduce((a, f) => a + Math.max(f.receipts, f.trips), 0), 2);
  const fares = round(sum('fare'), 2);
  const boundary = round(sum('boundary_cost'), 2);
  const otherExpenses = round(sum('other_expenses'), 2);
  const totalExpenses = round(fuelCost + boundary + otherExpenses, 2);
  const netEarnings = round(fares - totalExpenses, 2);
  // Trip fuel only: a full tank bought today also covers trips outside this report.
  const avgTripFuel = tripCount ? round(tripFuel / tripCount, 2) : 0;
  const avgDistance = tripCount ? round(distance / tripCount, 1) : 0;

  const peso = (label: string, value: number): ReportLine => ({ label, value, unit: 'peso' });
  const isMotorist = userType === 'motorist';
  const isAdmin = userType === 'admin';
  const fuelLine = peso('Fuel spending', fuelCost);
  const resultLine = isMotorist
    ? peso('Overall allowance left', round(allowance.remaining, 2))
    : peso(isAdmin ? 'Fares minus costs' : 'Take-home', netEarnings);

  const cards: ReportLine[] = [
    { label: 'Trips completed', value: tripCount, unit: 'trips' },
    { label: 'Total distance', value: distanceKm, unit: 'km' },
    fuelLine,
    resultLine,
  ];

  const sections: { title: string; note?: string; lines: ReportLine[] }[] = [
    {
      title: 'Fuel in this report',
      note: `Only the larger fuel total${isAdmin ? ' for each user' : ''} is counted, so the same fuel isn't counted twice.`,
      lines: [peso('Fuel receipts', receiptFuel), peso('Fuel from trips', tripFuel), fuelLine],
    },
    isMotorist
      ? {
          title: 'Overall allowance',
          note: 'These figures cover all your recorded fuel, not just the dates in this report.',
          lines: [
            peso(allowance.isDefault ? 'Allowance budget (app default)' : 'Allowance budget', allowance.budget),
            peso('Fuel spending, all dates', round(allowance.used, 2)),
            resultLine,
          ],
        }
      : {
          title: `Fares and costs in this report${isAdmin ? ', all users' : ''}`,
          lines: [
            peso('Fares collected', fares),
            fuelLine,
            ...(userType !== 'habal_habal' || boundary > 0 ? [peso('Boundary', boundary)] : []),
            peso('Other costs', otherExpenses),
            peso('Total costs', totalExpenses),
            resultLine,
          ],
        },
    {
      title: 'Averages in this report',
      lines: [
        peso('Average trip fuel', avgTripFuel),
        { label: 'Average trip distance', value: avgDistance, unit: 'km' },
      ],
    },
  ];

  return {
    range: from === to ? to : `${from} to ${to}`,
    trips, tripCount, distanceKm, receiptFuel, tripFuel, fuelCost, totalExpenses, netEarnings, avgTripFuel, avgDistance,
    cards,
    sections,
  };
}

/** Summary for the spreadsheet formats: each line once. */
export const summaryLines = ({ cards, sections }: Report): ReportLine[] => {
  const all = [...cards, ...sections.flatMap(s => s.lines)];
  return all.filter((line, i) => all.findIndex(l => l.label === line.label) === i);
};
