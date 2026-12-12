import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from '../src/db/index.ts';
import { convertToPurchase, createListing, deleteListing, getListing, listListings, updateListing } from '../src/services/listings.ts';
import { deletePurchase, getPurchase } from '../src/services/purchases.ts';
import { AppError } from '../src/errors.ts';

const is = (status: number) => (e: unknown) => e instanceof AppError && e.status === status;

const sample = () => ({
  title: 'X570 bundle', source: 'facebook-marketplace', seller: 'Marcel', place: 'Arlington', distance_miles: 6,
  ask_cents: 15000, notes: 'verify at pickup',
  items: [
    { kind: 'motherboard', manufacturer: 'MSI', model: 'X570 Gaming Pro Carbon WiFi', est_value_cents: 12700, specs: { socket: 'AM4', chipset: 'X570' } },
    { kind: 'cpu', manufacturer: 'AMD', model: 'Ryzen 5 3600X', est_value_cents: 6720, specs: { cores: 6 } },
    { kind: 'memory', description: '16GB DDR4-3600 stick', quantity: 2, est_value_cents: 8160, specs: { capacity_gb: 16, memory_type: 'DDR4' } },
    { kind: 'cooler', description: 'Wraith Spire' },
  ],
});

test('listing with typed components; derived value and margin', () => {
  const db = openDb(':memory:');
  const l = createListing(db, sample());
  assert.equal(l.status, 'watching');
  assert.equal(l.items.length, 4);
  assert.deepEqual(l.items[0].specs, { socket: 'AM4', chipset: 'X570' });
  assert.equal(l.items[0].description, 'MSI X570 Gaming Pro Carbon WiFi'); // auto
  assert.equal(l.est_total_cents, 12700 + 6720 + 2 * 8160);
  assert.equal(l.items_without_est, 1);
  assert.equal(l.margin_cents, l.est_total_cents! - 15000);
});

test('filters by status, type, source, max ask, and text (incl. component fields)', () => {
  const db = openDb(':memory:');
  createListing(db, sample());
  createListing(db, { title: 'GPU lot', source: 'offerup', ask_cents: 9000, status: 'planning',
    items: [{ kind: 'gpu', manufacturer: 'EVGA', model: 'GTX 1070 Ti' }] });
  assert.equal(listListings(db).length, 2);
  assert.equal(listListings(db, { kind: 'gpu' }).length, 1);
  assert.equal(listListings(db, { kind: 'cpu' }).length, 1);
  assert.equal(listListings(db, { kind: 'psu' }).length, 0);
  assert.equal(listListings(db, { status: 'planning' }).length, 1);
  assert.equal(listListings(db, { source: 'offerup' })[0].title, 'GPU lot');
  assert.equal(listListings(db, { max_ask_cents: 10000 }).length, 1);
  assert.equal(listListings(db, { q: '1070' }).length, 1);
  assert.equal(listListings(db, { q: 'Marcel' }).length, 1);
});

test('PATCH replaces components only when items are sent', () => {
  const db = openDb(':memory:');
  const l = createListing(db, sample());
  assert.equal(updateListing(db, l.id, { status: 'planning', ask_cents: 14000 }).items.length, 4);
  const r = updateListing(db, l.id, { items: [{ kind: 'psu', description: '850W', specs: { wattage: 850 } }] });
  assert.equal(r.items.length, 1);
  assert.deepEqual(r.items[0].specs, { wattage: 850 });
  assert.equal(r.ask_cents, 14000);
  assert.equal(updateListing(db, l.id, { ask_cents: null }).ask_cents, null);
});

test('convert to purchase: items carried over, basis allocated, listing marked bought', () => {
  const db = openDb(':memory:');
  const l = createListing(db, sample());
  const { listing, purchase } = convertToPurchase(db, l.id, { date: '2026-11-24', paid_cents: 15000 });
  assert.equal(listing.status, 'bought');
  assert.equal(listing.purchase_id, purchase.id);
  assert.equal(purchase.items.length, 4);
  assert.equal(purchase.items.reduce((a, i) => a + i.cost_basis_cents, 0), 15000);
  assert.equal(purchase.items[0].kind, 'motherboard');
  assert.deepEqual(purchase.items[0].specs, { socket: 'AM4', chipset: 'X570' });
  assert.equal(purchase.ask_cents, 15000);
  assert.equal(purchase.source, 'facebook-marketplace');
  assert.throws(() => convertToPurchase(db, l.id, { date: '2026-11-25', paid_cents: 1 }), is(409));
  assert.throws(() => updateListing(db, l.id, { items: [] }), is(409));
  assert.throws(() => updateListing(db, l.id, { status: 'watching' }), is(409));
});

test("'bought' can't be set directly; deleting the purchase reopens the listing", () => {
  const db = openDb(':memory:');
  assert.throws(() => createListing(db, { title: 'x', status: 'bought' }), is(400));
  const l = createListing(db, sample());
  assert.throws(() => updateListing(db, l.id, { status: 'bought' }), is(400));
  const { purchase } = convertToPurchase(db, l.id, { date: '2026-11-24', paid_cents: 100 });
  deletePurchase(db, purchase.id);
  const after = getListing(db, l.id);
  assert.equal(after.status, 'planning');
  assert.equal(after.purchase_id, null);
  assert.equal(after.items.length, 4);
  assert.throws(() => getPurchase(db, purchase.id), is(404));
});

test('a failed conversion rolls back completely', () => {
  const db = openDb(':memory:');
  const l = createListing(db, sample());
  assert.throws(() => convertToPurchase(db, l.id, { date: 'nope', paid_cents: 100 }), is(400));
  assert.equal(getListing(db, l.id).status, 'watching');
});

test('validation and delete', () => {
  const db = openDb(':memory:');
  assert.throws(() => createListing(db, {}), is(400));
  assert.throws(() => createListing(db, { title: 'x', distance_miles: -2 }), is(400));
  assert.throws(() => createListing(db, { title: 'x', items: [{ kind: 'gpu', specs: { cores: 4 } , description: 'a'}] }), is(400));
  assert.throws(() => createListing(db, { title: 'x', items: [{ kind: 'gpu' }] }), is(400)); // no description/model
  const l = createListing(db, sample());
  deleteListing(db, l.id);
  assert.throws(() => getListing(db, l.id), is(404));
});
