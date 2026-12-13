import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDb } from '../src/db/index.ts';
import { createBuild, deleteBuild, getBuild, listBuilds, updateBuild } from '../src/services/builds.ts';
import { createItem, getItem, listItems, splitItem, updateItem } from '../src/services/items.ts';
import { createSale, deleteSale } from '../src/services/sales.ts';
import { createPurchase } from '../src/services/purchases.ts';
import { AppError } from '../src/errors.ts';

const setup = () => {
  const db = openDb(':memory:');
  const p = createPurchase(db, {
    date: '2026-12-01', description: 'parts lot', paid_cents: 30000,
    items: [
      { kind: 'cpu', description: 'Ryzen 5 3600' }, { kind: 'motherboard', description: 'B450' },
      { kind: 'memory', description: '16GB stick', quantity: 2 },
    ],
  });
  return { db, parts: p.items };
};

test('a build collects parts, which become in-build; cost and missing essentials are derived', () => {
  const { db, parts } = setup();
  const b = createBuild(db, { name: 'Budget PC', target_price_cents: 60000, item_ids: [parts[0].id, parts[1].id] });
  assert.equal(b.status, 'planning');
  assert.equal(b.parts.length, 2);
  assert.ok(b.parts.every((i) => i.status === 'in-build' && i.build_id === b.id));
  assert.equal(b.cost_cents, b.parts.reduce((a, i) => a + i.cost_basis_cents, 0));
  assert.equal(b.margin_cents, 60000 - b.cost_cents);
  assert.deepEqual(b.missing_kinds, ['memory', 'storage', 'psu', 'case']);
  const b2 = updateBuild(db, b.id, { item_ids: [parts[2].id] });
  assert.equal(b2.part_count, 4); // units: 1 + 1 + 2
  assert.ok(!b2.missing_kinds.includes('memory'));
});

test('a part can only be in one build, and sold or discarded parts cannot be added', () => {
  const { db, parts } = setup();
  const a = createBuild(db, { name: 'A', item_ids: [parts[0].id] });
  const b = createBuild(db, { name: 'B' });
  assert.throws(() => updateBuild(db, b.id, { item_ids: [parts[0].id] }), (e) => e instanceof AppError && e.status === 400);
  updateItem(db, parts[1].id, { status: 'discarded' });
  assert.throws(() => updateBuild(db, b.id, { item_ids: [parts[1].id] }), AppError);
  assert.throws(() => createBuild(db, { name: 'C', item_ids: [999] }), (e) => e instanceof AppError && e.status === 404);
  assert.equal(getBuild(db, a.id).parts.length, 1);
  // a failed add leaves nothing half-done
  assert.throws(() => updateBuild(db, b.id, { item_ids: [parts[2].id, 999] }), AppError);
  assert.equal(getItem(db, parts[2].id).build_id, null);
});

test('removing parts and deleting a build return unsold parts to stock', () => {
  const { db, parts } = setup();
  const b = createBuild(db, { name: 'X', item_ids: parts.map((p) => p.id) });
  updateBuild(db, b.id, { remove_item_ids: [parts[0].id] });
  assert.equal(getItem(db, parts[0].id).status, 'held');
  assert.equal(getItem(db, parts[0].id).build_id, null);
  const sale = createSale(db, { date: '2026-12-05', price_cents: 1000, items: [{ item_id: parts[1].id }] });
  updateItem(db, parts[2].id, { status: 'discarded' });
  deleteBuild(db, b.id);
  assert.equal(getItem(db, parts[1].id).status, 'sold');
  assert.equal(getItem(db, parts[1].id).build_id, null);
  assert.equal(getItem(db, parts[2].id).status, 'discarded');
  assert.equal(listBuilds(db).length, 0);
  assert.ok(sale.id);
});

test('item edits keep status and build_id consistent', () => {
  const { db, parts } = setup();
  const b = createBuild(db, { name: 'X' });
  const i = updateItem(db, parts[0].id, { build_id: b.id });
  assert.equal(i.status, 'in-build');
  assert.equal(updateItem(db, i.id, { status: 'held' }).build_id, null); // back in stock leaves the build
  assert.equal(updateItem(db, i.id, { build_id: b.id }).status, 'in-build');
  assert.equal(updateItem(db, i.id, { build_id: null }).status, 'held');
  assert.throws(() => updateItem(db, i.id, { build_id: b.id, status: 'held' }), AppError);
  assert.throws(() => updateItem(db, i.id, { build_id: 999 }), (e) => e instanceof AppError && e.status === 404);
  const fresh = createItem(db, { description: 'case', kind: 'case', build_id: b.id });
  assert.equal(fresh.status, 'in-build');
  assert.deepEqual(listItems(db, { build_id: b.id }).map((x) => x.id), [fresh.id]);
});

test('splitting a part keeps both halves in the build; deleting its sale puts it back in-build', () => {
  const { db, parts } = setup();
  const b = createBuild(db, { name: 'X', item_ids: [parts[2].id] });
  const half = splitItem(db, parts[2].id, 1);
  assert.equal(half.build_id, b.id);
  assert.equal(getBuild(db, b.id).parts.length, 2);
  const sale = createSale(db, { date: '2026-12-06', price_cents: 5000, items: [{ item_id: half.id }, { item_id: parts[2].id }] });
  assert.equal(getBuild(db, b.id).parts.every((p) => p.status === 'sold'), true);
  assert.throws(() => updateItem(db, half.id, { build_id: null }), AppError);
  deleteSale(db, sale.id);
  assert.equal(getItem(db, half.id).status, 'in-build');
});

test('status stamps dates; names are required; unknown status is rejected', () => {
  const { db } = setup();
  const b = createBuild(db, { name: 'Y' });
  assert.equal(b.started_date, null);
  const a = updateBuild(db, b.id, { status: 'assembling' });
  assert.match(a.started_date!, /^\d{4}-\d\d-\d\d$/);
  assert.equal(a.completed_date, null);
  const c = updateBuild(db, b.id, { status: 'complete' });
  assert.match(c.completed_date!, /^\d{4}-\d\d-\d\d$/);
  assert.equal(updateBuild(db, b.id, { status: 'testing' }).completed_date, null);
  assert.throws(() => createBuild(db, {}), AppError);
  assert.throws(() => createBuild(db, { name: 'Z', status: 'done' }), AppError);
  assert.throws(() => listBuilds(db, { status: 'nope' }), AppError);
  assert.deepEqual(listBuilds(db).map((x) => x.id), [b.id]);
});

test('listBuilds puts finished builds last', () => {
  const { db } = setup();
  const done = createBuild(db, { name: 'done', status: 'complete' });
  const open = createBuild(db, { name: 'open' });
  assert.deepEqual(listBuilds(db).map((x) => x.id), [open.id, done.id]);
});

test('a database from before builds is migrated in place', () => {
  const dir = mkdtempSync(join(tmpdir(), 'inv-migrate-'));
  const path = join(dir, 'old.db');
  const old = new DatabaseSync(path);
  old.exec(`CREATE TABLE items (id INTEGER PRIMARY KEY, purchase_id INTEGER, description TEXT NOT NULL, details TEXT NOT NULL DEFAULT '',
    kind TEXT NOT NULL DEFAULT 'other', manufacturer TEXT NOT NULL DEFAULT '', model TEXT NOT NULL DEFAULT '',
    serial_number TEXT NOT NULL DEFAULT '', specs TEXT NOT NULL DEFAULT '{}', condition TEXT NOT NULL DEFAULT '',
    quantity INTEGER NOT NULL DEFAULT 1, status TEXT NOT NULL DEFAULT 'held', location TEXT NOT NULL DEFAULT '',
    est_value_cents INTEGER, cost_basis_cents INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL DEFAULT (datetime('now')));
    INSERT INTO items (description) VALUES ('old part'); PRAGMA user_version = 1;`);
  old.close();
  const db = openDb(path);
  const b = createBuild(db, { name: 'after', item_ids: [1] });
  assert.equal(b.parts[0].description, 'old part');
  db.close();
  rmSync(dir, { recursive: true });
});
