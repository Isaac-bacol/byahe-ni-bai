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

// Next adjustment comes from fuelprice.ph's next-week card (markup as on the site in Dec 2026).
const home = '<script>{"dateModified": "2026-12-01"}</script><meta name="description" content="gasoline ₱65.69/L">'
  + '<div class="mini-forecast up"><div class="mf-body"><span class="mf-badge"><i></i>Next adjustment · Tue, Dec 8</span>'
  + '<div class="mf-headline">Home page summary</div><p class="mf-text">From the home page.</p></div></div>';
const waiting = '<div class="nw-fc flat"><div class="nw-fc-body"><span class="nw-fc-badge"><i class="fa-solid fa-hourglass-half"></i>Tue, Dec 8 </span>'
  + '<div class="nw-fc-headline">No estimate yet</div><p class="nw-fc-text">Estimates come out later in the week.</p></div></div>';
const nw = (html?: string) => parseFuelPriceHtml(home, html).nextWeek;
assert.deepEqual(nw(waiting), { badge: 'Next adjustment · Tue, Dec 8', targetTuesday: 'Tue, Dec 8', headline: 'No estimate yet', details: 'Estimates come out later in the week.', direction: 'flat' });

// A published estimate with extra rows inside the card is still read whole, with its direction.
const published = '<div class="nw-fc down"><div class="nw-fc-body"><span class="nw-fc-badge"><i></i>Tue, Dec 8</span>'
  + '<div class="nw-fc-headline">Diesel will go down <span class="nw-hl-down">₱1.20</span> per liter.</div>'
  + '<div class="nw-fc-rows"><div class="nw-fc-row">Diesel</div><div class="nw-fc-row">Gasoline</div></div>'
  + '<p class="nw-fc-text">Early estimate.</p></div></div>';
assert.deepEqual([nw(published).headline, nw(published).details, nw(published).direction], ['Diesel will go down ₱1.20 per liter.', 'Early estimate.', 'down']);

// A published estimate as the site shows it (Dec 6, 2026): an <h2> headline and "Price hike · Tue, Dec 8" badge.
const hike = '<div class="nw-fc up"><div class="nw-fc-body"><span class="nw-fc-badge"><i class="fa-solid fa-caret-up"></i>Price hike · Tue, Dec 8 </span>'
  + '<h2 class="nw-fc-headline is-brief">Diesel may go up about <span class="nw-hl-up">₱2.00</span> on Tuesday, December 8.</h2>'
  + '<p class="nw-fc-text is-brief">Industry estimate.</p></div><div class="nw-fc-fuels"><div class="nw-fc-fuel up"><div class="nw-fc-fuel-label">'
  + '<span class="nw-fc-fuel-name">Gasoline</span></div></div></div></div>';
assert.deepEqual(nw(hike), { badge: 'Next adjustment · Tue, Dec 8', targetTuesday: 'Tue, Dec 8', headline: 'Diesel may go up about ₱2.00 on Tuesday, December 8.', details: 'Industry estimate.', direction: 'up' });
// No stray space where a highlighted amount meets a comma.
assert.equal(nw(hike.replace('</span> on', '</span>, gasoline more on')).headline, 'Diesel may go up about ₱2.00, gasoline more on Tuesday, December 8.');
// If the headline can't be found, the direction still gives an honest one.
assert.equal(nw(hike.replace(/<h2.*<\/h2>/, '')).headline, 'Prices may go up');

// Without the next-week card, the home page summary is used; with neither, the app says so.
assert.deepEqual([nw('<p>page changed</p>').headline, nw().direction], ['Home page summary', 'up']);
const neither = parseFuelPriceHtml('<script>{"dateModified": "2026-12-01"}</script><meta name="description" content="gasoline ₱65.69/L">').nextWeek;
assert.equal(neither.headline, "Next week's estimate isn't available");

// The area the averages are for comes from the page's own sentence.
const cvPage = '<p>Average pump prices per liter in Central Visayas as of December 1, 2026.</p>';
assert.equal(parseFuelPriceHtml(cvPage).area, 'Central Visayas');
assert.equal(parseFuelPriceHtml('<p>Average pump prices per liter in the Philippines as of December 1, 2026.</p>').area, 'the Philippines');
assert.equal(parseFuelPriceHtml('<p>page changed</p>').area, 'the Philippines', 'unknown pages are not labeled as a region');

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
