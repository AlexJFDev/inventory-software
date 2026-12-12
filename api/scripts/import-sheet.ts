/**
 * One-time import of the "Computer Parts" Google Sheet (CSV exports) into the inventory DB.
 *
 *   node scripts/import-sheet.ts --purchases Purchases.csv --inventory Inventory.csv \
 *        [--sales Sales.csv] [--aliases aliases.json] [--sale-date YYYY-MM-DD] --dry-run
 *   DB_PATH=./inventory.db node scripts/import-sheet.ts ... (without --dry-run)
 *
 * --dry-run runs the same code against an in-memory DB and prints the report; nothing is written.
 * A real run refuses to touch a DB that already has purchases.
 *
 * Mapping:
 *  - Purchases tab -> purchases (slug kept in notes). Estimated Value/Profit columns are ignored
 *    (derived now); the Earnings column is only used to cross-check.
 *  - Inventory tab -> items. Source Listing is matched to a purchase by listing URL, then by name
 *    (text before " - ", compared to the purchase slug/description). --aliases is a JSON object
 *    { "<Source Listing text>": "<purchase slug>" } for anything that doesn't match.
 *  - Asking Price on an inventory row is treated as the ROW total and becomes the per-unit
 *    estimate used to split the purchase price across items.
 *  - Sold rows -> one sale each: price = Sold Price, fees = Sold Price - Earnings after fees.
 *    The sheet has no sale date, so --sale-date (default: today) is used and noted on the sale.
 *  - The Sales tab is ignored (it was empty); pass --sales only to be told if it has rows.
 */
import { readFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { openDb } from '../src/db/index.ts';
import { createPurchase, getPurchase, type Purchase } from '../src/services/purchases.ts';
import { createItem } from '../src/services/items.ts';
import { createSale, listSales } from '../src/services/sales.ts';

// ---- CSV (RFC 4180: quotes, escaped quotes, embedded commas/newlines) ----
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  const src = text.replace(/^﻿/, '');
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (quoted) {
      if (c === '"' && src[i + 1] === '"') { cell += '"'; i++; }
      else if (c === '"') quoted = false;
      else cell += c;
    } else if (c === '"') quoted = true;
    else if (c === ',') { row.push(cell); cell = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && src[i + 1] === '\n') i++;
      row.push(cell); cell = '';
      rows.push(row); row = [];
    } else cell += c;
  }
  if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
  return rows.filter((r) => r.some((x) => x.trim() !== ''));
}

function table(path: string): Record<string, string>[] {
  const [head, ...rows] = parseCsv(readFileSync(path, 'utf8'));
  const keys = head.map((h) => h.trim().toLowerCase());
  return rows.map((r) => Object.fromEntries(keys.map((k, i) => [k, (r[i] ?? '').trim()])));
}

// ---- value parsers ----
export function cents(s: string | undefined): number | undefined {
  const t = (s ?? '').replace(/[$,\s]/g, '');
  if (t === '' || t === '-') return undefined;
  const neg = /^-|^\(.*\)$/.test(t);
  const n = Number(t.replace(/[()-]/g, ''));
  if (!Number.isFinite(n)) return undefined;
  return Math.round(n * 100) * (neg ? -1 : 1);
}

export function isoDate(s: string | undefined): string | undefined {
  const m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec((s ?? '').trim());
  if (m) return `${m[3]}-${m[1].padStart(2, '0')}-${m[2].padStart(2, '0')}`;
  return /^\d{4}-\d{2}-\d{2}$/.test((s ?? '').trim()) ? s!.trim() : undefined;
}

const normUrl = (u: string) => u.trim().replace(/[?#].*$/, '').replace(/\/+$/, '').toLowerCase();
const normName = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '');
const money = (c: number) => `${c < 0 ? '-' : ''}$${(Math.abs(c) / 100).toFixed(2)}`;

function sourceOf(link: string): string {
  if (/facebook\.com/.test(link)) return 'facebook-marketplace';
  if (/offerup\.com/.test(link)) return 'offerup';
  if (/ebay\.com/.test(link)) return 'ebay';
  return '';
}

function kindOf(d: string): string {
  // Ignore parenthetical notes: "512GB NVMe SSD (server lot)" is storage, not a server.
  const s = d.replace(/\([^)]*\)/g, ' ').toLowerCase();
  if (/psu|power supply|\b\d{3,4}w\b/.test(s)) return 'psu';
  if (/poweredge|server/.test(s)) return 'system';
  if (/aio|cooler/.test(s)) return 'cooler';
  if (/\bcase\b/.test(s)) return 'case';
  if (/hba|perc|raid|boss-s1/.test(s)) return 'controller';
  if (/gtx|rtx|radeon|geforce|\bgpu\b/.test(s)) return 'gpu';
  if (/ryzen|core i\d|xeon|\bcpu\b|processor/.test(s)) return 'cpu';
  if (/ddr\d|\bram\b/.test(s)) return 'memory';
  if (/ssd|nvme|hdd|m\.2/.test(s)) return 'storage';
  if (/motherboard|\bb\d{3}|\bx\d{3}|\bz\d{2,3}|h97/.test(s)) return 'motherboard';
  return 'other';
}

// ---- main ----
const { values: a } = parseArgs({
  options: {
    purchases: { type: 'string' }, inventory: { type: 'string' }, sales: { type: 'string' },
    aliases: { type: 'string' }, 'sale-date': { type: 'string' }, 'dry-run': { type: 'boolean' },
  },
});
if (!a.purchases || !a.inventory) {
  console.error('usage: import-sheet.ts --purchases P.csv --inventory I.csv [--aliases a.json] [--sale-date YYYY-MM-DD] [--dry-run]');
  process.exit(2);
}
const dry = a['dry-run'] === true;
const saleDate = a['sale-date'] ?? new Date().toISOString().slice(0, 10);
if (!/^\d{4}-\d{2}-\d{2}$/.test(saleDate)) throw new Error('--sale-date must be YYYY-MM-DD');
const aliases: Record<string, string> = a.aliases ? JSON.parse(readFileSync(a.aliases, 'utf8')) : {};

const db = openDb(dry ? ':memory:' : (process.env.DB_PATH ?? './inventory.db'));
if ((db.prepare('SELECT COUNT(*) AS n FROM purchases').get() as { n: number }).n > 0) {
  console.error('Database already has purchases; refusing to import into it.');
  process.exit(1);
}

const warnings: string[] = [];
const sheetPurchases = table(a.purchases);
const bySlug = new Map<string, { p: Purchase; slug: string; sheetEarnings?: number; link: string; desc: string }>();

for (const r of sheetPurchases) {
  const slug = r['name (unique slug)'];
  if (!slug) continue;
  const date = isoDate(r['date purchased']);
  const paid = cents(r['price paid']);
  if (!date || paid === undefined) { warnings.push(`purchase ${slug}: missing/invalid date or price paid; skipped`); continue; }
  const p = createPurchase(db, {
    date, description: r['description'] || slug, source: sourceOf(r['link'] ?? ''), link: r['link'] ?? '',
    ask_cents: cents(r['asking price']) ?? null, paid_cents: paid, notes: `Imported from sheet (slug: ${slug})`,
  });
  bySlug.set(slug, { p, slug, sheetEarnings: cents(r['earnings']), link: r['link'] ?? '', desc: r['description'] ?? '' });
}

function findPurchase(source: string): string | undefined {
  if (aliases[source]) return aliases[source];
  const u = source.startsWith('http') ? normUrl(source) : '';
  if (u) for (const [slug, e] of bySlug) if (e.link && normUrl(e.link) === u) return slug;
  const name = normName(source.split(' - ')[0].split('(')[0]);
  if (name.length >= 3) {
    for (const [slug, e] of bySlug) {
      if (normName(slug) === name || normName(e.desc.split(/[ -]/)[0] ?? '') === name) return slug;
    }
  }
  return undefined;
}

const unmatched: string[] = [];
const soldRows: { itemId: number; price: number; earnings: number; desc: string; slug?: string }[] = [];
let itemRows = 0;
const slugOfItem = new Map<number, string>();
for (const r of table(a.inventory)) {
  const desc = r['description'];
  if (!desc) continue;
  const qty = Math.max(1, parseInt(r['quantity'] || '1', 10) || 1);
  const slug = findPurchase(r['source listing'] ?? '');
  const entry = slug ? bySlug.get(slug) : undefined;
  if (!entry) unmatched.push(`${desc} (source: "${r['source listing'] ?? ''}")`);
  const rowAsk = cents(r['asking price']);
  const item = createItem(db, {
    description: desc, kind: kindOf(desc), condition: r['condition'] ?? '', quantity: qty,
    purchase_id: entry?.p.id,
    est_value_cents: rowAsk === undefined ? undefined : Math.round(rowAsk / qty),
  });
  itemRows++;
  if (entry) slugOfItem.set(item.id, entry.slug);
  if (/^true$/i.test(r['sold'] ?? '')) {
    const price = cents(r['sold price']);
    const earn = cents(r['earnings after fees']);
    if (price === undefined || earn === undefined) warnings.push(`sold row "${desc}": missing sold price/earnings; left unsold`);
    else soldRows.push({ itemId: item.id, price, earnings: earn, desc, slug: entry?.slug });
  }
}

for (const s of soldRows) {
  const fees = s.price - s.earnings;
  if (fees < 0) { warnings.push(`sold row "${s.desc}": earnings exceed sold price; fees set to 0`); }
  createSale(db, {
    date: saleDate, price_cents: s.price, fees_cents: Math.max(0, fees),
    notes: 'Imported from sheet; sale date unknown', items: [{ item_id: s.itemId }],
  });
}

if (a.sales) {
  const n = table(a.sales).filter((r) => r['description']).length;
  if (n) warnings.push(`Sales tab has ${n} row(s); they were NOT imported (script only handles an empty Sales tab)`);
}

// ---- report ----
const sales = listSales(db);
console.log(`${dry ? 'DRY RUN (in-memory)' : 'IMPORTED'}: ${bySlug.size} purchases, ${itemRows} item rows, ${sales.length} sales`);
console.log(`Sale date used for all imported sales: ${saleDate}\n`);

console.log('Purchases:');
for (const { p, slug, sheetEarnings } of bySlug.values()) {
  const v = getPurchase(db, p.id);
  const sold = sales.filter((s) => s.items.some((i) => i.purchase_id === p.id));
  const earned = sold.reduce((x, s) => x + s.earnings_cents, 0);
  console.log(`  ${slug.padEnd(24)} paid ${money(v.paid_cents).padStart(8)}  items ${String(v.item_count).padStart(2)}  basis sold ${money(v.basis_sold_cents)}  unsold ${money(v.basis_unsold_cents)}  earned ${money(earned)}`);
  const withEst = v.items.filter((i) => (i.est_value_cents ?? 0) > 0).length;
  if (v.items.length && withEst > 0 && withEst < v.items.length) {
    warnings.push(`${slug}: ${v.items.length - withEst} of ${v.items.length} items have no estimate, so they were assigned $0 basis; set est_value on them so the ${money(v.paid_cents)} spreads correctly`);
  }
  if (!v.items.length) warnings.push(`${slug}: no inventory rows linked; paid ${money(v.paid_cents)} is not attached to any item yet`);
  if (sheetEarnings !== undefined && sheetEarnings !== earned) {
    warnings.push(`${slug}: sheet Earnings ${money(sheetEarnings)} != earnings from imported sales ${money(earned)} (difference ${money(sheetEarnings - earned)})`);
  }
}
if (unmatched.length) {
  console.log(`\nInventory rows not linked to a purchase (${unmatched.length}) - imported standalone with $0 basis:`);
  unmatched.forEach((u) => console.log('  - ' + u));
}
if (warnings.length) {
  console.log(`\nNeeds your attention (${warnings.length}):`);
  warnings.forEach((w) => console.log('  ! ' + w));
}
