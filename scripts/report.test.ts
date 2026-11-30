// Run: node scripts/report.test.ts
process.env.TZ = 'Asia/Manila';
import assert from 'node:assert/strict';
import { buildReport, formatLine, localDateTime } from '../src/lib/report.ts';
import type { FuelPurchase, Trip, UserType } from '../src/types';

const now = new Date('2026-11-30T09:00:00+08:00');
const allowance = { budget: 3000, used: 900, remaining: 2100, isDefault: false };

const trip = (date: string, extra: Partial<Trip> = {}): Trip => ({
  id: date, user_id: 'u1', date, origin: 'A', destination: 'B', distance_km: 10, purpose: 'Work', fuel_cost: 50, ...extra,
});
const receipt = (date: string, total_cost: number, user_id = 'u1'): FuelPurchase => ({
  id: date, user_id, date, total_cost, station_name: 'S', municipality: 'M', fuel_type: 'Gasoline', price_per_liter: 70, liters: 1,
});
const build = (
  period: 'daily' | 'weekly' | 'monthly', trips: Trip[], purchases: FuelPurchase[] = [], userType: UserType = 'habal_habal',
) => buildReport({ period, trips, purchases, userType, allowance, now });

// Nothing in the period gives an empty report, never older trips.
const old = [trip('2026-10-05T10:00:00+08:00'), trip('2025-11-30T10:00:00+08:00')];
for (const p of ['daily', 'weekly', 'monthly'] as const) {
  const r = build(p, old, [receipt('2026-10-05T00:00:00Z', 500)]);
  assert.deepEqual([r.tripCount, r.trips.length, r.distanceKm, r.fuelCost, r.netEarnings, r.avgTripFuel, r.avgDistance], [0, 0, 0, 0, 0, 0, 0], p);
}

// Days are local: 7 AM in Bohol is still the previous day in UTC.
const trips = [
  trip('2026-11-29T23:00:00Z'), // today, 7 AM
  trip('2026-11-29T15:59:00Z'), // yesterday, 11:59 PM
  trip('2026-11-23T16:00:00Z'), // Nov 24, 12 AM: first day of the 7
  trip('2026-11-23T15:59:00Z'), // Nov 23, 11:59 PM: outside the 7
  trip('2026-10-31T16:00:00Z'), // Nov 1, 12 AM
  trip('2026-10-31T15:59:00Z'), // Oct 31, 11:59 PM
  trip('2026-11-30T16:00:00Z'), // tomorrow
  trip('not a date'),
];
assert.equal(build('daily', trips).tripCount, 1);
assert.equal(build('weekly', trips).tripCount, 3);
assert.equal(build('monthly', trips).tripCount, 5);
assert.equal(build('daily', trips).range, '2026-11-30');
assert.equal(build('weekly', trips).range, '2026-11-24 to 2026-11-30');
assert.equal(build('monthly', trips).range, '2026-11-01 to 2026-11-30');
assert.equal(localDateTime('2026-11-29T23:00:00Z'), '2026-11-30 07:00');

// A receipt dated today is saved as midnight UTC (8 AM here) and counts before 8 AM too.
const early = new Date('2026-11-30T06:00:00+08:00');
assert.equal(buildReport({ period: 'daily', trips: [], purchases: [receipt('2026-11-30T00:00:00Z', 200)], userType: 'motorist', allowance, now: early }).fuelCost, 200);

// Only the larger fuel total counts, in spending, costs and take-home. The average uses trip fuel only.
const paid = [
  trip('2026-11-30T08:00:00+08:00', { fare: 300.1, fuel_cost: 60.1, boundary_cost: 100, other_expenses: 20 }),
  trip('2026-11-30T08:30:00+08:00', { fare: 200.2, fuel_cost: 40.2 }),
];
const tri = build('daily', paid, [receipt('2026-11-30T00:00:00Z', 250)], 'tricycle');
assert.deepEqual(
  [tri.receiptFuel, tri.tripFuel, tri.fuelCost, tri.totalExpenses, tri.netEarnings, tri.avgTripFuel, tri.avgDistance],
  [250, 100.3, 250, 370, 130.3, 50.15, 10],
);
assert.equal(build('daily', paid, [receipt('2026-11-30T00:00:00Z', 80)]).fuelCost, 100.3);
assert.equal(build('daily', [], [receipt('2026-11-30T00:00:00Z', 80)]).netEarnings, -80);

// An admin sees everyone: take the larger total per person, not across people.
const everyone = build('daily', [trip('2026-11-30T08:00:00+08:00', { fuel_cost: 100 })], [receipt('2026-11-30T00:00:00Z', 250, 'u2')], 'admin');
assert.equal(everyone.fuelCost, 350);

// Every driver type: the summary lines that all formats print add up.
for (const type of ['motorist', 'habal_habal', 'tricycle', 'admin'] as const) {
  const r = build('daily', paid, [receipt('2026-11-30T00:00:00Z', 250)], type);
  const lines = [...r.cards, ...r.sections.flatMap(s => s.lines)];
  const values = new Map<string, number>();
  for (const l of lines) {
    if (values.has(l.label)) assert.equal(l.value, values.get(l.label), `${type}: ${l.label}`);
    values.set(l.label, l.value);
  }
  assert.equal(values.get('Fuel spending'), 250, type);
  assert.equal(r.cards.length, 4);
  if (type === 'motorist') {
    assert.equal(values.get('Overall allowance left'), 2100);
    assert.ok(!values.has('Fares collected') && !values.has('Take-home'));
  } else {
    assert.equal(values.get('Total costs'), 370, type);
    assert.equal(values.get(type === 'admin' ? 'Fares minus costs' : 'Take-home'), 130.3, type);
  }
  assert.ok(![...values.keys()].some(k => /km\/L|efficiency/i.test(k)));
}

// A budget the user never set is labelled as the app's default.
const unset = buildReport({ period: 'daily', trips: [], purchases: [], userType: 'motorist', allowance: { ...allowance, isDefault: true }, now });
assert.ok(unset.sections.some(s => s.lines.some(l => /app default/.test(l.label))));

assert.equal(formatLine({ label: '', value: 1234.5, unit: 'peso' }, 'PHP '), 'PHP 1,234.50');
assert.equal(formatLine({ label: '', value: -80, unit: 'peso' }, '₱'), '-₱80.00');
assert.equal(formatLine({ label: '', value: 10, unit: 'km' }, '₱'), '10.0 km');
assert.equal(formatLine({ label: '', value: 2, unit: 'trips' }, '₱'), '2');

console.log('report ok');
