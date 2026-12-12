import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from '../src/db/index.ts';
import { allocate } from '../src/allocate.ts';
import { createPurchase, getPurchase, updatePurchase, deletePurchase } from '../src/services/purchases.ts';
import { createSale, deleteSale, getSale } from '../src/services/sales.ts';
import { createItem, deleteItem, getItem, updateItem } from '../src/services/items.ts';
import { summary } from '../src/services/summary.ts';
import { AppError } from '../src/errors.ts';

const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);

test('allocate sums exactly and handles zeros', () => {
  assert.deepEqual(allocate(15000, [35740 - 12700 - 6720, 6720, 12700]).length, 3);
  for (const [t, w] of [[15000, [1, 1, 1]], [1, [1, 1, 1]], [10001, [3, 5, 7]], [99, [0, 4, 0, 6]]] as [number, number[]][]) {
    assert.equal(sum(allocate(t, w)), t);
  }
  assert.deepEqual(allocate(100, [0, 0]), [0, 0]);
  assert.equal(allocate(99, [0, 4, 0, 6])[0], 0);
});

test('purchase splits price by est value x quantity and sums to paid', () => {
  const db = openDb(':memory:');
  const p = createPurchase(db, {
    date: '2026-11-24', description: 'X570 bundle', paid_cents: 15000,
    items: [
      { description: 'X570 board', est_value_cents: 12700 },
      { description: 'Ryzen 5 3600X', est_value_cents: 6720 },
      { description: '16GB DDR4 stick', quantity: 2, est_value_cents: 8160 },
    ],
  });
  assert.equal(sum(p.items.map((i) => i.cost_basis_cents)), 15000);
  assert.equal(p.items.length, 3);
});

test('purchase with no estimates splits by quantity', () => {
  const db = openDb(':memory:');
  const p = createPurchase(db, {
    date: '2026-12-01', description: 'cases', paid_cents: 4000,
    items: [{ description: 'Carbide 300R', quantity: 3 }],
  });
  assert.equal(p.items[0].cost_basis_cents, 4000);
});

test('changing paid_cents or removing an item reallocates', () => {
  const db = openDb(':memory:');
  const p = createPurchase(db, {
    date: '2026-11-05', description: 'lot', paid_cents: 18000,
    items: [{ description: 'A', est_value_cents: 100 }, { description: 'B', est_value_cents: 300 }],
  });
  const p2 = updatePurchase(db, p.id, { paid_cents: 10000 });
  assert.deepEqual(p2.items.map((i) => i.cost_basis_cents), [2500, 7500]);
  deleteItem(db, p2.items[0].id);
  assert.equal(getPurchase(db, p.id).items[0].cost_basis_cents, 10000);
});

test('sale: earnings and profit after fees; items become sold', () => {
  const db = openDb(':memory:');
  const p = createPurchase(db, {
    date: '2026-10-28', description: 'RoachPC', paid_cents: 35000,
    items: [
      { description: '4060 Ti', est_value_cents: 37000 },
      { description: '7700X', est_value_cents: 19000 },
      { description: 'P3 Plus 2TB', est_value_cents: 21500 },
    ],
  });
  const s = createSale(db, {
    date: '2026-11-10', platform: 'ebay', price_cents: 35000, fees_cents: 6297, shipping_cents: 0,
    items: [{ item_id: p.items[0].id }],
  });
  assert.equal(s.earnings_cents, 35000 - 6297);
  assert.equal(s.cost_basis_cents, s.items[0].cost_basis_cents);
  assert.equal(s.profit_cents, s.earnings_cents - s.cost_basis_cents);
  assert.equal(getItem(db, p.items[0].id).status, 'sold');
  const pv = getPurchase(db, p.id);
  assert.equal(pv.basis_sold_cents + pv.basis_unsold_cents, 35000);
});

test('partial-quantity sale splits the row and keeps basis exact', () => {
  const db = openDb(':memory:');
  const p = createPurchase(db, {
    date: '2026-11-05', description: 'RAM', paid_cents: 10001,
    items: [{ description: '16GB stick', quantity: 3, est_value_cents: 5000 }],
  });
  const s = createSale(db, { date: '2026-12-01', price_cents: 12000, items: [{ item_id: p.items[0].id, quantity: 2 }] });
  assert.equal(s.items[0].quantity, 2);
  const after = getPurchase(db, p.id);
  assert.equal(after.items.length, 2);
  assert.equal(sum(after.items.map((i) => i.cost_basis_cents)), 10001);
});

test('cannot sell twice, cannot delete sold item or purchase; deleting a sale releases items', () => {
  const db = openDb(':memory:');
  const p = createPurchase(db, { date: '2026-11-01', description: 'x', paid_cents: 1000, items: [{ description: 'gpu' }] });
  const id = p.items[0].id;
  const s = createSale(db, { date: '2026-11-02', price_cents: 3000, items: [{ item_id: id }] });
  assert.throws(() => createSale(db, { date: '2026-11-03', price_cents: 1, items: [{ item_id: id }] }), AppError);
  assert.throws(() => deleteItem(db, id), AppError);
  assert.throws(() => deletePurchase(db, p.id), AppError);
  assert.throws(() => updateItem(db, id, { status: 'held' }), AppError);
  deleteSale(db, s.id);
  assert.equal(getItem(db, id).status, 'held');
  assert.throws(() => getSale(db, s.id), AppError);
  deletePurchase(db, p.id);
});

test('failed sale rolls back entirely', () => {
  const db = openDb(':memory:');
  const p = createPurchase(db, { date: '2026-11-01', description: 'x', paid_cents: 1000, items: [{ description: 'a' }] });
  assert.throws(() => createSale(db, {
    date: '2026-11-02', price_cents: 500, items: [{ item_id: p.items[0].id }, { item_id: 9999 }],
  }), AppError);
  assert.equal(getItem(db, p.items[0].id).status, 'held');
  assert.equal(summary(db).revenue_cents, 0);
});

test('validation: bad input is a 400, not a crash', () => {
  const db = openDb(':memory:');
  for (const body of [{}, { date: 'nope', description: 'x', paid_cents: 1 }, { date: '2026-01-01', description: 'x', paid_cents: -5 }, { date: '2026-01-01', description: 'x', paid_cents: 1.5 }]) {
    assert.throws(() => createPurchase(db, body), (e: unknown) => e instanceof AppError && e.status === 400);
  }
  assert.throws(() => createItem(db, { description: 'x', status: 'sold' }), AppError);
});

test('summary figures', () => {
  const db = openDb(':memory:');
  const p = createPurchase(db, {
    date: '2026-11-01', description: 'lot', paid_cents: 10000,
    items: [{ description: 'a', est_value_cents: 100 }, { description: 'b', est_value_cents: 100 }, { description: 'c', est_value_cents: 100, status: 'discarded' }],
  });
  createSale(db, { date: '2026-11-05', price_cents: 8000, fees_cents: 1000, items: [{ item_id: p.items[0].id }] });
  const s = summary(db);
  assert.equal(s.total_paid_cents, 10000);
  assert.equal(s.revenue_cents, 8000);
  assert.equal(s.realized_profit_cents, 8000 - 1000 - p.items[0].cost_basis_cents);
  assert.equal(s.on_hand_cost_cents + s.written_off_cost_cents + p.items[0].cost_basis_cents, 10000);
  assert.equal(s.items_by_status.sold, 1);
});
