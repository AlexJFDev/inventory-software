import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDb, type DB } from '../src/db/index.ts';
import { createComp, createComps, deleteComp, getComp, priceCheck, updateComp } from '../src/services/comps.ts';
import { outlierBounds, percentile, summarize } from '../src/stats.ts';
import { matchesText, parseTextQuery, searchWords } from '../src/textMatch.ts';
import { AppError } from '../src/errors.ts';

const NOW = '2026-12-12';
const is400 = (e: unknown) => e instanceof AppError && e.status === 400;

function gpu(db: DB, over: Record<string, unknown>) {
  return createComp(db, {
    kind: 'gpu', price_type: 'sold', source: 'ebay', retrieved_date: '2026-12-01', condition: 'Used',
    ...over,
  });
}

function seed(): DB {
  const db = openDb(':memory:');
  gpu(db, { manufacturer: 'ASUS', model: 'RTX 4060 Ti', description: 'ASUS Dual GeForce RTX 4060 Ti OC 8GB', price_cents: 37000, specs: { vram_gb: 8, memory_type: 'GDDR6' } });
  gpu(db, { manufacturer: 'Gigabyte', model: 'RTX 4060 Ti', description: 'Gigabyte RTX 4060 Ti Gaming OC 8GB', price_cents: 39000, specs: { vram_gb: 8 }, retrieved_date: '2026-11-20' });
  gpu(db, { manufacturer: 'MSI', model: 'RTX 4060 Ti', description: 'MSI RTX 4060 Ti Ventus 16GB', price_cents: 45000, specs: { vram_gb: 16 }, retrieved_date: '2026-10-01', price_type: 'asking' });
  gpu(db, { manufacturer: 'ASUS', model: 'RTX 4060', description: 'ASUS Dual RTX 4060 8GB', price_cents: 28000, specs: { vram_gb: 8 } });
  gpu(db, { manufacturer: 'EVGA', model: 'GTX 1660 Super', description: 'EVGA GTX 1660 Super', price_cents: 11000, specs: { vram_gb: 6 } });
  return db;
}

test('percentiles and summary', () => {
  assert.equal(percentile([1, 2, 3, 4], 0.5), 2.5);
  assert.equal(percentile([10], 0.9), 10);
  const s = summarize([100, 200, 300, 400])!;
  assert.deepEqual([s.n, s.mean_cents, s.median_cents, s.min_cents, s.max_cents, s.p25_cents, s.p75_cents], [4, 250, 250, 100, 400, 175, 325]);
  assert.equal(s.stddev_cents, 129); // sample sd of 100..400
  assert.equal(summarize([]), null);
  assert.equal(summarize([500])!.stddev_cents, 0);
  assert.equal(outlierBounds([1, 2, 3]), null);
  const b = outlierBounds([100, 100, 110, 120, 900])!;
  assert.ok(900 > b.high && 100 >= b.low);
});

test('text matching is whole-word, supports exclusion, hyphenated terms and unit words', () => {
  const comp = { kind: 'gpu', description: 'ASUS Dual GeForce RTX 4060 Ti Edition', manufacturer: 'ASUS', model: 'RTX 4060 Ti', specs: { vram_gb: 8 } };
  const w = searchWords(comp);
  const ok = (q: string) => matchesText(w, parseTextQuery(q));
  assert.ok(ok('rtx 4060 ti'));
  assert.ok(ok('RTX4060') === false);
  assert.ok(ok('4060'));
  assert.ok(ok('8gb'), 'numeric spec with unit becomes a word');
  assert.ok(!ok('16gb'));
  assert.ok(!ok('rtx 4060 -ti'), 'exclusion');
  assert.ok(ok('rtx -oem'));
  const cpu = searchWords({ kind: 'cpu', description: 'Intel Core i7-11700F', manufacturer: '', model: '', specs: {} });
  assert.ok(matchesText(cpu, parseTextQuery('i7-11700F')));
  assert.ok(!matchesText(searchWords({ kind: 'gpu', description: 'Edition', manufacturer: '', model: '', specs: {} }), parseTextQuery('ti')), '"ti" must not match "edition"');
});

test('broad to narrow: "4060" vs "4060 Ti" vs 8GB vs Gigabyte', () => {
  const db = seed();
  const broad = priceCheck(db, { q: 'rtx 4060' }, NOW);
  assert.equal(broad.matched, 4); // includes 4060 and 4060 Ti, all vram sizes
  assert.equal(priceCheck(db, { q: 'rtx 4060 -ti' }, NOW).matched, 1);
  assert.equal(priceCheck(db, { q: 'rtx 4060 ti' }, NOW).matched, 3);
  const eight = priceCheck(db, { kind: 'gpu', q: 'rtx 4060 ti', specs: { vram_gb: 8 } }, NOW);
  assert.equal(eight.matched, 2);
  assert.equal(eight.stats!.mean_cents, 38000);
  const giga = priceCheck(db, { kind: 'gpu', q: 'rtx 4060 ti', manufacturer: 'gigabyte', specs: { vram_gb: 8 } }, NOW);
  assert.equal(giga.matched, 1);
  assert.equal(giga.stats!.mean_cents, 39000);
  assert.equal(priceCheck(db, { kind: 'gpu', specs: { vram_gb: { min: 8, max: 8 } } }, NOW).matched, 3);
  assert.equal(priceCheck(db, { kind: 'gpu', specs: { vram_gb: { min: 10 } } }, NOW).matched, 1);
  assert.equal(priceCheck(db, { kind: 'cpu' }, NOW).stats, null);
});

test('recency window, price type, source filters', () => {
  const db = seed();
  const d30 = priceCheck(db, { q: '4060 ti', days: 30 }, NOW); // since 2026-11-12
  assert.equal(d30.matched, 2);
  assert.equal(d30.query.since, '2026-11-12');
  assert.equal(priceCheck(db, { q: '4060 ti', days: 90 }, NOW).matched, 3);
  const recent = priceCheck(db, { since: '2026-11-25' }, NOW);
  assert.equal(recent.matched, 3); // ASUS 4060 Ti, ASUS 4060, EVGA
  assert.equal(priceCheck(db, { price_type: 'asking' }, NOW).matched, 1);
  assert.equal(priceCheck(db, { source: 'EBAY' }, NOW).matched, 5);
  assert.equal(priceCheck(db, { source: 'offerup' }, NOW).matched, 0);
});

test('unit price divides by quantity and feeds the stats', () => {
  const db = openDb(':memory:');
  const kit = createComp(db, { kind: 'memory', description: '2x16GB DDR4-3200 kit', price_cents: 6500, quantity: 2, specs: { capacity_gb: 16, memory_type: 'DDR4' } });
  assert.equal(kit.unit_price_cents, 3250);
  const r = priceCheck(db, { q: 'ddr4 16gb' }, NOW);
  assert.equal(r.stats!.mean_cents, 3250);
});

test('outliers are flagged, and can be ignored; individual comps can be excluded', () => {
  const db = openDb(':memory:');
  for (const p of [10000, 10200, 9800, 10100, 9900, 30000]) createComp(db, { kind: 'gpu', description: 'GTX 1070', price_cents: p, retrieved_date: '2026-12-05' });
  const all = priceCheck(db, { q: 'gtx 1070' }, NOW);
  assert.equal(all.comps.filter((c) => c.outlier).length, 1);
  assert.equal(all.included, 6);
  const clean = priceCheck(db, { q: 'gtx 1070', ignore_outliers: true }, NOW);
  assert.equal(clean.included, 5);
  assert.equal(clean.stats!.mean_cents, 10000);
  assert.equal(clean.matched, 6);
  const out = clean.comps.find((c) => c.outlier)!;
  assert.equal(out.included, false);
  const excl = priceCheck(db, { q: 'gtx 1070', exclude_ids: [out.id] }, NOW);
  assert.equal(excl.included, 5);
  assert.equal(excl.comps.find((c) => c.id === out.id)!.excluded, true);
});

test('facets show how to narrow; trend compares the last 30 days with before', () => {
  const db = seed();
  const r = priceCheck(db, { kind: 'gpu', q: 'rtx 4060 ti' }, NOW);
  const m = Object.fromEntries(r.facets.manufacturer.map((f) => [f.value, f]));
  assert.equal(m.ASUS.mean_cents, 37000);
  assert.equal(m.Gigabyte.count, 1);
  assert.deepEqual(r.facets['spec.vram_gb'].map((f) => f.value).sort(), ['16', '8']);
  assert.equal(r.facets.kind, undefined); // single kind
  assert.equal(r.by_price_type.sold!.n, 2);
  assert.equal(r.by_price_type.asking!.n, 1);
  assert.equal(r.trend.last_30d!.n, 2);
  assert.equal(r.trend.before!.n, 1);
  assert.equal(r.trend.change_pct, Math.round(((38000 - 45000) / 45000) * 1000) / 10);
  assert.equal(r.newest_date, '2026-12-01');
  assert.equal(r.oldest_date, '2026-10-01');
});

test('create, update, delete, batch; validation', () => {
  const db = openDb(':memory:');
  const c = createComp(db, { kind: 'cpu', manufacturer: 'AMD', model: 'Ryzen 7 3700X', price_cents: 9999, specs: { cores: 8 } });
  assert.equal(c.retrieved_date.length, 10);
  assert.equal(c.price_type, 'sold');
  assert.equal(updateComp(db, c.id, { price_cents: 8999, quantity: 1 }).price_cents, 8999);
  assert.deepEqual(updateComp(db, c.id, { price_cents: 8999 }).specs, { cores: 8 });
  assert.deepEqual(updateComp(db, c.id, { kind: 'gpu' }).specs, {});
  deleteComp(db, c.id);
  assert.throws(() => getComp(db, c.id), (e) => e instanceof AppError && e.status === 404);

  assert.throws(() => createComp(db, { kind: 'cpu', price_cents: 100 }), is400); // nothing identifying
  assert.throws(() => createComp(db, { kind: 'cpu', model: 'x' }), is400); // no price
  assert.throws(() => createComp(db, { kind: 'cpu', model: 'x', price_cents: -1 }), is400);
  assert.throws(() => createComp(db, { kind: 'cpu', model: 'x', price_cents: 1, price_type: 'maybe' }), is400);
  assert.throws(() => createComp(db, { kind: 'cpu', model: 'x', price_cents: 1, specs: { vram_gb: 8 } }), is400);
  assert.throws(() => createComp(db, { kind: 'cpu', model: 'x', price_cents: 1, retrieved_date: '12/01/2026' }), is400);
  assert.throws(() => priceCheck(db, { specs: { cores: 8 } }), is400); // specs need a kind
  assert.throws(() => priceCheck(db, { kind: 'cpu', specs: { vram_gb: 8 } }), is400);
  assert.throws(() => priceCheck(db, { exclude_ids: ['a'] }), is400);

  createComps(db, { comps: [{ kind: 'cpu', model: 'a', price_cents: 1 }, { kind: 'cpu', model: 'b', price_cents: 2 }] });
  assert.throws(() => createComps(db, { comps: [{ kind: 'cpu', model: 'c', price_cents: 3 }, { kind: 'cpu', price_cents: 4 }] }), is400);
  assert.equal(priceCheck(db, {}, NOW).matched, 2, 'a failed batch adds nothing');
});
