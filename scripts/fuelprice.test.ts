// Run: node scripts/fuelprice.test.ts
import assert from 'node:assert/strict';
import { applyLiveFeed, createFallbackFuelPriceFeed, parseFuelPriceHtml } from '../src/lib/fuelPriceParser.ts';

// A synced week (Tue Dec 1, 2026) with that week's fuelprice.ph averages.
const feed = createFallbackFuelPriceFeed(new Date('2026-12-02T09:00:00+08:00'));
feed.isLiveSynced = true;
feed.effectiveDateIso = '2026-12-01'; // a live feed takes this from fuelprice.ph's page date
feed.gasoline.price = 65.69;
feed.diesel.price = 82.62;
feed.premium95.price = 67.63;

const rec = (id: string, fuel_type: string, price_per_liter: number, date_recorded: string) =>
  ({ id, fuel_type, price_per_liter, date_recorded, municipality: 'Province of Bohol', station_name: 'Saved' }) as never;
const price = (list: { fuel_type: string; price_per_liter: number }[], fuel: string) => list.find(p => p.fuel_type === fuel)?.price_per_liter;

// Older prices from the database are replaced by this week's prices, one per fuel type.
const saved = [rec('a', 'Gasoline', 63.85, '2026-11-01T00:00:00Z'), rec('b', 'Diesel', 58.9, '2026-11-01T00:00:00Z')];
const now = applyLiveFeed(saved, feed);
assert.equal(price(now, 'Gasoline'), 65.69);
assert.equal(price(now, 'Diesel'), 82.62);
assert.equal(price(now, 'Premium 95'), 67.63);
assert.equal(price(now, 'Regular'), 64.19, 'Regular stays the gasoline-minus-1.50 estimate');
assert.equal(now.length, 4, 'one record per fuel type');
assert.equal(now.find(p => p.fuel_type === 'Gasoline')?.date_recorded, '2026-11-30T22:00:00.000Z', 'Tuesday 6 AM Philippine time');

// A price an admin entered after this week's update still wins.
const admin = rec('c', 'Diesel', 80.5, '2026-12-01T09:00:00+08:00');
assert.equal(price(applyLiveFeed([...saved, admin], feed), 'Diesel'), 80.5);

// Several saved records for one fuel: the newest is used, whatever order the database returns.
const history = [rec('d', 'Gasoline', 70, '2026-11-20T00:00:00Z'), rec('e', 'Gasoline', 71, '2026-11-25T00:00:00Z'), rec('f', 'Gasoline', 69, '2026-11-10T00:00:00Z')];
const offline = { ...feed, isLiveSynced: false };
assert.equal(price(applyLiveFeed(history, offline), 'Gasoline'), 71);

// When fuelprice.ph couldn't be reached, saved prices are kept as they are.
assert.deepEqual(applyLiveFeed(saved, offline).map(p => p.price_per_liter), [63.85, 58.9]);

// The effective date reads the same on Vercel (UTC) and on a phone in the Philippines.
for (const tz of ['UTC', 'Asia/Manila', 'America/Los_Angeles']) {
  process.env.TZ = tz;
  const page = parseFuelPriceHtml('<script>{"dateModified": "2026-12-01"}</script><meta name="description" content="gasoline ₱65.69/L">');
  assert.deepEqual([page.effectiveDateIso, page.effectiveDateDisplay], ['2026-12-01', 'Dec 1, 2026'], tz);
  // Backup prices: Wednesday 9 AM and Tuesday 6:30 AM in Manila both belong to the Dec 1 week; Monday 11 PM to Nov 24.
  const week = (at: string) => { const f = createFallbackFuelPriceFeed(new Date(at)); return [f.effectiveDateIso, f.effectiveDateDisplay, f.nextWeek.targetTuesday]; };
  assert.deepEqual(week('2026-12-02T09:00:00+08:00'), ['2026-12-01', 'Dec 1, 2026', 'Dec 8, 2026'], tz);
  assert.deepEqual(week('2026-12-01T06:30:00+08:00'), ['2026-12-01', 'Dec 1, 2026', 'Dec 8, 2026'], tz);
  assert.deepEqual(week('2026-11-30T23:00:00+08:00'), ['2026-11-24', 'Nov 24, 2026', 'Dec 1, 2026'], tz);
}

console.log('fuelprice ok');
