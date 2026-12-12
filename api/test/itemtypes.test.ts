import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { openDb } from '../src/db/index.ts';
import { ITEM_TYPES, KINDS, normalizeKind } from '../src/itemTypes.ts';
import { createItem, getItem, listItems, splitItem, updateItem } from '../src/services/items.ts';
import { createPurchase } from '../src/services/purchases.ts';
import { createSale } from '../src/services/sales.ts';
import { AppError } from '../src/errors.ts';

const is400 = (e: unknown) => e instanceof AppError && e.status === 400;

test('every type has unique field keys and select options', () => {
  assert.equal(new Set(KINDS).size, KINDS.length);
  assert.ok(KINDS.includes('other'));
  for (const t of ITEM_TYPES) {
    assert.equal(new Set(t.fields.map((f) => f.key)).size, t.fields.length, t.kind);
    for (const f of t.fields) if (f.type === 'select') assert.ok(f.options && f.options.length > 0, `${t.kind}.${f.key}`);
  }
});

test('openapi ItemKind enum matches the catalog', () => {
  const yaml = readFileSync(new URL('../../openapi.yaml', import.meta.url), 'utf8');
  const m = /ItemKind:\s*\{[^}]*enum:\s*\[([^\]]*)\]/.exec(yaml);
  assert.ok(m, 'ItemKind enum not found in openapi.yaml');
  assert.deepEqual(m![1].split(',').map((s) => s.trim()), KINDS);
});

test('typed item stores manufacturer, model, serial, specs; round-trips', () => {
  const db = openDb(':memory:');
  const i = createItem(db, {
    kind: 'gpu', manufacturer: 'ASUS', model: 'Dual RTX 4060 Ti OC', serial_number: 'SN123',
    specs: { chipset: 'GeForce RTX 4060 Ti', vram_gb: 8, memory_type: 'GDDR6' },
    details: 'tested, no artifacts',
  });
  assert.equal(i.kind, 'gpu');
  assert.equal(i.description, 'ASUS Dual RTX 4060 Ti OC'); // auto from manufacturer + model
  assert.deepEqual(i.specs, { chipset: 'GeForce RTX 4060 Ti', vram_gb: 8, memory_type: 'GDDR6' });
  assert.equal(getItem(db, i.id).serial_number, 'SN123');
  assert.equal(listItems(db, { serial: 'sn123' }).length, 1);
  assert.equal(listItems(db, { kind: 'gpu' }).length, 1);
  assert.equal(listItems(db, { kind: 'cpu' }).length, 0);
  assert.equal(listItems(db, { q: '4060' }).length, 1);
});

test('spec validation rejects unknown keys, bad types and bad options', () => {
  const db = openDb(':memory:');
  const bad = (kind: string, specs: unknown) =>
    assert.throws(() => createItem(db, { description: 'x', kind, specs }), is400);
  bad('gpu', { cores: 8 }); // cores belongs to cpu
  bad('gpu', { vram_gb: 'eight' });
  bad('gpu', { vram_gb: -1 });
  bad('memory', { memory_type: 'DDR9' });
  bad('memory', { ecc: 'yes' });
  bad('gpu', [1, 2]);
  assert.throws(() => createItem(db, { description: 'x', kind: 'toaster' }), is400);
  assert.deepEqual(createItem(db, { description: 'x', kind: 'memory', specs: { ecc: false, capacity_gb: '' } }).specs, { ecc: false });
});

test("'other' covers things that don't fit", () => {
  const db = openDb(':memory:');
  const i = createItem(db, { description: 'USB-C dock', kind: 'other', specs: { item_type: 'dock' } });
  assert.equal(i.kind, 'other');
  assert.deepEqual(createItem(db, { description: 'mystery' }).specs, {}); // kind defaults to other
});

test('serial number only on single units; split never copies it', () => {
  const db = openDb(':memory:');
  assert.throws(() => createItem(db, { description: 'ram', kind: 'memory', quantity: 2, serial_number: 'A1' }), is400);
  const one = createItem(db, { description: 'ram', kind: 'memory', serial_number: 'A1' });
  assert.throws(() => updateItem(db, one.id, { quantity: 2 }), is400);
  const two = createItem(db, { description: 'ram', kind: 'memory', quantity: 2, specs: { capacity_gb: 16 } });
  const moved = splitItem(db, two.id, 1);
  assert.equal(moved.serial_number, '');
  assert.deepEqual(moved.specs, { capacity_gb: 16 });
});

test('changing type clears old specs unless new ones are sent', () => {
  const db = openDb(':memory:');
  const i = createItem(db, { description: 'x', kind: 'cpu', specs: { cores: 6 } });
  assert.deepEqual(updateItem(db, i.id, { kind: 'gpu' }).specs, {});
  assert.deepEqual(updateItem(db, i.id, { kind: 'cpu', specs: { socket: 'AM4' } }).specs, { socket: 'AM4' });
  assert.deepEqual(updateItem(db, i.id, { notes: 'ignored' }).specs, { socket: 'AM4' });
});

test('items inside purchases and sales come back with parsed specs', () => {
  const db = openDb(':memory:');
  const p = createPurchase(db, { date: '2026-12-01', description: 'b', paid_cents: 1000,
    items: [{ description: 'cpu', kind: 'cpu', specs: { cores: 6 } }] });
  assert.deepEqual(p.items[0].specs, { cores: 6 });
  const s = createSale(db, { date: '2026-12-02', price_cents: 3000, items: [{ item_id: p.items[0].id }] });
  assert.deepEqual(s.items[0].specs, { cores: 6 });
});

test('migrates a database from the earlier schema', () => {
  const path = join(mkdtempSync(join(tmpdir(), 'inv-')), 'old.db');
  const old = new DatabaseSync(path);
  old.exec(`CREATE TABLE items (
    id INTEGER PRIMARY KEY, purchase_id INTEGER, description TEXT NOT NULL, details TEXT NOT NULL DEFAULT '',
    kind TEXT NOT NULL DEFAULT 'other', condition TEXT NOT NULL DEFAULT '', quantity INTEGER NOT NULL DEFAULT 1,
    status TEXT NOT NULL DEFAULT 'held', location TEXT NOT NULL DEFAULT '', est_value_cents INTEGER,
    cost_basis_cents INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL DEFAULT (datetime('now')));
    INSERT INTO items (description, kind) VALUES ('16GB stick', 'ram'), ('R710', 'server'), ('thing', 'widget'), ('gpu', 'gpu');`);
  old.close();
  const db = openDb(path);
  const kinds = listItems(db).map((i) => `${i.description}:${i.kind}`).sort();
  assert.deepEqual(kinds, ['16GB stick:memory', 'R710:system', 'gpu:gpu', 'thing:other']);
  assert.deepEqual(getItem(db, 1).specs, {});
  assert.equal(getItem(db, 1).serial_number, '');
  db.close();
  openDb(path).close(); // idempotent
  assert.equal(normalizeKind('SSD'), 'storage');
});
